import { readFileSync } from 'node:fs';
import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';
import { analyzePptx, notesText, offSlideText } from '../../src/engine/pptx/analyze';
import { cleanPptx } from '../../src/engine/pptx/clean';
import type { Report } from '../../src/engine/types';

const load = (n: string) => new Uint8Array(readFileSync(new URL(`../fixtures/${n}`, import.meta.url)));
const check = (n: string): Promise<Report> => analyzePptx(load(n), n);
const ids = (r: Report) => r.findings.map((f) => f.id);
const find = async (n: string, id: string) => (await check(n)).findings.find((f) => f.id === id);

async function part(zip: JSZip, path: string): Promise<string> {
  const f = zip.file(path);
  if (!f) throw new Error(`missing ${path}`);
  return f.async('string');
}

describe('pptx: clean files', () => {
  it.each(['pptx-clean.pptx', 'pptx-clean-empty-notes.pptx', 'pptx-clean-web-link.pptx'])('%s has no findings', async (n) => {
    const r = await check(n);
    expect(r.findings).toEqual([]);
    expect(r.fileType).toBe('pptx');
  });
});

describe('helpers', () => {
  it('notes text skips the slide number', () => {
    const xml =
      '<p:sp><p:nvSpPr><p:nvPr><p:ph type="body" idx="1"/></p:nvPr></p:nvSpPr><p:txBody><a:p><a:r><a:t>Say this</a:t></a:r></a:p></p:txBody></p:sp>' +
      '<p:sp><p:nvSpPr><p:nvPr><p:ph type="sldNum"/></p:nvPr></p:nvSpPr><p:txBody><a:p><a:fld><a:t>3</a:t></a:fld></a:p></p:txBody></p:sp>';
    expect(notesText(xml)).toBe('Say this');
  });
  it('shapes inside groups are not checked against the slide edges', () => {
    const grouped = '<p:grpSp><p:sp><a:off x="99999999" y="0"/><a:ext cx="10" cy="10"/><a:t>in group</a:t></p:sp></p:grpSp>';
    expect(offSlideText(grouped, 100, 100)).toEqual([]);
    expect(offSlideText('<p:sp><a:off x="200" y="0"/><a:ext cx="10" cy="10"/><a:p><a:t>away</a:t></a:p></p:sp>', 100, 100)).toEqual(['away']);
  });
});

describe('pptx findings', () => {
  it('hidden slide', async () => {
    const f = await find('pptx-hidden-slide.pptx', 'pptx.hidden-slides');
    expect(f?.severity).toBe('high');
    expect(f?.location?.slide).toBe(2);
  });
  it('speaker notes, masked', async () => {
    const f = await find('pptx-notes.pptx', 'pptx.speaker-notes');
    expect(f?.evidence).toContain('Slide 1');
    expect(f?.evidence).not.toContain('layoffs');
  });
  it('old-style comments and authors', async () => {
    const f = await find('pptx-comments.pptx', 'pptx.comments');
    expect(f?.title).toBe('1 comment in the file');
    expect(f?.evidence).toBe('By: Jane Example');
  });
  it('new-style comments and authors', async () => {
    const f = await find('pptx-modern-comments.pptx', 'pptx.comments');
    expect(f?.evidence).toBe('By: Bob Reviewer');
  });
  it('content outside the slide', async () => {
    const f = await find('pptx-off-slide.pptx', 'pptx.off-slide');
    expect(f?.evidence).toContain('Slide 1');
    expect(f?.evidence).not.toContain('95k');
  });
  it('metadata', async () => {
    expect(ids(await check('pptx-metadata.pptx'))).toEqual(expect.arrayContaining(['pptx.metadata.author', 'pptx.metadata.company', 'pptx.metadata.title']));
  });
  it('links to network files', async () => {
    expect((await find('pptx-local-link.pptx', 'pptx.local-links'))?.evidence).toContain('fileserver');
  });
  it('passwords on a slide', async () => {
    const f = await find('pptx-secrets.pptx', 'secret.password');
    expect(f?.location?.slide).toBe(1);
    expect(f?.evidence).not.toContain('Summer2024');
  });
});

describe('cleanPptx', () => {
  it('removes notes, comments and authors, and the copy checks clean', async () => {
    for (const n of ['pptx-notes.pptx', 'pptx-comments.pptx', 'pptx-modern-comments.pptx', 'pptx-metadata.pptx', 'pptx-local-link.pptx']) {
      const out = await cleanPptx(load(n));
      expect(ids(await analyzePptx(out, n)), n).toEqual([]);
    }
  });
  it('leaves no broken links behind', async () => {
    const zip = await JSZip.loadAsync(await cleanPptx(load('pptx-modern-comments.pptx')));
    expect(await part(zip, 'ppt/slides/slide1.xml')).not.toContain('commentRel');
    expect(await part(zip, 'ppt/slides/_rels/slide1.xml.rels')).not.toContain('modernComment');
    expect(await part(zip, 'ppt/_rels/presentation.xml.rels')).not.toContain('authors.xml');
    expect(await part(zip, '[Content_Types].xml')).not.toContain('authors');
  });
  it('keeps hidden slides (reported, not removed)', async () => {
    expect(ids(await analyzePptx(await cleanPptx(load('pptx-hidden-slide.pptx')), 'x.pptx'))).toEqual(['pptx.hidden-slides']);
  });
});
