// Copies pdf.js font, CMap and WASM data into public/pdfjs/ so they are served
// from our own origin. pdf.js only needs them to draw pages for the clean copy.
import { cp, mkdir, rm } from 'node:fs/promises';

const src = new URL('../node_modules/pdfjs-dist/', import.meta.url);
const dest = new URL('../public/pdfjs/', import.meta.url);
await rm(dest, { recursive: true, force: true });
await mkdir(dest, { recursive: true });
for (const dir of ['standard_fonts', 'cmaps', 'wasm']) {
  await cp(new URL(`${dir}/`, src), new URL(`${dir}/`, dest), { recursive: true });
}
console.log('pdf.js assets copied to public/pdfjs/');
