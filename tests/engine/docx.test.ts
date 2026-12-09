import { readFileSync } from 'node:fs';
import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';
import { analyzeDocx } from '../../src/engine/docx/analyze';
import { acceptChanges, cleanDocx, countTrackedChanges } from '../../src/engine/docx/clean';
import type { Report } from '../../src/engine/types';

function load(name: string): Uint8Array {
  return new Uint8Array(readFileSync(new URL(`../fixtures/${name}`, import.meta.url)));
}

async function check(name: string): Promise<Report> {
  return analyzeDocx(load(name), name);
}

/** Read a part from a zip, failing the test if it is missing. */
async function part(zip: JSZip, path: string): Promise<string> {
  const f = zip.file(path);
  if (!f) throw new Error(`missing ${path}`);
  return f.async('string');
}

function ids(r: Report): string[] {
  return r.findings.map((f) => f.id);
}

describe('docx: clean file', () => {
  it('reports nothing for a plain document', async () => {
    const r = await check('docx-clean.docx');
    expect(r.findings).toEqual([]);
    expect(r.notChecked.length).toBeGreaterThan(0);
  });
});

describe('docx.tracked-changes', () => {
  it('finds insertions, deletions, formatting changes and authors, with deleted text masked', async () => {
    const f = (await check('docx-tracked-changes.docx')).findings.find((x) => x.id === 'docx.tracked-changes');
    expect(f?.severity).toBe('high');
    expect(f?.evidence).toContain('1 insertion');
    expect(f?.evidence).toContain('2 deletions');
    expect(f?.evidence).toContain('1 formatting change');
    expect(f?.evidence).toContain('Jane Example');
    expect(f?.evidence).toContain('Bob Reviewer');
    expect(f?.evidence).not.toContain('90000');
  });
  it('does not flag a document without changes', async () => {
    expect(ids(await check('docx-clean.docx'))).not.toContain('docx.tracked-changes');
  });
});

describe('docx.comments', () => {
  it('finds comments and their authors', async () => {
    const f = (await check('docx-comments.docx')).findings.find((x) => x.id === 'docx.comments');
    expect(f?.title).toBe('1 comment in the file');
    expect(f?.evidence).toContain('Jane Example');
  });
  it('does not flag a document without comments', async () => {
    expect(ids(await check('docx-clean.docx'))).not.toContain('docx.comments');
  });
});

describe('docx.hidden-text', () => {
  it('finds hidden runs and masks them', async () => {
    const f = (await check('docx-hidden-text.docx')).findings.find((x) => x.id === 'docx.hidden-text');
    expect(f?.severity).toBe('high');
    expect(f?.evidence).not.toContain('Acme');
  });
  it('ignores vanish="0" and hidden paragraph marks', async () => {
    expect(ids(await check('docx-hidden-off.docx'))).not.toContain('docx.hidden-text');
  });
});

describe('docx.white-text and docx.tiny-text', () => {
  it('finds white and tiny text', async () => {
    const r = await check('docx-white-tiny.docx');
    expect(ids(r)).toContain('docx.white-text');
    expect(ids(r)).toContain('docx.tiny-text');
  });
  it('ignores white text on a dark shade and normal sizes', async () => {
    const r = await check('docx-white-on-dark.docx');
    expect(ids(r)).not.toContain('docx.white-text');
    expect(ids(r)).not.toContain('docx.tiny-text');
  });
});

describe('docx metadata', () => {
  it('finds authors, company, template path, title, edit history, custom fields', async () => {
    const r = await check('docx-metadata.docx');
    expect(ids(r)).toEqual(
      expect.arrayContaining([
        'docx.metadata.author',
        'docx.metadata.company',
        'docx.metadata.template-path',
        'docx.metadata.title',
        'docx.metadata.edit-history',
        'docx.metadata.custom',
      ]),
    );
    expect(r.findings.find((f) => f.id === 'docx.metadata.author')?.evidence).toBe('Jane Example, Bob Reviewer');
  });
  it('reports nothing for empty metadata and the default template', async () => {
    expect(ids(await check('docx-clean.docx')).filter((i) => i.startsWith('docx.metadata'))).toEqual([]);
  });
});

describe('docx.local-links', () => {
  it('finds a link to a network share', async () => {
    expect(ids(await check('docx-local-link.docx'))).toContain('docx.local-links');
  });
  it('does not flag a web link', async () => {
    expect(ids(await check('docx-web-link.docx'))).not.toContain('docx.local-links');
  });
});

describe('docx.field-paths', () => {
  it('finds an INCLUDETEXT field with a local path', async () => {
    expect(ids(await check('docx-field-code.docx'))).toContain('docx.field-paths');
  });
  it('does not flag a PAGE field', async () => {
    expect(ids(await check('docx-page-field.docx'))).not.toContain('docx.field-paths');
  });
});

describe('docx.embedded-files', () => {
  it('lists embedded files', async () => {
    const f = (await check('docx-embedded.docx')).findings.find((x) => x.id === 'docx.embedded-files');
    expect(f?.evidence).toContain('Microsoft_Excel_Worksheet.xlsx');
  });
  it('does not flag a document without embeddings', async () => {
    expect(ids(await check('docx-clean.docx'))).not.toContain('docx.embedded-files');
  });
});

describe('docx: unreadable input', () => {
  it('reports a broken file honestly', async () => {
    const r = await analyzeDocx(new TextEncoder().encode('PK not really a zip'), 'bad.docx');
    expect(ids(r)).toEqual(['docx.unreadable']);
  });
});

describe('docx clean', () => {
  it('"Accept all and clean" removes tracked changes, keeping the accepted text', async () => {
    const cleaned = await cleanDocx(load('docx-tracked-changes.docx'), { acceptTrackedChanges: true });
    const xml = await part(await JSZip.loadAsync(cleaned), 'word/document.xml');
    expect(countTrackedChanges(xml)).toBe(0);
    expect(xml).toContain('120000');
    expect(xml).not.toContain('90000');
    expect(xml).toContain('Bold now.');
    expect(ids(await analyzeDocx(cleaned, 'x.docx'))).not.toContain('docx.tracked-changes');
  });

  it('"Keep and just warn" does not touch tracked changes', async () => {
    const cleaned = await cleanDocx(load('docx-tracked-changes.docx'), { acceptTrackedChanges: false });
    expect(ids(await analyzeDocx(cleaned, 'x.docx'))).toContain('docx.tracked-changes');
  });

  it('removes comments, their anchors and relationships', async () => {
    const cleaned = await cleanDocx(load('docx-comments.docx'), { acceptTrackedChanges: false });
    const zip = await JSZip.loadAsync(cleaned);
    expect(zip.file('word/comments.xml')).toBeNull();
    expect(zip.file('word/people.xml')).toBeNull();
    const doc = await part(zip, 'word/document.xml');
    expect(doc).not.toMatch(/comment(RangeStart|RangeEnd|Reference)/);
    expect(doc).toContain('We propose 100k.');
    const rels = await part(zip, 'word/_rels/document.xml.rels');
    expect(rels).not.toContain('comments.xml');
    const ct = await part(zip, '[Content_Types].xml');
    expect(ct).not.toContain('comments.xml');
    expect(await analyzeDocx(cleaned, 'x.docx').then(ids)).toEqual([]);
  });

  it('removes personal metadata', async () => {
    const cleaned = await cleanDocx(load('docx-metadata.docx'), { acceptTrackedChanges: false });
    const r = await analyzeDocx(cleaned, 'x.docx');
    expect(ids(r).filter((i) => i.startsWith('docx.metadata'))).toEqual([]);
    const zip = await JSZip.loadAsync(cleaned);
    expect(zip.file('docProps/custom.xml')).toBeNull();
    expect(await part(zip, 'docProps/core.xml')).not.toContain('Jane');
  });

  it('neutralises links to local files', async () => {
    const cleaned = await cleanDocx(load('docx-local-link.docx'), { acceptTrackedChanges: false });
    expect(ids(await analyzeDocx(cleaned, 'x.docx'))).not.toContain('docx.local-links');
  });

  it('leaves a clean document readable and unchanged in text', async () => {
    const cleaned = await cleanDocx(load('docx-clean.docx'), { acceptTrackedChanges: true });
    const xml = await part(await JSZip.loadAsync(cleaned), 'word/document.xml');
    expect(xml).toContain('A plain letter with nothing hidden.');
  });

  it('acceptChanges does not eat text after a self-closing deletion marker', () => {
    const xml = '<w:p><w:pPr><w:rPr><w:del w:id="1" w:author="A"/></w:rPr></w:pPr><w:r><w:t>keep me</w:t></w:r></w:p><w:del w:id="2"><w:r><w:delText>x</w:delText></w:r></w:del>';
    const out = acceptChanges(xml);
    expect(out).toContain('keep me');
    expect(out).not.toContain('delText');
  });
});
