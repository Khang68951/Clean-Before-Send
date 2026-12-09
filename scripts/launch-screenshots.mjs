// Makes the gallery pictures for launch posts (Product Hunt asks for 1270×760).
// Usage: npm run build, then: node scripts/launch-screenshots.mjs
// Uses only the made-up test files in tests/fixtures; no real documents.
import { spawn, spawnSync } from 'node:child_process';
import { mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';

const PORT = 4398;
const BASE = `http://localhost:${PORT}`;
const OUT = fileURLToPath(new URL('../docs/launch/screenshots/', import.meta.url));
const fixture = (name) => fileURLToPath(new URL(`../tests/fixtures/${name}`, import.meta.url));

const server = spawn('npx', ['astro', 'preview', '--port', String(PORT)], { shell: true, stdio: 'ignore' });
try {
  for (let i = 0; i < 60; i++) {
    try { if ((await fetch(BASE)).ok) break; } catch { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 500));
  }
  await mkdir(OUT, { recursive: true });
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1270, height: 760 }, deviceScaleFactor: 2 });

  const ready = () => page.locator('[data-tool]').waitFor({ state: 'attached' })
    .then(() => page.waitForSelector('[data-tool][data-ready="true"]', { timeout: 30_000 }));
  const check = async (file) => {
    await page.setInputFiles('[data-input]', fixture(file));
    await page.locator('[data-report]').waitFor({ state: 'visible', timeout: 60_000 });
  };

  await page.goto(`${BASE}/`);
  await ready();
  await page.screenshot({ path: `${OUT}1-home.png` });

  await page.goto(`${BASE}/check-pdf-redaction`);
  await ready();
  await check('pdf-fake-redaction.pdf');
  const finding = page.locator('.finding[data-id="pdf.text-under-box"]');
  await finding.locator('summary').click();
  await finding.locator('canvas.page-view').waitFor({ state: 'visible', timeout: 30_000 });
  await page.locator('[data-report]').evaluate((el) => el.scrollIntoView({ block: 'start' }));
  await page.screenshot({ path: `${OUT}2-fake-redaction.png` });

  await page.goto(`${BASE}/find-hidden-sheets-excel`);
  await ready();
  await check('xlsx-hidden-sheet.xlsx');
  await page.locator('[data-report]').evaluate((el) => el.scrollIntoView({ block: 'start' }));
  await page.screenshot({ path: `${OUT}3-excel-hidden-sheet.png` });

  await page.goto(`${BASE}/remove-location-from-photo`);
  await ready();
  await check('jpeg-gps.jpg');
  await page.locator('[data-report]').evaluate((el) => el.scrollIntoView({ block: 'start' }));
  await page.screenshot({ path: `${OUT}4-photo-location.png` });

  await browser.close();
  console.log(`Screenshots saved to ${OUT}`);
} finally {
  // shell: true starts a child shell; on Windows only taskkill /T stops the whole tree.
  if (process.platform === 'win32' && server.pid) spawnSync('taskkill', ['/pid', String(server.pid), '/T', '/F'], { stdio: 'ignore' });
  else server.kill();
}
