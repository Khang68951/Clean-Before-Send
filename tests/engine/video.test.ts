import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { analyzeFile, detectType } from '../../src/engine';
import { isVideo, sniffKind } from '../../src/engine/detect';
import { childBoxes, find, payload } from '../../src/engine/video/boxes';
import { analyzeVideo, parseIso6709, sampleRanges } from '../../src/engine/video/analyze';
import { planVideoClean } from '../../src/engine/video/clean';
import { bytesSource, joinPieces } from '../../src/engine/video/source';
import { compareAfterClean } from '../../src/engine/verify';
import type { Report } from '../../src/engine/types';

const load = (n: string) => new Uint8Array(readFileSync(new URL(`../fixtures/${n}`, import.meta.url)));
const check = (n: string): Promise<Report> => analyzeVideo(bytesSource(load(n)), n);
const ids = (r: Report) => r.findings.map((f) => f.id).sort();

async function clean(n: string): Promise<{ before: Uint8Array; after: Uint8Array }> {
  const before = load(n);
  return { before, after: joinPieces(before, await planVideoClean(bytesSource(before))) };
}

/** Sample ranges of every track that is still a "trak" box. */
function tracks(b: Uint8Array): { handler: string; samples: [number, number][] }[] {
  const moov = find(childBoxes(b, 0, b.length), 'moov');
  if (!moov) return [];
  return childBoxes(b, payload(moov), moov.end)
    .filter((t) => t.type === 'trak')
    .map((t) => {
      const mdia = find(childBoxes(b, payload(t), t.end), 'mdia');
      const kids = mdia ? childBoxes(b, payload(mdia), mdia.end) : [];
      const hdlr = find(kids, 'hdlr');
      const minf = find(kids, 'minf');
      const stbl = minf ? find(childBoxes(b, payload(minf), minf.end), 'stbl') : undefined;
      return {
        handler: hdlr ? String.fromCharCode(...b.subarray(payload(hdlr) + 8, payload(hdlr) + 12)) : '',
        samples: stbl ? sampleRanges(b, stbl) : [],
      };
    });
}

describe('video: detection', () => {
  it('knows MP4 and MOV from their first bytes', async () => {
    for (const n of ['video-clean.mp4', 'video-iphone.mov']) {
      expect(sniffKind(load(n))).toBe('video');
      expect(await detectType(load(n))).toBe('video');
    }
  });
  it('does not take HEIC, AVIF or M4A audio for video', () => {
    const ftyp = (major: string, compat = 'isom') => Uint8Array.from(`\0\0\0\x14ftyp${major}\0\0\0\0${compat}`, (c) => c.charCodeAt(0));
    expect(isVideo(ftyp('heic', 'mif1'))).toBe(false);
    expect(isVideo(ftyp('avif', 'mif1'))).toBe(false);
    expect(isVideo(ftyp('M4A ', 'isom'))).toBe(false);
    expect(isVideo(ftyp('mp42'))).toBe(true);
    expect(isVideo(new TextEncoder().encode('hello world, this is text'))).toBe(false);
  });
  it('analyzeFile sends videos to the video check', async () => {
    expect((await analyzeFile(load('video-gps.mp4'), 'a.mp4', { pdfjs: {} as never })).fileType).toBe('video');
  });
});

describe('video: clean file', () => {
  it('reports nothing for a video without metadata', async () => {
    const r = await check('video-clean.mp4');
    expect(r.findings).toEqual([]);
    expect(r.notChecked.some((x) => x.includes('What the video shows'))).toBe(true);
  });
});

describe('video findings', () => {
  it('Android-style MP4: place, names, notes, app and date', async () => {
    const r = await check('video-gps.mp4');
    expect(ids(r)).toEqual(['video.dates', 'video.gps', 'video.owner', 'video.software', 'video.text']);
    const gps = r.findings.find((f) => f.id === 'video.gps');
    expect(gps?.severity).toBe('high');
    // Rounded: the report never repeats the exact spot.
    expect(gps?.evidence).toBe('Near 48.86, 2.29 (exact position hidden here)');
    expect(r.findings.find((f) => f.id === 'video.owner')?.evidence).toBe('Jane Example');
    expect(r.findings.find((f) => f.id === 'video.dates')?.evidence).toBe('2024-01-02 03:04');
    // Notes are masked.
    expect(r.findings.find((f) => f.id === 'video.text')?.evidence).not.toContain('tower');
  });

  it('iPhone-style MOV: Apple keyed metadata and an editor XMP block', async () => {
    const r = await check('video-iphone.mov');
    expect(ids(r)).toEqual(['video.dates', 'video.device', 'video.edit-history', 'video.gps', 'video.software']);
    expect(r.findings.find((f) => f.id === 'video.gps')?.evidence).toContain('37.33, -122.03');
    expect(r.findings.find((f) => f.id === 'video.device')?.evidence).toBe('Apple · iPhone 15');
  });

  it('GoPro-style MP4: a GPS data track and camera boxes', async () => {
    const r = await check('video-gopro.mp4');
    expect(ids(r)).toEqual(['video.gps-track', 'video.other']);
    const track = r.findings.find((f) => f.id === 'video.gps-track');
    expect(track?.severity).toBe('high');
    expect(track?.fixable).toBe(true);
    expect(track?.evidence).toBe('GoPro (gpmd)');
    expect(r.findings.find((f) => f.id === 'video.other')?.evidence).toBe('FIRM, CAME');
  });

  it('says it cannot read a damaged video', async () => {
    const r = await analyzeVideo(bytesSource(load('video-clean.mp4').slice(0, 40)), 'cut.mp4');
    expect(ids(r)).toEqual(['video.unreadable']);
    expect(r.notChecked).toEqual(['Everything inside the file']);
  });

  it('reads ISO 6709 positions', () => {
    expect(parseIso6709('+37.3318-122.0312+011.000/')).toEqual({ lat: 37.3318, lon: -122.0312 });
    expect(parseIso6709('-33.8688+151.2093/')).toEqual({ lat: -33.8688, lon: 151.2093 });
    expect(parseIso6709('hello')).toBeNull();
    expect(parseIso6709('+4032.12-07400.5/')).toBeNull();
  });
});

describe('video clean copy', () => {
  it.each(['video-gps.mp4', 'video-iphone.mov', 'video-gopro.mp4'])('%s: same size, nothing left to find', async (n) => {
    const { before, after } = await clean(n);
    expect(after.length).toBe(before.length);
    const again = await analyzeVideo(bytesSource(after), n);
    expect(again.findings).toEqual([]);
    const cmp = compareAfterClean(await check(n), again, false);
    expect(cmp.stillThere).toEqual([]);
    expect(cmp.removed.length).toBeGreaterThan(0);
  });

  it('keeps every video frame byte for byte', async () => {
    for (const n of ['video-gps.mp4', 'video-iphone.mov', 'video-gopro.mp4']) {
      const { before, after } = await clean(n);
      const video = tracks(after).find((t) => t.handler === 'vide');
      expect(video?.samples.length).toBeGreaterThan(0);
      for (const [s, e] of video?.samples ?? []) expect(after.subarray(s, e)).toEqual(before.subarray(s, e));
    }
  });

  it('removes the GPS track and wipes its samples', async () => {
    const { before, after } = await clean('video-gopro.mp4');
    const gps = tracks(before).find((t) => t.handler === 'meta');
    expect(gps?.samples.length).toBe(1);
    for (const [s, e] of gps?.samples ?? []) {
      expect(new TextDecoder().decode(before.subarray(s, e))).toContain('GPS5');
      expect(after.subarray(s, e).every((x) => x === 0)).toBe(true);
    }
    expect(tracks(after).map((t) => t.handler)).toEqual(['vide']);
  });

  it('leaves no trace of the metadata text in the file', async () => {
    const { after } = await clean('video-iphone.mov');
    const text = new TextDecoder('latin1').decode(after);
    for (const s of ['iPhone', '37.3318', 'prproj', 'jane']) expect(text).not.toContain(s);
  });

  it('does not change a clean video', async () => {
    const { before, after } = await clean('video-clean.mp4');
    expect(after).toEqual(before);
  });
});
