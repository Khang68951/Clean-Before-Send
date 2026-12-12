// One-time helper: encodes a few tiny VP9 frames with the browser's VideoEncoder (Playwright Chromium)
// and saves them to scripts/fixture-assets/vp9-frames.json. The video fixtures are muxed from these.
// Run: node scripts/fixtures/encode-frames.mjs
import { writeFile } from 'node:fs/promises';
import { chromium } from '@playwright/test';

const browser = await chromium.launch();
const page = await browser.newPage();
// WebCodecs needs a secure context; serve an empty page on a made-up https address (nothing leaves the machine).
await page.route('https://fixtures.invalid/', (r) => r.fulfill({ body: '<!doctype html><title>x</title>', contentType: 'text/html' }));
await page.goto('https://fixtures.invalid/');
const frames = await page.evaluate(async () => {
  const out = [];
  const encoder = new VideoEncoder({
    output: (chunk) => {
      const data = new Uint8Array(chunk.byteLength);
      chunk.copyTo(data);
      out.push({ key: chunk.type === 'key', data: btoa(String.fromCharCode(...data)) });
    },
    error: (e) => { throw e; },
  });
  encoder.configure({ codec: 'vp09.00.10.08', width: 64, height: 48, bitrate: 50_000, framerate: 10 });
  const canvas = new OffscreenCanvas(64, 48);
  const ctx = canvas.getContext('2d');
  for (let i = 0; i < 10; i++) {
    ctx.fillStyle = `hsl(${i * 36} 70% 50%)`;
    ctx.fillRect(0, 0, 64, 48);
    const frame = new VideoFrame(canvas, { timestamp: i * 100_000, duration: 100_000 });
    encoder.encode(frame, { keyFrame: i === 0 });
    frame.close();
  }
  await encoder.flush();
  return out;
});
await browser.close();
await writeFile(new URL('../fixture-assets/vp9-frames.json', import.meta.url), JSON.stringify({ width: 64, height: 48, fps: 10, frames }));
console.log(`Saved ${frames.length} frames`);
