import { readFileSync } from 'node:fs';
import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';
import { analyzeXlsx, columnIndex, columnName, hiddenWithData } from '../../src/engine/xlsx/analyze';
import { cleanXlsx } from '../../src/engine/xlsx/clean';
import type { Report } from '../../src/engine/types';

const load = (n: string) => new Uint8Array(readFileSync(new URL(`../fixtures/${n}`, import.meta.url)));
const check = (n: string): Promise<Report> => analyzeXlsx(load(n), n);
const ids = (r: Report) => r.findings.map((f) => f.id);
const find = async (n: string, id: string) => (await check(n)).findings.find((f) => f.id === id);

async function part(zip: JSZip, path: string): Promise<string> {
  const f = zip.file(path);
  if (!f) throw new Error(`missing ${path}`);
  return f.async('string');
}

describe('xlsx: clean files', () => {
  it.each(['xlsx-clean.xlsx', 'xlsx-clean-features.xlsx', 'xlsx-clean-web-link.xlsx'])('%s has no findings', async (n) => {
    const r = await check(n);
    expect(r.findings).toEqual([]);
    expect(r.fileType).toBe('xlsx');
    expect(r.notChecked.length).toBeGreaterThan(0);
  });
});

describe('helpers', () => {
  it('column letters', () => {
    expect(columnIndex('A1')).toBe(1);
    expect(columnIndex('AB12')).toBe(28);
    expect(columnName(28)).toBe('AB');
    expect(columnName(16384)).toBe('XFD');
  });
  it('hidden rows and columns only count when they hold data', () => {
    const xml = '<cols><col min="2" max="3" hidden="1"/></cols><sheetData><row r="1"><c r="A1"><v>1</v></c><c r="C1"><v>2</v></c></row><row r="2" hidden="1"><c r="A2" s="1"/></row><row r="3" hidden="1"><c r="A3"><v>3</v></c></row></sheetData>';
    expect(hiddenWithData(xml)).toEqual({ rows: [3], cols: [3] });
  });
});

describe('xlsx findings', () => {
  it('hidden sheet', async () => {
    const f = await find('xlsx-hidden-sheet.xlsx', 'xlsx.hidden-sheets');
    expect(f?.severity).toBe('high');
    expect(f?.evidence).toBe('Salaries');
  });
  it('very hidden sheet', async () => {
    const f = await find('xlsx-very-hidden.xlsx', 'xlsx.very-hidden-sheets');
    expect(f?.evidence).toBe('Margins');
  });
  it('hidden rows and columns with data', async () => {
    const f = await find('xlsx-hidden-rows-cols.xlsx', 'xlsx.hidden-rows-cols');
    expect(f?.evidence).toBe('Rows 3 · Columns C');
    expect(f?.location?.sheet).toBe('Staff');
  });
  it('comments, notes and their authors, counted once', async () => {
    const f = await find('xlsx-comments.xlsx', 'xlsx.comments');
    expect(f?.severity).toBe('high');
    expect(f?.title).toContain('1 comment');
    expect(f?.evidence).toContain('Jane Example');
  });
  it('links to other workbooks, with their path and cached values', async () => {
    const f = await find('xlsx-external-link.xlsx', 'xlsx.external-links');
    expect(f?.evidence).toContain('jane.example');
    expect(f?.explanation).toContain('keeps a copy');
  });
  it('metadata, folder path and the read-only user name', async () => {
    const r = await check('xlsx-metadata.xlsx');
    expect(ids(r)).toEqual(expect.arrayContaining(['xlsx.folder-path', 'xlsx.metadata.author', 'xlsx.metadata.company']));
    expect(r.findings.find((f) => f.id === 'xlsx.folder-path')?.evidence).toContain('Deals');
  });
  it('hidden and visible named ranges, but not built-in ones', async () => {
    const r = await check('xlsx-names.xlsx');
    expect(r.findings.find((f) => f.id === 'xlsx.hidden-names')?.evidence).toBe('OldRates');
    expect(r.findings.find((f) => f.id === 'xlsx.named-ranges')?.evidence).toBe('Total');
  });
  it('pivot cache and data connections', async () => {
    const r = await check('xlsx-pivot.xlsx');
    expect(ids(r)).toEqual(expect.arrayContaining(['xlsx.pivot-cache', 'xlsx.data-connections']));
    expect(r.findings.find((f) => f.id === 'xlsx.data-connections')?.explanation).toContain('server names');
  });
  it('secrets in text cells', async () => {
    const r = await check('xlsx-secrets.xlsx');
    expect(ids(r)).toEqual(expect.arrayContaining(['pii.card', 'secret.api-key']));
    expect(JSON.stringify(r)).not.toContain('4111 1111 1111 1111');
  });
  it('a damaged file is reported honestly', async () => {
    const r = await analyzeXlsx(new Uint8Array([0x50, 0x4b, 3, 4, 0, 0]), 'bad.xlsx');
    expect(ids(r)).toEqual(['xlsx.unreadable']);
    expect(r.notChecked).toEqual(['Everything inside the file']);
  });
});

describe('cleanXlsx', () => {
  it('removes comments, notes drawing, persons and their links', async () => {
    const out = await cleanXlsx(load('xlsx-comments.xlsx'));
    const zip = await JSZip.loadAsync(out);
    expect(zip.file('xl/comments1.xml')).toBeNull();
    expect(zip.file('xl/threadedComments/threadedComment1.xml')).toBeNull();
    expect(zip.file('xl/drawings/vmlDrawing1.vml')).toBeNull();
    expect(zip.file('xl/persons/person.xml')).toBeNull();
    expect(await part(zip, 'xl/worksheets/sheet1.xml')).not.toContain('legacyDrawing');
    expect(await part(zip, 'xl/worksheets/_rels/sheet1.xml.rels')).not.toContain('comments');
    expect(await part(zip, '[Content_Types].xml')).not.toContain('comments1');
    expect(ids(await analyzeXlsx(out, 'x.xlsx'))).toEqual([]);
  });
  it('removes metadata and the saved folder path', async () => {
    const out = await cleanXlsx(load('xlsx-metadata.xlsx'));
    const zip = await JSZip.loadAsync(out);
    const wb = await part(zip, 'xl/workbook.xml');
    expect(wb).not.toContain('absPath');
    expect(wb).not.toContain('Jane');
    expect(wb).toContain('readOnlyRecommended="1"');
    expect(ids(await analyzeXlsx(out, 'x.xlsx'))).toEqual([]);
  });
  it('leaves data alone: hidden sheets are still reported after cleaning', async () => {
    const out = await cleanXlsx(load('xlsx-hidden-sheet.xlsx'));
    expect(ids(await analyzeXlsx(out, 'x.xlsx'))).toEqual(['xlsx.hidden-sheets']);
  });
});
