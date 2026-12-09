import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { analyzePdf, countSavedVersions, type PdfjsLike } from '../../src/engine/pdf/analyze';
import { buildImagePdf } from '../../src/engine/pdf/clean';
import type { Report } from '../../src/engine/types';

const lib = pdfjs as unknown as PdfjsLike;

function load(name: string): Uint8Array {
  return new Uint8Array(readFileSync(new URL(`../fixtures/${name}`, import.meta.url)));
}

async function check(name: string): Promise<Report> {
  return analyzePdf(lib, load(name), name);
}

function ids(r: Report): string[] {
  return r.findings.map((f) => f.id);
}

describe('pdf: clean file', () => {
  it('reports nothing for a plain PDF without metadata', async () => {
    const r = await check('pdf-clean.pdf');
    expect(r.findings).toEqual([]);
    expect(r.notChecked.length).toBeGreaterThan(0);
  });
});

describe('pdf.text-under-box', () => {
  it('finds text under a black box and masks it', async () => {
    const r = await check('pdf-fake-redaction.pdf');
    const f = r.findings.find((x) => x.id === 'pdf.text-under-box');
    expect(f?.severity).toBe('high');
    expect(f?.title).toMatch(/black box/);
    expect(f?.location?.page).toBe(1);
    expect(f?.evidence).toBeDefined();
    expect(f?.evidence).not.toContain('123-45-6789');
  });
  it('finds text under a white box', async () => {
    const r = await check('pdf-whiteout.pdf');
    expect(r.findings.find((x) => x.id === 'pdf.text-under-box')?.title).toMatch(/hidden under a shape/);
  });
  it('does not flag a real redaction with no text below', async () => {
    expect(ids(await check('pdf-real-redaction.pdf'))).not.toContain('pdf.text-under-box');
  });
  it('does not flag white text painted on top of a dark banner', async () => {
    const r = await check('pdf-white-on-dark.pdf');
    expect(ids(r)).not.toContain('pdf.text-under-box');
    expect(ids(r)).not.toContain('pdf.white-text');
  });
  it('does not flag highlighter (multiply or see-through) boxes', async () => {
    expect(ids(await check('pdf-highlight.pdf'))).not.toContain('pdf.text-under-box');
  });
});

describe('pdf.white-text', () => {
  it('finds white text on a white page', async () => {
    const f = (await check('pdf-white-text.pdf')).findings.find((x) => x.id === 'pdf.white-text');
    expect(f?.severity).toBe('medium');
    expect(f?.evidence).not.toContain('approve');
  });
  it('does not flag normal black text', async () => {
    expect(ids(await check('pdf-clean.pdf'))).not.toContain('pdf.white-text');
  });
});

describe('pdf.tiny-text', () => {
  it('finds text smaller than 1.5 pt', async () => {
    expect(ids(await check('pdf-tiny-text.pdf'))).toContain('pdf.tiny-text');
  });
  it('does not flag 12 pt text', async () => {
    expect(ids(await check('pdf-clean.pdf'))).not.toContain('pdf.tiny-text');
  });
});

describe('pdf.text-off-page', () => {
  it('finds text placed outside the page', async () => {
    expect(ids(await check('pdf-off-page.pdf'))).toContain('pdf.text-off-page');
  });
  it('does not flag text inside the page', async () => {
    expect(ids(await check('pdf-clean.pdf'))).not.toContain('pdf.text-off-page');
  });
});

describe('pdf.invisible-text', () => {
  it('finds invisible text', async () => {
    const f = (await check('pdf-invisible-text.pdf')).findings.find((x) => x.id === 'pdf.invisible-text');
    expect(f?.severity).toBe('medium');
  });
  it('does not flag visible text', async () => {
    expect(ids(await check('pdf-clean.pdf'))).not.toContain('pdf.invisible-text');
  });
});

describe('pdf metadata', () => {
  it('finds author, title, software, dates', async () => {
    const r = await check('pdf-metadata.pdf');
    expect(ids(r)).toEqual(expect.arrayContaining(['pdf.metadata.author', 'pdf.metadata.title', 'pdf.metadata.software', 'pdf.metadata.dates']));
    expect(r.findings.find((f) => f.id === 'pdf.metadata.author')?.evidence).toBe('Jane Example');
  });
  it('reports no metadata for a file without any', async () => {
    expect(ids(await check('pdf-clean.pdf')).filter((i) => i.startsWith('pdf.metadata'))).toEqual([]);
  });
});

describe('pdf.attachments', () => {
  it('finds an attached file', async () => {
    const f = (await check('pdf-attachment.pdf')).findings.find((x) => x.id === 'pdf.attachments');
    expect(f?.evidence).toContain('salaries.csv');
  });
  it('does not flag a file without attachments', async () => {
    expect(ids(await check('pdf-clean.pdf'))).not.toContain('pdf.attachments');
  });
});

describe('pdf.comments', () => {
  it('finds a comment and its author', async () => {
    const f = (await check('pdf-comment.pdf')).findings.find((x) => x.id === 'pdf.comments');
    expect(f?.evidence).toContain('Jane Example');
  });
  it('does not treat a link as a comment', async () => {
    expect(ids(await check('pdf-web-link.pdf'))).not.toContain('pdf.comments');
  });
});

describe('pdf.redaction-not-applied', () => {
  it('finds a Redact annotation', async () => {
    expect(ids(await check('pdf-redact-annot.pdf'))).toContain('pdf.redaction-not-applied');
  });
  it('does not flag a file without one', async () => {
    expect(ids(await check('pdf-real-redaction.pdf'))).not.toContain('pdf.redaction-not-applied');
  });
});

describe('pdf.local-links', () => {
  it('finds a link to a local file path', async () => {
    expect(ids(await check('pdf-local-link.pdf'))).toContain('pdf.local-links');
  });
  it('does not flag a normal web link', async () => {
    expect(ids(await check('pdf-web-link.pdf'))).not.toContain('pdf.local-links');
  });
});

describe('pdf.hidden-layers', () => {
  it('finds a layer that is switched off', async () => {
    const f = (await check('pdf-hidden-layer.pdf')).findings.find((x) => x.id === 'pdf.hidden-layers');
    expect(f?.evidence).toContain('Internal notes');
  });
  it('does not flag a file without layers', async () => {
    expect(ids(await check('pdf-clean.pdf'))).not.toContain('pdf.hidden-layers');
  });
});

describe('pdf.javascript', () => {
  it('finds document scripts', async () => {
    expect(ids(await check('pdf-javascript.pdf'))).toContain('pdf.javascript');
  });
  it('does not flag a file without scripts', async () => {
    expect(ids(await check('pdf-clean.pdf'))).not.toContain('pdf.javascript');
  });
});

describe('pdf.incremental-saves', () => {
  it('finds an incremental update', async () => {
    expect(ids(await check('pdf-incremental.pdf'))).toContain('pdf.incremental-saves');
    expect(countSavedVersions(load('pdf-incremental.pdf'))).toBe(2);
  });
  it('does not flag a file saved once', async () => {
    expect(countSavedVersions(load('pdf-clean.pdf'))).toBe(1);
  });
});

describe('pdf: unreadable input', () => {
  it('reports a damaged file honestly', async () => {
    const r = await analyzePdf(lib, new TextEncoder().encode('%PDF-1.7\nthis is not a pdf'), 'bad.pdf');
    expect(ids(r)).toEqual(['pdf.unreadable']);
    expect(r.notChecked).toEqual(['Everything inside the file']);
  });
});

describe('pdf clean copy', () => {
  it('builds a picture-only PDF with no findings', async () => {
    // Smallest valid JPEG (1x1 white).
    const jpeg = Uint8Array.from(
      atob(
        '/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=',
      ),
      (c) => c.charCodeAt(0),
    );
    const bytes = await buildImagePdf([{ jpeg, widthPt: 612, heightPt: 792 }]);
    const r = await analyzePdf(lib, bytes, 'clean.pdf');
    expect(r.findings).toEqual([]);
  });
});
