import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from '@playwright/test';

const fixture = (name: string) => fileURLToPath(new URL(`../fixtures/${name}`, import.meta.url));

async function openTool(page: Page): Promise<void> {
  await page.goto('/');
  // Wait until the worker has loaded and preloaded its fonts.
  await expect(page.locator('[data-tool]')).toHaveAttribute('data-ready', 'true', { timeout: 30_000 });
}

async function check(page: Page, file: string | { name: string; mimeType: string; buffer: Buffer }): Promise<void> {
  await page.setInputFiles('[data-input]', file);
  await expect(page.locator('[data-report]')).toBeVisible({ timeout: 60_000 });
}

async function cleanAndSave(page: Page): Promise<{ name: string; buffer: Buffer }> {
  const [download] = await Promise.all([page.waitForEvent('download', { timeout: 60_000 }), page.click('[data-clean]')]);
  const path = await download.path();
  return { name: download.suggestedFilename(), buffer: await readFile(path) };
}

test('PDF: finds a fake redaction, shows it on the page, and the clean copy has no findings', async ({ page }) => {
  await openTool(page);
  await check(page, fixture('pdf-fake-redaction.pdf'));
  const finding = page.locator('.finding[data-id="pdf.text-under-box"]');
  await expect(finding).toContainText('Text is still readable under a black box');
  await expect(finding.locator('.evidence')).not.toContainText('6789');

  await finding.locator('summary').click();
  await expect(finding.locator('canvas.page-view')).toBeVisible({ timeout: 30_000 });

  const clean = await cleanAndSave(page);
  expect(clean.name).toBe('pdf-fake-redaction-clean.pdf');

  await page.click('[data-reset]');
  await check(page, { name: clean.name, mimeType: 'application/pdf', buffer: clean.buffer });
  await expect(page.locator('.finding')).toHaveCount(0);
  await expect(page.locator('[data-summary]')).toContainText('We found nothing');
  await expect(page.locator('[data-not-checked] li').first()).toBeVisible();
});

test('PDF: report download works', async ({ page }) => {
  await openTool(page);
  await check(page, fixture('pdf-metadata.pdf'));
  const [download] = await Promise.all([page.waitForEvent('download'), page.click('[data-report-pdf]')]);
  expect(download.suggestedFilename()).toBe('pdf-metadata-report.pdf');
  const bytes = await readFile(await download.path());
  expect(bytes.subarray(0, 5).toString('latin1')).toBe('%PDF-');
});

test('Word: "Accept all and clean" removes tracked changes; recheck is clean', async ({ page }) => {
  await openTool(page);
  await check(page, fixture('docx-tracked-changes.docx'));
  await expect(page.locator('.finding[data-id="docx.tracked-changes"]')).toBeVisible();
  await expect(page.locator('[data-changes-choice]')).toBeVisible();
  // Default must be the safe choice.
  await expect(page.locator('input[name="changes"][value="keep"]')).toBeChecked();
  await page.check('input[name="changes"][value="accept"]');

  const clean = await cleanAndSave(page);
  await page.click('[data-reset]');
  await check(page, { name: clean.name, mimeType: 'application/octet-stream', buffer: clean.buffer });
  await expect(page.locator('.finding[data-id="docx.tracked-changes"]')).toHaveCount(0);
});

test('Word: comments and metadata are removed by the clean copy', async ({ page }) => {
  await openTool(page);
  await check(page, fixture('docx-comments.docx'));
  await expect(page.locator('.finding[data-id="docx.comments"]')).toBeVisible();
  const clean = await cleanAndSave(page);
  await page.click('[data-reset]');
  await check(page, { name: clean.name, mimeType: 'application/octet-stream', buffer: clean.buffer });
  await expect(page.locator('.finding')).toHaveCount(0);
});

test('Unsupported files get an honest message', async ({ page }) => {
  await openTool(page);
  await check(page, { name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('hello') });
  await expect(page.locator('[data-summary]')).toContainText('cannot check this kind of file');
  await expect(page.locator('[data-clean]')).toBeHidden();
});

test('Works offline after the page has loaded', async ({ page, context }) => {
  await openTool(page);
  await context.setOffline(true);
  await context.route('**/*', (route) => route.abort());

  await check(page, fixture('pdf-white-text.pdf'));
  await expect(page.locator('.finding[data-id="pdf.white-text"]')).toBeVisible();
  const clean = await cleanAndSave(page);
  expect(clean.buffer.subarray(0, 5).toString('latin1')).toBe('%PDF-');

  await page.click('[data-reset]');
  await check(page, fixture('docx-metadata.docx'));
  await expect(page.locator('.finding[data-id="docx.metadata.author"]')).toBeVisible();
  await cleanAndSave(page);
});

test('Privacy: no request ever carries file data, and nothing goes to another site', async ({ page, context }) => {
  const MARKER = 'PRIVACY-MARKER-7f3a9c';
  const requests: { url: string; method: string; body: string | null }[] = [];
  context.on('request', (r) => requests.push({ url: r.url(), method: r.method(), body: r.postData() }));

  await openTool(page);
  const before = requests.length;

  // A Word file whose text, comment and name all carry the marker.
  const docx = await readFile(fixture('docx-comments.docx'));
  const name = `${MARKER}.docx`;
  await check(page, { name, mimeType: 'application/octet-stream', buffer: docx });
  await check(page, fixture('pdf-fake-redaction.pdf'));
  await page.locator('.finding[data-id="pdf.text-under-box"] summary').click();
  await expect(page.locator('canvas.page-view')).toBeVisible({ timeout: 30_000 });
  await cleanAndSave(page);
  await Promise.all([page.waitForEvent('download'), page.click('[data-report-pdf]')]);

  const origin = new URL(page.url()).origin;
  for (const r of requests) {
    const sameSite = r.url.startsWith(origin) || r.url.startsWith('blob:') || r.url.startsWith('data:');
    expect(sameSite, `request to another site: ${r.url}`).toBe(true);
    expect(r.method, `non-GET request: ${r.url}`).toBe('GET');
    expect(r.body).toBeNull();
    expect(r.url).not.toContain(MARKER);
    expect(r.url).not.toContain('123-45-6789');
  }
  // While checking and cleaning, only our own static files may load (none are needed after warm-up).
  const during = requests.slice(before).filter((r) => !r.url.startsWith('blob:'));
  for (const r of during) expect(r.url).toMatch(new RegExp(`^${origin}/(pdfjs/|_astro/)`));
});

test('Keyboard: the file picker is reachable and has a visible focus style', async ({ page }) => {
  await page.goto('/');
  await page.keyboard.press('Tab'); // brand
  await page.keyboard.press('Tab'); // nav link
  await page.keyboard.press('Tab'); // file input
  const focused = page.locator('[data-input]');
  await expect(focused).toBeFocused();
  const outline = await page.locator('[data-drop]').evaluate((el) => getComputedStyle(el).outlineStyle);
  expect(outline).toBe('solid');
});
