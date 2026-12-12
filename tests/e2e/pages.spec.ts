import { expect, test } from '@playwright/test';

const TOOL_PAGES: [slug: string, profile: string][] = [
  ['check-pdf-redaction', 'legal'],
  ['remove-pdf-metadata', 'general'],
  ['remove-tracked-changes-and-comments', 'legal'],
  ['find-hidden-sheets-excel', 'finance'],
  ['remove-location-from-photo', 'public'],
  ['remove-location-from-video', 'public'],
  ['scan-text-for-secrets', 'ai'],
];
const INFO_PAGES = ['how-it-works', 'about', 'privacy', 'terms'];
const ALL = ['/', ...TOOL_PAGES.map(([s]) => `/${s}`), ...INFO_PAGES.map((s) => `/${s}`)];

test('sitemap lists every page, and robots.txt points to it', async ({ request }) => {
  const sitemap = await (await request.get('/sitemap.xml')).text();
  const locs = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => new URL(m[1] ?? '').pathname);
  expect(locs.sort()).toEqual([...ALL].sort());
  expect(await (await request.get('/robots.txt')).text()).toContain('Sitemap: ');
});

for (const path of ALL) {
  test(`${path}: one h1, title, description, canonical and valid structured data`, async ({ page }) => {
    const res = await page.goto(path);
    expect(res?.status()).toBe(200);
    await expect(page.locator('h1')).toHaveCount(1);
    const title = await page.title();
    expect(title.length).toBeGreaterThan(10);
    expect(title.length).toBeLessThanOrEqual(60);
    const description = await page.locator('meta[name="description"]').getAttribute('content');
    expect(description?.length ?? 0).toBeGreaterThan(50);
    expect(description?.length ?? 0).toBeLessThanOrEqual(170);
    const canonical = await page.locator('link[rel="canonical"]').getAttribute('href');
    expect(new URL(canonical ?? '').pathname).toBe(path);
    await expect(page.locator('meta[name="robots"]')).toHaveCount(0);
    for (const json of await page.locator('script[type="application/ld+json"]').allTextContents()) {
      const data = JSON.parse(json) as { '@graph': { '@type': string }[] };
      expect(data['@graph'].length).toBeGreaterThan(0);
    }
  });
}

test('every internal link works', async ({ page, request }) => {
  const seen = new Set<string>();
  for (const path of ALL) {
    await page.goto(path);
    for (const href of await page.locator('a[href^="/"]').evaluateAll((as) => as.map((a) => a.getAttribute('href') ?? ''))) {
      seen.add(href.split('#')[0] ?? '');
    }
  }
  for (const href of seen) expect((await request.get(href)).status(), href).toBe(200);
});

test('unknown pages return 404 and are not indexed', async ({ page }) => {
  const res = await page.goto('/no-such-page');
  expect(res?.status()).toBe(404);
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', 'noindex');
});

for (const [slug, profile] of TOOL_PAGES) {
  test(`/${slug} opens the tool with the "${profile}" profile, plus why, steps, FAQ and related tools`, async ({ page }) => {
    await page.goto(`/${slug}`);
    await expect(page.locator('[data-profile]')).toHaveValue(profile);
    for (const h of ['Why this matters', 'How to do it', 'Questions', 'Related tools']) {
      await expect(page.getByRole('heading', { level: 2, name: h })).toBeVisible();
    }
    expect(await page.locator('.faq details').count()).toBeGreaterThanOrEqual(4);
    const related = await page.locator('.related a').count();
    expect(related).toBeGreaterThanOrEqual(3);
    expect(related).toBeLessThanOrEqual(5);
    // Every "why" section cites at least one outside source.
    expect(await page.locator('.prose ul a[href^="https://"]').count()).toBeGreaterThan(0);
    await expect(page.locator('.byline')).toContainText('Last updated');
  });
}

test('paste mode: secrets in pasted text are found and shown masked', async ({ page }) => {
  await page.goto('/scan-text-for-secrets');
  await expect(page.locator('[data-tool]')).toHaveAttribute('data-ready', 'true', { timeout: 30_000 });
  const key = ['AKIA', 'ABCDEFGHIJ7Q2X3Z'].join('');
  await page.fill('[data-paste-input]', `aws_access_key_id = ${key}\npassword: Summer2024!`);
  await page.click('[data-paste-check]');
  await expect(page.locator('.finding[data-id="secret.api-key"]')).toBeVisible({ timeout: 30_000 });
  await expect(page.locator('.finding[data-id="secret.password"]')).toBeVisible();
  const html = await page.locator('[data-report]').innerHTML();
  expect(html).not.toContain(key);
  expect(html).not.toContain('Summer2024');
});

test('paste mode: an empty box shows a clear message', async ({ page }) => {
  await page.goto('/scan-text-for-secrets');
  await page.click('[data-paste-check]');
  await expect(page.locator('[data-error]')).toContainText('Paste some text');
  await expect(page.locator('[data-paste-input]')).toBeFocused();
});
