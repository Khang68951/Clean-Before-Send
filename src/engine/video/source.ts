/**
 * Random access to a file without loading all of it. Videos can be several gigabytes,
 * but the details we check sit in a few small boxes, so we read only those parts.
 */
export interface ByteSource {
  size: number;
  read(start: number, end: number): Promise<Uint8Array>;
}

export function bytesSource(bytes: Uint8Array): ByteSource {
  return { size: bytes.length, read: async (start, end) => bytes.subarray(start, end) };
}

export function blobSource(blob: Blob): ByteSource {
  return { size: blob.size, read: async (start, end) => new Uint8Array(await blob.slice(start, end).arrayBuffer()) };
}

/**
 * A file described as pieces: ranges of the original file, or new bytes.
 * Lets the clean copy of a large video reuse the original data without copying it.
 */
export type Piece = Uint8Array | [start: number, end: number];

export function joinPieces(original: Uint8Array, pieces: Piece[]): Uint8Array {
  const parts = pieces.map((p) => (p instanceof Uint8Array ? p : original.subarray(p[0], p[1])));
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}
