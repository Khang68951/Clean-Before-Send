import { readFileSync } from 'node:fs';
import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import type { PdfjsLike } from '../../src/engine/pdf/analyze';
import { exportPdfText, pagesToText } from '../../src/engine/pdf/text-export';
import { buildTextDocx } from '../../src/engine/docx/write';
import { analyzeDocx } from '../../src/engine/docx/analyze';
import { analyzeText } from '../../src/engine/text/analyze';

const lib = pdfjs as unknown as PdfjsLike;
const load = (n: string) => new Uint8Array(readFileSync(new URL(`../fixtures/${n}`, import.meta.url)));
const textOf = async (n: string) => pagesToText(await exportPdfText(lib, load(n)));
const VISIBLE = 'This is a normal paragraph that everyone can see.';

describe('PDF to text: keeps what you see', () => {
  it('keeps the normal text', async () => {
    expect(await textOf('pdf-clean.pdf')).toBe(`${VISIBLE}\n`);
  });
  it('keeps text under a highlighter pen and a see-through box', async () => {
    const t = await textOf('pdf-highlight.pdf');
    expect(t).toContain('Important clause');
    expect(t).toContain('Another clause');
  });
  it('keeps white text on a dark banner', async () => {
    expect(await textOf('pdf-white-on-dark.pdf')).toContain('ANNUAL REPORT');
  });
});

describe('PDF to text: leaves out hidden text', () => {
  it.each([
    ['pdf-fake-redaction.pdf', '123-45-6789'],
    ['pdf-whiteout.pdf', 'Settlement'],
    ['pdf-white-text.pdf', 'ignore previous'],
    ['pdf-tiny-text.pdf', 'Internal draft'],
    ['pdf-off-page.pdf', 'Off page note'],
    ['pdf-invisible-text.pdf', 'Invisible secret'],
    ['pdf-redact-annot.pdf', '4111'],
  ])('%s', async (n, hidden) => {
    const t = await textOf(n);
    expect(t).not.toContain(hidden);
    expect(t).toContain(VISIBLE);
  });
});

describe('Word copy', () => {
  it('is a plain Word file with no details about who made it', async () => {
    const bytes = await buildTextDocx([['Line one', '', 'Line <two> & more'], ['Page two']]);
    const zip = await JSZip.loadAsync(bytes);
    expect(Object.keys(zip.files).sort()).toEqual(['[Content_Types].xml', '_rels/.rels', 'word/document.xml']);
    const doc = await zip.file('word/document.xml')?.async('string');
    expect(doc).toContain('Line &lt;two&gt; &amp; more');
    expect(doc).toContain('<w:br w:type="page"/>');
    const r = await analyzeDocx(bytes, 'copy.docx');
    expect(r.findings).toEqual([]);
  });

  it('a fake redaction does not come back in the Word copy', async () => {
    const bytes = await buildTextDocx(await exportPdfText(lib, load('pdf-fake-redaction.pdf')));
    const doc = await (await JSZip.loadAsync(bytes)).file('word/document.xml')?.async('string');
    expect(doc).toContain(VISIBLE);
    expect(doc).not.toContain('6789');
    expect((await analyzeDocx(bytes, 'copy.docx')).findings).toEqual([]);
  });

  it('the text copy has no findings either', async () => {
    expect(analyzeText(await textOf('pdf-fake-redaction.pdf'), 'copy.txt').findings).toEqual([]);
  });
});
