// Runs the main flows with the exact headers Cloudflare Pages will send
// (dist/_headers, written by scripts/write-headers.mjs after the build).
// `astro preview` does not apply _headers, so we add them to every response here.
import { readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { expect, test, type BrowserContext, type Page } from '@playwright/test';

const fixture = (name: string) => fileURLToPath(new URL(`../fixtures/${name}`, import.meta.url));

/** Parses the path rules of a Cloudflare Pages _headers file (absolute-URL rules are skipped). */
function parseHeaders(text: string): { pattern: RegExp; headers: Record<string, string> }[] {
  const rules: { pattern: RegExp; headers: Record<string, string> }[] = [];
  for (const line of text.split('\n')) {
    if (!line.trim() || line.startsWith('#')) continue;
    if (!/^\s/.test(line)) {
      const path = line.trim();
      if (!path.startsWith('/')) { rules.push({ pattern: /$^/, headers: {} }); continue; }
      const re = '^' + path.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*') + '$';
      rules.push({ pattern: new RegExp(re), headers: {} });
      continue;
    }
    const at = line.indexOf(':');
    const rule = rules.at(-1);
    if (rule && at > 0) rule.headers[line.slice(0, at).trim()] = line.slice(at + 1).trim();
  }
  return rules;
}

const RULES = parseHeaders(readFileSync(fileURLToPath(new URL('../../dist/_headers', import.meta.url)), 'utf8'));

async function withSiteHeaders(context: BrowserContext): Promise<void> {
  await context.route('http://localhost:4321/**', async (route) => {
    const response = await route.fetch();
    const path = new URL(route.request().url()).pathname;
    const headers = { ...response.headers() };
    for (const rule of RULES) if (rule.pattern.test(path)) Object.assign(headers, rule.headers);
    await route.fulfill({ response, headers });
  });
}

// Requests still in flight when a test ends must not fail the run.
test.afterEach(async ({ context }) => { await context.unrouteAll({ behavior: 'ignoreErrors' }); });

function watchViolations(page: Page): string[] {
  const seen: string[] = [];
  const keep = (text: string) => { if (/Content Security Policy|Refused to/i.test(text)) seen.push(text); };
  page.on('console', (m) => keep(m.text()));
  page.on('pageerror', (e) => keep(e.message));
  page.on('worker', (w) => w.on('console', (m) => keep(m.text())));
  return seen;
}

test('the generated CSP is strict and blocks uploads to other sites', () => {
  const csp = RULES.find((r) => r.headers['Content-Security-Policy'])?.headers['Content-Security-Policy'] ?? '';
  expect(csp).toContain("connect-src 'self'");
  expect(csp).toContain("default-src 'none'");
  expect(csp).toContain("form-action 'none'");
  expect(csp).not.toContain("'unsafe-inline'");
  expect(csp).not.toMatch(/script-src[^;]*'unsafe-eval'/);
});

test('CSP: PDF check, page view, clean copy and report all work under the real headers', async ({ page, context }) => {
  await withSiteHeaders(context);
  const violations = watchViolations(page);

  const response = await page.goto('/check-pdf-redaction');
  expect(response?.headers()['content-security-policy']).toContain("connect-src 'self'");
  await expect(page.locator('[data-tool]')).toHaveAttribute('data-ready', 'true', { timeout: 30_000 });

  await page.setInputFiles('[data-input]', fixture('pdf-fake-redaction.pdf'));
  await expect(page.locator('[data-report]')).toBeVisible({ timeout: 60_000 });
  const finding = page.locator('.finding[data-id="pdf.text-under-box"]');
  await finding.locator('summary').click();
  await expect(finding.locator('canvas.page-view')).toBeVisible({ timeout: 30_000 });

  const [clean] = await Promise.all([page.waitForEvent('download', { timeout: 60_000 }), page.click('[data-clean]')]);
  expect((await readFile(await clean.path())).subarray(0, 5).toString('latin1')).toBe('%PDF-');
  const [report] = await Promise.all([page.waitForEvent('download'), page.click('[data-report-pdf]')]);
  expect((await readFile(await report.path())).subarray(0, 5).toString('latin1')).toBe('%PDF-');

  expect(violations).toEqual([]);
});

test('CSP: Word, Excel and photo checks work under the real headers', async ({ page, context }) => {
  await withSiteHeaders(context);
  const violations = watchViolations(page);
  await page.goto('/');
  await expect(page.locator('[data-tool]')).toHaveAttribute('data-ready', 'true', { timeout: 30_000 });

  for (const name of ['docx-tracked-changes.docx', 'xlsx-hidden-sheet.xlsx', 'jpeg-gps.jpg']) {
    await page.setInputFiles('[data-input]', fixture(name));
    await expect(page.locator('[data-report]')).toBeVisible({ timeout: 60_000 });
    await expect(page.locator('.finding').first()).toBeVisible();
    await page.click('[data-reset]');
  }
  expect(violations).toEqual([]);
});

test('CSP: a request to another site is refused (and our watcher sees it)', async ({ page, context }) => {
  await withSiteHeaders(context);
  const violations = watchViolations(page);
  await page.goto('/');
  const outcome = await page.evaluate(() => fetch('https://example.org/upload', { method: 'POST', body: 'x' }).then(() => 'sent', () => 'blocked'));
  expect(outcome).toBe('blocked');
  await expect.poll(() => violations.length).toBeGreaterThan(0);
});