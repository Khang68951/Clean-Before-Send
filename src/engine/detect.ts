export type FileKind = 'pdf' | 'zip' | 'jpeg' | 'png' | 'webp' | 'heic' | 'video' | 'unknown';

const ZIP_MAGIC = [0x50, 0x4b, 0x03, 0x04];
const PNG_MAGIC = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

function ascii(bytes: Uint8Array, start: number, end: number): string {
  return String.fromCharCode(...bytes.subarray(start, end));
}

/** Decide the container type from the bytes, not the file name. */
export function sniffKind(bytes: Uint8Array): FileKind {
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'jpeg';
  if (PNG_MAGIC.every((b, i) => bytes[i] === b)) return 'png';
  if (ascii(bytes, 0, 4) === 'RIFF' && ascii(bytes, 8, 12) === 'WEBP') return 'webp';
  if (ascii(bytes, 4, 8) === 'ftyp' && /^(heic|heix|hevc|hevx|heim|heis|mif1|msf1)$/.test(ascii(bytes, 8, 12))) return 'heic';
  if (isVideo(bytes)) return 'video';
  if (ZIP_MAGIC.every((b, i) => bytes[i] === b)) return 'zip';
  // The spec allows a little junk before %PDF; readers accept it within the first 1024 bytes.
  const head = new TextDecoder('latin1').decode(bytes.subarray(0, 1024));
  if (head.includes('%PDF-')) return 'pdf';
  return 'unknown';
}

/** Brands of MP4, MOV, M4V and 3GP video files. */
const VIDEO_BRANDS = /^(isom|iso[2-9a-z]|mp4[12]|mp71|avc1|hvc1|qt {2}|M4V[ HP]?|3g[p2][0-9a-c]|3g[eg][0-9]|MSNV|XAVC|mmp4|dby1|f4v |nvr1|CAEP|caqv)$/;
/** Same container, but pictures or sound only. */
const NOT_VIDEO = /^(heic|heix|hevc|hevx|heim|heis|mif1|msf1|avif|avis|M4A |M4B |M4P |F4A |F4B |crx )$/;
/** Old QuickTime files may start straight with one of these boxes, with no "ftyp". */
const QT_FIRST_BOX = /^(moov|mdat|wide|free|skip|pnot)$/;

/** MP4/MOV-family video, from the first bytes. */
export function isVideo(bytes: Uint8Array): boolean {
  if (bytes.length < 12) return false;
  const size = ((bytes[0] ?? 0) << 24 | (bytes[1] ?? 0) << 16 | (bytes[2] ?? 0) << 8 | (bytes[3] ?? 0)) >>> 0;
  const type = ascii(bytes, 4, 8);
  if (type === 'ftyp') {
    const major = ascii(bytes, 8, 12);
    if (NOT_VIDEO.test(major)) return false;
    const brands = [major];
    for (let p = 16; p + 4 <= Math.min(size, bytes.length, 64); p += 4) brands.push(ascii(bytes, p, p + 4));
    return brands.some((b) => VIDEO_BRANDS.test(b));
  }
  return QT_FIRST_BOX.test(type) && (size === 0 || size === 1 || size >= 8);
}

/**
 * Decode a file as text if it looks like text: no NUL bytes in UTF-8, or a UTF-16 byte-order mark.
 * Returns null for binary files.
 */
export function decodeText(bytes: Uint8Array): string | null {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes);
  const sample = bytes.subarray(0, 65536);
  if (sample.includes(0)) return null;
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(sample.length < bytes.length ? trimPartial(sample) : sample);
  } catch {
    return null;
  }
  return new TextDecoder('utf-8').decode(bytes);
}

/** Drop a UTF-8 character cut in half at the end of a sample. */
function trimPartial(b: Uint8Array): Uint8Array {
  const end = b.length;
  for (let i = 1; i <= 3 && end - i >= 0; i++) {
    const c = b[end - i] ?? 0;
    if ((c & 0xc0) === 0xc0) return b.subarray(0, end - i);
    if ((c & 0x80) === 0) break;
  }
  return b;
}
