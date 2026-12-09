import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { analyzeImage, readOrientation } from '../../src/engine/image/analyze';
import { cleanImage, cleanWebp } from '../../src/engine/image/clean';
import { jpegSegments, pngChunks } from '../../src/engine/image/containers';
import { sniffKind } from '../../src/engine/detect';
import type { Report } from '../../src/engine/types';

const load = (n: string) => new Uint8Array(readFileSync(new URL(`../fixtures/${n}`, import.meta.url)));
const check = (n: string): Promise<Report> => analyzeImage(load(n), n);
const ids = (r: Report) => r.findings.map((f) => f.id);
const find = async (n: string, id: string) => (await check(n)).findings.find((f) => f.id === id);

const CLEAN = ['jpeg-clean.jpg', 'jpeg-orientation.jpg', 'png-clean.png', 'png-colour-info.png'];
const BAD = ['jpeg-gps.jpg', 'jpeg-device.jpg', 'jpeg-owner.jpg', 'jpeg-thumbnail.jpg', 'jpeg-comment.jpg', 'jpeg-xmp.jpg', 'png-text.png', 'png-ai-prompt.png', 'png-exif-gps.png', 'png-xmp.png', 'png-secret-text.png'];

describe('images: clean files', () => {
  it.each(CLEAN)('%s has no findings', async (n) => {
    const r = await check(n);
    expect(r.findings).toEqual([]);
    expect(r.fileType).toBe('image');
    expect(r.notChecked.some((x) => x.includes('What the picture shows'))).toBe(true);
  });
});

describe('image findings', () => {
  it('GPS position, rounded in the report', async () => {
    for (const n of ['jpeg-gps.jpg', 'png-exif-gps.png']) {
      const f = await find(n, 'image.gps');
      expect(f?.severity).toBe('high');
      expect(f?.evidence).toContain('40.75, -73.99');
      expect(f?.evidence).not.toContain('40.7484');
    }
  });
  it('camera, lens and a masked serial number', async () => {
    const f = await find('jpeg-device.jpg', 'image.device');
    expect(f?.severity).toBe('medium');
    expect(f?.evidence).toContain('Canon EOS R5');
    expect(f?.evidence).not.toContain('0123456789AB');
  });
  it('just a phone model is only "good to know"', async () => {
    expect((await find('jpeg-gps.jpg', 'image.device'))?.severity).toBe('info');
  });
  it('owner names from EXIF and XMP', async () => {
    expect((await find('jpeg-owner.jpg', 'image.owner'))?.evidence).toContain('Jane Example');
    expect((await find('png-xmp.png', 'image.owner'))?.evidence).toContain('Jane Example');
  });
  it('embedded preview picture', async () => {
    expect(ids(await check('jpeg-thumbnail.jpg'))).toEqual(['image.thumbnail']);
  });
  it('JPEG comment, masked, and the phone number in it', async () => {
    const r = await check('jpeg-comment.jpg');
    expect(r.findings.find((f) => f.id === 'image.text')?.evidence).not.toContain('Oak Street');
    expect(ids(r)).toContain('pii.phone');
  });
  it('XMP edit history and software', async () => {
    expect(ids(await check('jpeg-xmp.jpg'))).toEqual(expect.arrayContaining(['image.owner', 'image.edit-history', 'image.software']));
  });
  it('PNG text and AI prompts', async () => {
    expect((await find('png-text.png', 'image.text'))?.evidence).toContain('Author, Comment');
    expect((await find('png-ai-prompt.png', 'image.text'))?.title).toContain('AI image prompt');
  });
  it('secrets in picture text', async () => {
    expect(ids(await check('png-secret-text.png'))).toContain('secret.api-key');
  });
});

describe('cleanImage', () => {
  it.each(BAD)('%s: clean copy has no findings and is still a picture', async (n) => {
    const out = cleanImage(load(n), await readOrientation(load(n)));
    expect(sniffKind(out)).toBe(sniffKind(load(n)));
    expect(ids(await analyzeImage(out, n))).toEqual([]);
  });
  it('JPEG: keeps image data byte for byte and drops EXIF, XMP and comments', () => {
    const src = load('jpeg-xmp.jpg');
    const out = cleanImage(src);
    expect(jpegSegments(out).map((s) => s.marker)).not.toContain(0xe1);
    expect(jpegSegments(out).map((s) => s.marker)).not.toContain(0xfe);
    // Everything from the start of scan onward is unchanged.
    const base = load('jpeg-clean.jpg');
    expect(Buffer.from(out.subarray(out.length - 200)).equals(Buffer.from(base.subarray(base.length - 200)))).toBe(true);
  });
  it('JPEG: keeps the rotation so the picture stays the right way up', async () => {
    const out = cleanImage(load('jpeg-orientation.jpg'), await readOrientation(load('jpeg-orientation.jpg')));
    expect(await readOrientation(out)).toBe(6);
    expect(ids(await analyzeImage(out, 'x.jpg'))).toEqual([]);
  });
  it('PNG: keeps colour chunks, drops text and EXIF', () => {
    expect(pngChunks(cleanImage(load('png-colour-info.png'))).map((c) => c.type)).toEqual(['IHDR', 'gAMA', 'sRGB', 'pHYs', 'IDAT', 'IEND']);
    expect(pngChunks(cleanImage(load('png-secret-text.png'))).map((c) => c.type)).toEqual(['IHDR', 'IDAT', 'IEND']);
  });
  it('WebP: drops EXIF and XMP chunks and their flags', () => {
    const chunk = (type: string, data: number[]) => {
      const len = data.length;
      return [...type].map((c) => c.charCodeAt(0)).concat([len & 255, (len >> 8) & 255, 0, 0], data, len % 2 ? [0] : []);
    };
    const body = [...chunk('VP8X', [0x0c, 0, 0, 0, 0, 0, 0, 0, 0, 0]), ...chunk('VP8L', [1, 2, 3]), ...chunk('EXIF', [9, 9]), ...chunk('XMP ', [8, 8])];
    const size = body.length + 4;
    const webp = new Uint8Array([0x52, 0x49, 0x46, 0x46, size & 255, (size >> 8) & 255, 0, 0, 0x57, 0x45, 0x42, 0x50, ...body]);
    const out = cleanWebp(webp);
    const text = String.fromCharCode(...out);
    expect(text).not.toContain('EXIF');
    expect(text).not.toContain('XMP ');
    expect(out[20]).toBe(0); // VP8X flags cleared
    expect(new DataView(out.buffer).getUint32(4, true)).toBe(out.length - 8);
  });
  it('HEIC cannot be cleaned, with a clear message', () => {
    const heic = new Uint8Array([0, 0, 0, 24, ...[...'ftypheic'].map((c) => c.charCodeAt(0)), 0, 0, 0, 0]);
    expect(sniffKind(heic)).toBe('heic');
    expect(() => cleanImage(heic)).toThrow(/JPEG or PNG/);
  });
});
