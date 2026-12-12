import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { analyzeFile, detectType } from '../../src/engine';
import type { PdfjsLike } from '../../src/engine/pdf/analyze';
import { buildReportPdf } from '../../src/engine/report/pdf-report';
import { maskText, maskToken } from '../../src/engine/mask';

const deps = { pdfjs: pdfjs as unknown as PdfjsLike };
/** Bytes that are not text and not a known format. */
// An ELF program: binary, and not a kind of file we check.
const BINARY = new Uint8Array([0x7f, 0x45, 0x4c, 0x46, 2, 1, 1, 0, 0, 0, 0, 0, 0, 1, 2, 0xff]);
const load = (n: string) => new Uint8Array(readFileSync(new URL(`../fixtures/${n}`, import.meta.url)));

describe('detectType', () => {
  it('detects by content, not by name', async () => {
    expect(await detectType(load('pdf-clean.pdf'))).toBe('pdf');
    expect(await detectType(load('docx-clean.docx'))).toBe('docx');
    expect(await detectType(load('xlsx-clean.xlsx'))).toBe('xlsx');
    expect(await detectType(load('pptx-clean.pptx'))).toBe('pptx');
    expect(await detectType(load('jpeg-clean.jpg'))).toBe('image');
    expect(await detectType(load('png-clean.png'))).toBe('image');
    expect(await detectType(new TextEncoder().encode('hello'))).toBe('text');
    expect(await detectType(BINARY)).toBeNull();
  });
  it('reports unsupported files honestly', async () => {
    const r = await analyzeFile(BINARY, 'movie.mp4', deps);
    expect(r.findings[0]?.id).toBe('file.unsupported');
    expect(r.notChecked).toEqual(['Everything inside the file']);
  });
  it('says so when a video is cut short', async () => {
    const stub = new Uint8Array([0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d, 0, 1, 2, 0xff]);
    const r = await analyzeFile(stub, 'movie.mp4', deps);
    expect(r.findings[0]?.id).toBe('video.unreadable');
    expect(r.notChecked).toEqual(['Everything inside the file']);
  });
  it('a renamed PDF is still checked as PDF', async () => {
    const r = await analyzeFile(load('pdf-fake-redaction.pdf'), 'looks-like.docx', deps);
    expect(r.fileType).toBe('pdf');
  });
});

describe('mask', () => {
  it('never shows the full value', () => {
    expect(maskToken('AKIAABCDEFGHIJ7Q2X')).toBe('AKIA…7Q2X');
    expect(maskText('Client SSN 123-45-6789')).not.toContain('6789');
    expect(maskText('Client SSN 123-45-6789')).toContain('22 characters');
  });
});

describe('report PDF', () => {
  it('builds a readable PDF without metadata, and survives odd characters', async () => {
    const r = await analyzeFile(load('pdf-metadata.pdf'), 'Ünïcødé 名前.pdf', deps);
    const bytes = await buildReportPdf(r);
    const report = await analyzeFile(bytes, 'report.pdf', deps);
    expect(report.findings.filter((f) => f.id.startsWith('pdf.metadata'))).toEqual([]);
  });
});
