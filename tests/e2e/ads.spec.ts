// Tests the site built with ads on (dist-ads, served on :4322 with the real _headers).
// Google's script is replaced by a stub, so nothing is loaded from the internet.
import { fileURLToPath } from 'node:url';
import { readFile } from 'node:fs/promises';
import { expect, test, type BrowserContext, type Page } from '@playwright/test';

const ADS = 'http://localhost:4322';
const fixture = (name: string) => fileURLToPath(new URL(`../fixtures/${name}`, import.meta.url));

// Fills the first unfilled ins.adsbygoogle on each push, like the real script.
const STUB = `(() => {
  const fill = () => {
    const unit = document.querySelector('ins.adsbygoogle:not([data-adsbygoogle-status])');
    if (!unit) return;
    unit.setAttribute('data-adsbygoogle-status', 'done');
    const ad = document.createElement('div');
    ad.className = 'stub-ad';
    ad.style.height = '600px';
    ad.textContent = 'stub ad';
    unit.append(ad);
  };
  const queued = window.adsbygoogle || [];
  window.adsbygoogle = { push: fill };
  queued.forEach(fill);
})();`;

interface Outgoing { url: string; body: string }

async function stubAds(context: BrowserContext): Promise<Outgoing[]> {
  const outgoing: Outgoing[] = [];
  await context.route((url) => !url.hostname.startsWith('localhost'), async (route) => {
    const req = route.request();
    outgoing.push({ url: req.url(), body: req.postData() ?? '' });
    if (req.url().startsWith('https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js')) {
      await route.fulfill({ status: 200, contentType: 'text/javascript', body: STUB });
    } else {
      await route.abort();
    }
  });
  return outgoing;
}

test.afterEach(async ({ context }) => { await context.unrouteAll({ behavior: 'ignoreErrors' }); });

function watchViolations(page: Page): string[] {
  const seen: string[] = [];
  page.on('console', (m) => { if (/Content Security Policy|Refused to/i.test(m.text())) seen.push(m.text()); });
  return seen;
}

async function box(page: Page, selector: string) {
  const b = await page.locator(selector).first().boundingBox();
  if (!b) throw new Error(`${selector} is not visible`);
  return b;
}

/** Vertical gap in CSS pixels between two boxes (0 if they overlap). */
function gap(a: { y: number; height: number }, b: { y: number; height: number }): number {
  return Math.max(0, Math.max(a.y, b.y) - Math.min(a.y + a.height, b.y + b.height));
}

test('the normal build has no ads at all', async ({ request }) => {
  for (const path of ['/', '/check-pdf-redaction', '/privacy']) {
    const html = await (await request.get(`http://localhost:4321${path}`)).text();
    expect(html).not.toContain('ad-unit');
    expect(html).not.toContain('googlesyndication');
  }
  expect((await request.get('http://localhost:4321/ads.txt')).status()).toBe(404);
});

test('ads build: ads.txt, headers and privacy page match', async ({ request }) => {
  const adsTxt = await request.get(`${ADS}/ads.txt`);
  expect(await adsTxt.text()).toBe('google.com, pub-0000000000000000, DIRECT, f08c47fec0942fa0\n');
  const home = await request.get(`${ADS}/`);
  expect(home.headers()['content-security-policy']).toContain('https://pagead2.googlesyndication.com');
  const privacy = await (await request.get(`${ADS}/privacy`)).text();
  expect(privacy).toContain('Google AdSense');
  expect(privacy).toContain('https://policies.google.com/technologies/partner-sites');
  expect(privacy).not.toContain('does not load analytics, tracking scripts or ads');
});

test('ads load only after the checker is ready', async ({ page, context }) => {
  await stubAds(context);
  let readyWhenRequested: string | null = 'not requested';
  page.on('request', async (req) => {
    if (req.url().includes('adsbygoogle.js')) readyWhenRequested = await page.locator('[data-tool]').getAttribute('data-ready');
  });
  await page.goto(`${ADS}/check-pdf-redaction`);
  await expect(page.locator('[data-tool]')).toHaveAttribute('data-ready', 'true', { timeout: 30_000 });
  await expect.poll(() => readyWhenRequested, { timeout: 15_000 }).toBe('true');
});

test('ads are never inside or next to the drop zone or the buttons', async ({ page, context }) => {
  await stubAds(context);
  const violations = watchViolations(page);
  await page.goto(`${ADS}/check-pdf-redaction`);
  await expect(page.locator('[data-tool]')).toHaveAttribute('data-ready', 'true', { timeout: 30_000 });

  await expect(page.locator('aside.ad')).toHaveCount(2);
  expect(await page.locator('[data-drop] aside.ad, .buttons aside.ad, .actions aside.ad').count()).toBe(0);

  // Before a check: only the end-of-page ad shows, far below the drop zone.
  await expect(page.locator('[data-ad="report"]')).toBeHidden();
  const drop = await box(page, '[data-drop]');
  const content = await box(page, '[data-ad="content"]');
  expect(gap(drop, content)).toBeGreaterThan(600);

  // After a check: the report ad sits below "What we did not check", well away from the buttons.
  await page.setInputFiles('[data-input]', fixture('pdf-fake-redaction.pdf'));
  await expect(page.locator('[data-report]')).toBeVisible({ timeout: 60_000 });
  const buttons = await box(page, '[data-report] .buttons');
  const reportAd = await box(page, '[data-ad="report"]');
  expect(reportAd.y).toBeGreaterThan(buttons.y + buttons.height);
  expect(gap(buttons, reportAd)).toBeGreaterThan(150);
  expect(violations).toEqual([]);
});

test('a loading ad does not move the page (CLS)', async ({ page, context }) => {
  await stubAds(context);
  await page.addInitScript(() => {
    (window as unknown as { cls: number }).cls = 0;
    new PerformanceObserver((list) => {
      for (const e of list.getEntries() as (PerformanceEntry & { value: number; hadRecentInput: boolean })[]) {
        if (!e.hadRecentInput) (window as unknown as { cls: number }).cls += e.value;
      }
    }).observe({ type: 'layout-shift', buffered: true });
  });
  await page.goto(`${ADS}/check-pdf-redaction`);
  await expect(page.locator('[data-tool]')).toHaveAttribute('data-ready', 'true', { timeout: 30_000 });
  await page.locator('[data-ad="content"]').scrollIntoViewIfNeeded();
  await expect(page.locator('[data-ad="content"] .stub-ad')).toHaveCount(1, { timeout: 15_000 });
  const before = await box(page, '.byline');
  await page.waitForTimeout(300);
  expect(await box(page, '.byline')).toEqual(before);
  expect(await page.evaluate(() => (window as unknown as { cls: number }).cls)).toBeLessThan(0.1);
});

test('with ads on, no request to another site carries the file, its name or the results', async ({ page, context }) => {
  const outgoing = await stubAds(context);
  await page.goto(`${ADS}/`);
  await expect(page.locator('[data-tool]')).toHaveAttribute('data-ready', 'true', { timeout: 30_000 });
  const name = 'docx-tracked-changes.docx';
  await page.setInputFiles('[data-input]', fixture(name));
  await expect(page.locator('[data-report]')).toBeVisible({ timeout: 60_000 });
  await page.locator('[data-ad="report"]').scrollIntoViewIfNeeded();
  await expect(page.locator('[data-ad="report"] .stub-ad')).toHaveCount(1, { timeout: 15_000 });

  const bytes = await readFile(fixture(name));
  const sample = bytes.subarray(0, 64).toString('latin1');
  const finding = (await page.locator('.finding-title').first().textContent())?.trim() ?? '';
  expect(outgoing.length).toBeGreaterThan(0);
  for (const r of outgoing) {
    expect(r.url).toMatch(/^https:\/\/pagead2\.googlesyndication\.com\//);
    for (const secret of [name, 'docx-tracked-changes', sample, finding].filter(Boolean)) {
      expect(r.url).not.toContain(secret);
      expect(r.body).not.toContain(secret);
    }
  }
});
