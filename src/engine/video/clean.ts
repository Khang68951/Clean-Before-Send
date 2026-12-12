/**
 * Clean copy of a video. Nothing is moved: metadata boxes are renamed to "free" and filled
 * with zeros, so every offset in the file stays valid and the video plays exactly as before.
 * GPS data tracks are blanked the same way, and their samples in the media data are zeroed.
 */
import { blankBox, scanVideo, type Patch } from './analyze';
import type { ByteSource, Piece } from './source';

const FREE = [0x66, 0x72, 0x65, 0x65]; // "free"

/** Ranges of the original file, plus replacement bytes, that make up the clean copy. */
export async function planVideoClean(src: ByteSource): Promise<Piece[]> {
  const scan = await scanVideo(src);
  if (!scan.ok || !scan.moov) throw new Error('We could not read this video, so we cannot make a clean copy.');
  const moov = scan.moov;

  const patches: Patch[] = [...scan.moovPatches];
  const zeroRanges: [number, number][] = [];
  if (!scan.fragmented) {
    for (const t of scan.dataTracks) {
      if (t.samples.length === 0) continue;
      patches.push(blankBox(t.box, moov.start));
      zeroRanges.push(...t.samples);
    }
  }

  const newMoov = scan.moovBytes.slice();
  // Rename first, then zero: a box nested in a blanked box is wiped along with its parent.
  for (const p of patches) if (p.typeAt !== undefined) newMoov.set(FREE, p.typeAt);
  for (const p of patches) newMoov.fill(0, p.at, p.at + p.len);

  // Replacements in file order: moov, blanked top-level boxes, zeroed samples.
  const replace: { start: number; end: number; bytes: Uint8Array }[] = [{ start: moov.start, end: moov.end, bytes: newMoov }];
  for (const box of scan.topBlank) {
    const head = await src.read(box.start, box.start + box.header);
    const bytes = new Uint8Array(box.end - box.start);
    bytes.set(head);
    bytes.set(FREE, 4);
    replace.push({ start: box.start, end: box.end, bytes });
  }
  for (const [start, end] of mergeRanges(zeroRanges)) {
    // Sample data lives in mdat, outside moov; skip anything that overlaps a box we already replace.
    if (replace.some((r) => start < r.end && end > r.start)) continue;
    replace.push({ start, end, bytes: new Uint8Array(end - start) });
  }
  replace.sort((a, b) => a.start - b.start);

  const pieces: Piece[] = [];
  let at = 0;
  for (const r of replace) {
    if (r.start > at) pieces.push([at, r.start]);
    pieces.push(r.bytes);
    at = r.end;
  }
  if (at < src.size) pieces.push([at, src.size]);
  return pieces;
}

function mergeRanges(ranges: [number, number][]): [number, number][] {
  const sorted = [...ranges].sort((a, b) => a[0] - b[0]);
  const out: [number, number][] = [];
  for (const [s, e] of sorted) {
    const last = out.at(-1);
    if (last && s <= last[1]) last[1] = Math.max(last[1], e);
    else out.push([s, e]);
  }
  return out;
}
