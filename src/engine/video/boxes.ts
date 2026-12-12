/**
 * Readers for the box structure of MP4, MOV, M4V and 3GP files (ISO base media file format).
 * Every box starts with a 4-byte size and a 4-byte type; size 1 means a 64-bit size follows,
 * size 0 means "to the end of the file".
 */

export interface Box {
  type: string;
  /** Offset of the first byte of the box. */
  start: number;
  /** Bytes in the size/type header (8 or 16). */
  header: number;
  /** Offset just past the box. */
  end: number;
}

/** Box type as text. Bytes map 1:1 to characters, so 0xA9 reads as "©". */
export function fourcc(b: Uint8Array, at: number): string {
  return String.fromCharCode(b[at] ?? 0, b[at + 1] ?? 0, b[at + 2] ?? 0, b[at + 3] ?? 0);
}

export function u32(b: Uint8Array, at: number): number {
  return (((b[at] ?? 0) << 24) | ((b[at + 1] ?? 0) << 16) | ((b[at + 2] ?? 0) << 8) | (b[at + 3] ?? 0)) >>> 0;
}

export function u64(b: Uint8Array, at: number): number {
  return u32(b, at) * 2 ** 32 + u32(b, at + 4);
}

/**
 * Read one box header at `at`. `limit` is where the parent ends.
 * Returns null if the header is damaged or runs past the parent.
 */
export function boxAt(b: Uint8Array, at: number, limit: number, offset = 0): Box | null {
  if (at + 8 > b.length) return null;
  let size = u32(b, at);
  let header = 8;
  if (size === 1) {
    if (at + 16 > b.length) return null;
    size = u64(b, at + 8);
    header = 16;
  } else if (size === 0) {
    size = limit - (at + offset);
  }
  if (size < header || at + offset + size > limit) return null;
  return { type: fourcc(b, at + 4), start: at + offset, header, end: at + offset + size };
}

/** The boxes inside b[from, to). Offsets are positions in b. Stops at the first damaged box. */
export function childBoxes(b: Uint8Array, from: number, to: number): Box[] {
  const out: Box[] = [];
  let p = from;
  while (p + 8 <= to) {
    const box = boxAt(b, p, to);
    if (!box) break;
    out.push(box);
    p = box.end;
  }
  return out;
}

/** Where the children of a box start. */
export function payload(box: Box): number {
  return box.start + box.header;
}

/**
 * Children of a "meta" box. In MP4 it has a 4-byte version/flags field first;
 * Apple's QuickTime "meta" does not. Tell them apart by looking for a box type.
 */
export function metaChildren(b: Uint8Array, meta: Box): Box[] {
  const p = payload(meta);
  const qt = /^[a-z©]{4}$/i.test(fourcc(b, p + 4)) && u32(b, p) >= 8;
  return childBoxes(b, qt ? p : p + 4, meta.end);
}

export function find(boxes: Box[], type: string): Box | undefined {
  return boxes.find((x) => x.type === type);
}
