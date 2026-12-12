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
  await check(page, { name: 'program.bin', mimeType: 'application/octet-stream', buffer: Buffer.from([0x7f, 0x45, 0x4c, 0x46, 2, 1, 1, 0, 0, 0, 0, 0, 0, 1, 2, 0xff]) });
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
  // Excel, a photo with GPS and a text file with secrets, all named with the marker.
  for (const [file, ext] of [['xlsx-secrets.xlsx', 'xlsx'], ['jpeg-gps.jpg', 'jpg'], ['text-ids.txt', 'txt']] as const) {
    await page.click('[data-reset]');
    await check(page, { name: `${MARKER}.${ext}`, mimeType: 'application/octet-stream', buffer: await readFile(fixture(file)) });
    if (ext !== 'txt') await cleanAndSave(page);
  }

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
  await page.keyboard.press('Tab'); // skip link
  await expect(page.locator('.skip-link')).toBeFocused();
  await expect(page.locator('.skip-link')).toBeInViewport();
  await page.keyboard.press('Tab'); // brand
  await page.keyboard.press('Tab'); // nav link
  // On wide screens the intro's "Check this yourself" link comes before the tool (it is hidden on phones).
  if (await page.locator('.trust a').isVisible()) await page.keyboard.press('Tab');
  await page.keyboard.press('Tab'); // "Where is this file going?"
  await expect(page.locator('[data-profile]')).toBeFocused();
  await page.keyboard.press('Tab'); // file input
  const focused = page.locator('[data-input]');
  await expect(focused).toBeFocused();
  const outline = await page.locator('[data-drop]').evaluate((el) => getComputedStyle(el).outlineStyle);
  expect(outline).toBe('solid');
});

test('Excel: finds hidden sheets and comments; the clean copy removes comments only', async ({ page }) => {
  await openTool(page);
  await check(page, fixture('xlsx-comments.xlsx'));
  await expect(page.locator('.finding[data-id="xlsx.comments"]')).toContainText('The clean copy fixes this');
  await expect(page.locator('[data-clean-note]')).toContainText('does not unhide');
  const clean = await cleanAndSave(page);
  expect(clean.name).toBe('xlsx-comments-clean.xlsx');
  await page.click('[data-reset]');
  await check(page, { name: clean.name, mimeType: 'application/octet-stream', buffer: clean.buffer });
  await expect(page.locator('.finding')).toHaveCount(0);

  await page.click('[data-reset]');
  await check(page, fixture('xlsx-hidden-sheet.xlsx'));
  await expect(page.locator('.finding[data-id="xlsx.hidden-sheets"] .fix')).toContainText('Unhide');
});

test('PowerPoint: speaker notes are found and removed', async ({ page }) => {
  await openTool(page);
  await check(page, fixture('pptx-notes.pptx'));
  const f = page.locator('.finding[data-id="pptx.speaker-notes"]');
  await expect(f).toContainText('Where: Slide 1');
  await expect(f).not.toContainText('layoffs');
  const clean = await cleanAndSave(page);
  await page.click('[data-reset]');
  await check(page, { name: clean.name, mimeType: 'application/octet-stream', buffer: clean.buffer });
  await expect(page.locator('.finding')).toHaveCount(0);
});

test('Photo: GPS is found without showing the exact spot; the clean copy has none', async ({ page }) => {
  await openTool(page);
  await check(page, fixture('jpeg-gps.jpg'));
  await expect(page.locator('.finding[data-id="image.gps"]')).toContainText('40.75, -73.99');
  await expect(page.locator('[data-report]')).not.toContainText('40.7484');
  const clean = await cleanAndSave(page);
  expect(clean.name).toBe('jpeg-gps-clean.jpg');
  await page.click('[data-reset]');
  await check(page, { name: clean.name, mimeType: 'image/jpeg', buffer: clean.buffer });
  await expect(page.locator('.finding')).toHaveCount(0);
});

test('Text file: secrets are found and never shown in full', async ({ page }) => {
  await openTool(page);
  await check(page, fixture('text-api-keys.txt'));
  await expect(page.locator('.finding[data-id="secret.api-key"]')).toBeVisible();
  const html = await page.locator('[data-report]').innerHTML();
  expect(html).not.toContain('AKIAABCDEFGHIJ7Q2X3Z');
  expect(html).toContain('AKIA…');
  await expect(page.locator('[data-clean]')).toBeHidden();
});

test('Profiles: where the file is going changes how serious findings are', async ({ page }) => {
  await openTool(page);
  await page.selectOption('[data-profile]', 'recruiting');
  await expect(page.locator('[data-profile-help]')).toContainText('Contact details count as high risk');
  await check(page, fixture('text-contacts.txt'));
  await expect(page.locator('.finding[data-id="pii.email"]')).toHaveAttribute('data-severity', 'high');
  await expect(page.locator('[data-profile-note]')).toContainText('Checked for: Sending a candidate profile');

  // Changing it afterwards re-rates the same report without a new check, and focus stays put.
  await page.focus('[data-profile]');
  await page.selectOption('[data-profile]', 'general');
  await expect(page.locator('.finding[data-id="pii.email"]')).toHaveAttribute('data-severity', 'info');
  await expect(page.locator('[data-profile-note]')).toBeHidden();
  await expect(page.locator('[data-profile]')).toBeFocused();
});

test('Clean copy is checked again: removed items are confirmed', async ({ page }) => {
  await openTool(page);
  await check(page, fixture('docx-comments.docx'));
  await cleanAndSave(page);
  const done = page.locator('[data-done]');
  await expect(done).toContainText('We checked the clean copy again', { timeout: 60_000 });
  await expect(done.locator('.verify .ok').first()).toContainText('Removed:');
  await expect(done.locator('.verify .bad')).toHaveCount(0);
});

test('PDF clean copy passes its own second check', async ({ page }) => {
  await openTool(page);
  await check(page, fixture('pdf-fake-redaction.pdf'));
  await cleanAndSave(page);
  const done = page.locator('[data-done]');
  await expect(done).toContainText('We checked the clean copy again', { timeout: 60_000 });
  await expect(done.locator('.verify .bad')).toHaveCount(0);
  await expect(done).toContainText('The new check found nothing else');
});

test('Text with invisible characters: found, and the clean copy removes them', async ({ page }) => {
  await openTool(page);
  const text = 'Invoice ready.\u200B See attached \u202Efdp.exe\n';
  await check(page, { name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from(text, 'utf8') });
  await expect(page.locator('.finding[data-id="text.hidden-characters"]')).toContainText('zero-width space');
  await expect(page.locator('.finding[data-id="text.hidden-control-characters"]')).toContainText('right-to-left override');
  const clean = await cleanAndSave(page);
  expect(clean.name).toBe('notes-clean.txt');
  expect(clean.buffer.toString('utf8')).toBe('Invoice ready. See attached fdp.exe\n');
  await expect(page.locator('[data-done] .verify .ok')).toHaveCount(2);
});

test('Several files at once: a list with a summary each, and each report on click', async ({ page }) => {
  await openTool(page);
  await page.setInputFiles('[data-input]', [fixture('docx-comments.docx'), fixture('jpeg-gps.jpg'), fixture('pdf-clean.pdf')]);
  const items = page.locator('[data-file-list] .file-pick');
  await expect(items).toHaveCount(3, { timeout: 60_000 });
  await expect(page.locator('[data-files]')).toBeFocused();
  await expect(items.nth(2)).toContainText('Nothing found');
  // The first file's report shows first.
  await expect(items.nth(0)).toHaveAttribute('aria-current', 'true');
  await expect(page.locator('[data-report-heading]')).toHaveText('Report: docx-comments.docx');

  await items.nth(1).click();
  await expect(items.nth(1)).toHaveAttribute('aria-current', 'true');
  await expect(page.locator('[data-report-heading]')).toHaveText('Report: jpeg-gps.jpg');
  await expect(page.locator('.finding[data-id="image.gps"]')).toBeVisible();

  // The clean copy is made from the selected file.
  const clean = await cleanAndSave(page);
  expect(clean.name).toBe('jpeg-gps-clean.jpg');

  // Changing the destination re-rates every file, not only the one shown.
  await page.selectOption('[data-profile]', 'public');
  await expect(page.locator('.finding[data-id="image.gps"]')).toHaveAttribute('data-severity', 'high');
  await items.nth(0).click();
  await expect(page.locator('[data-profile-note]')).toContainText('Posting publicly');
});

test('More than 20 files: the first 20 are checked and the user is told', async ({ page }) => {
  await openTool(page);
  const files = Array.from({ length: 21 }, (_, i) => ({ name: `f${i}.txt`, mimeType: 'text/plain', buffer: Buffer.from(`file ${i}`) }));
  await page.setInputFiles('[data-input]', files);
  await expect(page.locator('[data-file-list] .file-pick')).toHaveCount(20, { timeout: 60_000 });
  await expect(page.locator('[data-files-note]')).toContainText('Drop the other 1 in a second batch');
});

/** Load a video into a <video> element on a blank page and report whether the browser can play it. */
async function plays(page: Page, buffer: Buffer): Promise<string> {
  const blank = await page.context().newPage();
  await blank.goto('about:blank');
  const result = await blank.evaluate(async (b64) => {
    const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    const v = document.createElement('video');
    v.muted = true;
    v.preload = 'auto';
    v.src = URL.createObjectURL(new Blob([bytes], { type: 'video/mp4' }));
    return new Promise<string>((resolve) => {
      v.onloadeddata = () => resolve(`${v.videoWidth}x${v.videoHeight}`);
      v.onerror = () => resolve(`error ${v.error?.code ?? ''}`);
      setTimeout(() => resolve('timeout'), 10_000);
    });
  }, buffer.toString('base64'));
  await blank.close();
  return result;
}

test('Video: location found without the exact spot; the clean copy has none and still plays', async ({ page }) => {
  await openTool(page);
  const original = await readFile(fixture('video-gps.mp4'));
  expect(await plays(page, original)).toBe('64x48');
  await check(page, fixture('video-gps.mp4'));
  await expect(page.locator('.finding[data-id="video.gps"]')).toContainText('48.86, 2.29');
  await expect(page.locator('[data-report]')).not.toContainText('48.8584');
  await expect(page.locator('[data-format-choice]')).toBeHidden();
  const clean = await cleanAndSave(page);
  expect(clean.name).toBe('video-gps-clean.mp4');
  expect(clean.buffer.length).toBe(original.length);
  await expect(page.locator('[data-done] .verify .bad')).toHaveCount(0);
  await expect(page.locator('[data-done]')).toContainText('The new check found nothing else');
  expect(await plays(page, clean.buffer)).toBe('64x48');
});

test('Video: a GoPro GPS track is removed and the MOV name is kept', async ({ page }) => {
  await openTool(page);
  await check(page, fixture('video-gopro.mp4'));
  await expect(page.locator('.finding[data-id="video.gps-track"]')).toContainText('A GPS path saved in the video');
  const clean = await cleanAndSave(page);
  expect(clean.buffer.includes('GPS5')).toBe(false);
  expect(await plays(page, clean.buffer)).toBe('64x48');

  await page.click('[data-reset]');
  await check(page, fixture('video-iphone.mov'));
  await expect(page.locator('.finding[data-id="video.device"]')).toContainText('iPhone 15');
  const mov = await cleanAndSave(page);
  expect(mov.name).toBe('video-iphone-clean.mov');
  expect(mov.buffer.includes('iPhone')).toBe(false);
});

test('Save as: a PDF can come back as an editable Word file, without the hidden text', async ({ page }) => {
  await openTool(page);
  await check(page, fixture('pdf-fake-redaction.pdf'));
  const choice = page.locator('[data-format]');
  await expect(choice).toBeVisible();
  await expect(choice.locator('option').first()).toHaveText('Same as your file (.pdf)');
  await choice.selectOption('docx');
  await expect(page.locator('[data-clean-note]')).toContainText('only the text you can see');
  const clean = await cleanAndSave(page);
  expect(clean.name).toBe('pdf-fake-redaction-clean.docx');
  await expect(page.locator('[data-done] .verify .bad')).toHaveCount(0);

  await page.click('[data-reset]');
  await check(page, { name: clean.name, mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', buffer: clean.buffer });
  await expect(page.locator('.finding')).toHaveCount(0);
});

test('Save as: a photo can be saved in another picture format, with no hidden details', async ({ page }) => {
  await openTool(page);
  await check(page, fixture('jpeg-gps.jpg'));
  await page.locator('[data-format]').selectOption('png');
  const clean = await cleanAndSave(page);
  expect(clean.name).toBe('jpeg-gps-clean.png');
  expect([...clean.buffer.subarray(1, 4)].map((c) => String.fromCharCode(c)).join('')).toBe('PNG');
  await page.click('[data-reset]');
  await check(page, { name: clean.name, mimeType: 'image/png', buffer: clean.buffer });
  await expect(page.locator('.finding')).toHaveCount(0);
});
