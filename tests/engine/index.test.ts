import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { analyzeFile, detectType } from '../../src/engine';
import type { PdfjsLike } from '../../src/engine/pdf/analyze';
import { buildReportPdf } from '../../src/engine/report/pdf-report';
import { maskText, maskToken } from '../../src/engine/mask';

const deps = { pdfjs: pdfjs as unknown as PdfjsLike };
const load = (n: string) => new Uint8Array(readFileSync(new URL(`../fixtures/${n}`, import.meta.url)));

describe('detectType', () => {
  it('detects by content, not by name', async () => {
    expect(await detectType(load('pdf-clean.pdf'))).toBe('pdf');
    expect(await detectType(load('docx-clean.docx'))).toBe('docx');
    expect(await detectType(new TextEncoder().encode('hello'))).toBeNull();
  });
  it('reports unsupported files honestly', async () => {
    const r = await analyzeFile(new TextEncoder().encode('hello'), 'notes.txt', deps);
    expect(r.findings[0]?.id).toBe('file.unsupported');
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
