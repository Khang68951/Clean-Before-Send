/**
 * Readers and writers for the block structure of JPEG, PNG and WebP files.
 * Used to list metadata blocks and to rebuild a file without them.
 */

export interface JpegSegment {
  marker: number;
  /** Bytes after the 2-byte length field. */
  payload: Uint8Array;
  /** The whole segment, marker included. */
  raw: Uint8Array;
}

/** Segments before the image data (SOS). Returns them plus the offset where SOS starts. */
export function jpegSegmentsWithEnd(bytes: Uint8Array): { segments: JpegSegment[]; sos: number } {
  const segments: JpegSegment[] = [];
  let p = 2; // after SOI
  while (p + 4 <= bytes.length) {
    if (bytes[p] !== 0xff) throw new Error('Damaged JPEG');
    const marker = bytes[p + 1] ?? 0;
    if (marker === 0xff) {
      p++; // fill byte
      continue;
    }
    if (marker === 0xda || marker === 0xd9) return { segments, sos: p };
    if ((marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) {
      p += 2;
      continue;
    }
    const len = ((bytes[p + 2] ?? 0) << 8) | (bytes[p + 3] ?? 0);
    if (len < 2 || p + 2 + len > bytes.length) throw new Error('Damaged JPEG');
    segments.push({ marker, payload: bytes.subarray(p + 4, p + 2 + len), raw: bytes.subarray(p, p + 2 + len) });
    p += 2 + len;
  }
  throw new Error('Damaged JPEG');
}

export function jpegSegments(bytes: Uint8Array): JpegSegment[] {
  try {
    return jpegSegmentsWithEnd(bytes).segments;
  } catch {
    return [];
  }
}

export interface PngChunk {
  type: string;
  data: Uint8Array;
  raw: Uint8Array;
}

export function pngChunks(bytes: Uint8Array): PngChunk[] {
  const out: PngChunk[] = [];
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let p = 8;
  while (p + 12 <= bytes.length) {
    const len = view.getUint32(p);
    const type = String.fromCharCode(...bytes.subarray(p + 4, p + 8));
    const end = p + 12 + len;
    if (end > bytes.length) break;
    out.push({ type, data: bytes.subarray(p + 8, p + 8 + len), raw: bytes.subarray(p, end) });
    p = end;
    if (type === 'IEND') break;
  }
  return out;
}

export interface RiffChunk {
  type: string;
  raw: Uint8Array;
}

export function webpChunks(bytes: Uint8Array): RiffChunk[] {
  const out: RiffChunk[] = [];
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let p = 12;
  while (p + 8 <= bytes.length) {
    const type = String.fromCharCode(...bytes.subarray(p, p + 4));
    const len = view.getUint32(p + 4, true);
    const end = p + 8 + len + (len % 2);
    out.push({ type, raw: bytes.subarray(p, Math.min(end, bytes.length)) });
    p = end;
  }
  return out;
}

export function concat(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}
