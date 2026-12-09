export type FileKind = 'pdf' | 'zip' | 'unknown';

const ZIP_MAGIC = [0x50, 0x4b, 0x03, 0x04];

/** Decide the container type from the bytes, not the file name. */
export function sniffKind(bytes: Uint8Array): FileKind {
  // The spec allows a little junk before %PDF; readers accept it within the first 1024 bytes.
  const head = new TextDecoder('latin1').decode(bytes.subarray(0, 1024));
  if (head.includes('%PDF-')) return 'pdf';
  if (ZIP_MAGIC.every((b, i) => bytes[i] === b)) return 'zip';
  return 'unknown';
}
