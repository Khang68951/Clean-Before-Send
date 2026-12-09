/**
 * Clean copies of pictures without re-encoding: we rebuild the file from an allow-list of
 * blocks needed to show the image. Everything else (EXIF, GPS, XMP, IPTC, comments, text,
 * unknown blocks) is left out. Quality does not change.
 */
import { sniffKind } from '../detect';
import { concat, jpegSegmentsWithEnd, pngChunks, webpChunks } from './containers';

/** JPEG blocks we keep: JFIF header, colour profile (APP2 ICC), Adobe colour info (APP14), and image structure. */
function keepJpegSegment(marker: number, payload: Uint8Array): boolean {
  const id = String.fromCharCode(...payload.subarray(0, 12));
  if (marker === 0xe0) return id.startsWith('JFIF\0');
  if (marker === 0xe2) return id.startsWith('ICC_PROFILE');
  if (marker === 0xee) return id.startsWith('Adobe');
  if (marker >= 0xe1 && marker <= 0xef) return false; // EXIF, XMP, IPTC, maker data
  if (marker === 0xfe) return false; // comments
  return true; // DQT, SOF, DHT, DRI and other image structure
}

/** A tiny EXIF block holding only the rotation, so the picture still shows the right way up. */
export function orientationExif(orientation: number): Uint8Array {
  const tiffBytes = new Uint8Array(26);
  const v = new DataView(tiffBytes.buffer);
  tiffBytes.set([0x49, 0x49], 0); // "II"
  v.setUint16(2, 42, true);
  v.setUint32(4, 8, true);
  v.setUint16(8, 1, true); // one entry
  v.setUint16(10, 0x0112, true); // Orientation
  v.setUint16(12, 3, true); // SHORT
  v.setUint32(14, 1, true);
  v.setUint16(18, orientation, true);
  v.setUint32(22, 0, true); // no next IFD
  const payload = concat([new TextEncoder().encode('Exif\0\0'), tiffBytes]);
  const head = new Uint8Array([0xff, 0xe1, ((payload.length + 2) >> 8) & 0xff, (payload.length + 2) & 0xff]);
  return concat([head, payload]);
}

export function cleanJpeg(bytes: Uint8Array, orientation = 1): Uint8Array {
  const { segments, sos } = jpegSegmentsWithEnd(bytes);
  const kept = segments.filter((s) => keepJpegSegment(s.marker, s.payload)).map((s) => s.raw);
  const rotation = orientation >= 2 && orientation <= 8 ? [orientationExif(orientation)] : [];
  // Put the rotation block after JFIF, if there is one.
  const jfifFirst = kept[0] && kept[0][1] === 0xe0 ? 1 : 0;
  kept.splice(jfifFirst, 0, ...rotation);
  return concat([bytes.subarray(0, 2), ...kept, bytes.subarray(sos)]);
}

const PNG_KEEP = new Set(['IHDR', 'PLTE', 'IDAT', 'IEND', 'tRNS', 'gAMA', 'cHRM', 'sRGB', 'iCCP', 'sBIT', 'pHYs', 'bKGD', 'acTL', 'fcTL', 'fdAT']);

export function cleanPng(bytes: Uint8Array): Uint8Array {
  return concat([bytes.subarray(0, 8), ...pngChunks(bytes).filter((c) => PNG_KEEP.has(c.type)).map((c) => c.raw)]);
}

const WEBP_KEEP = new Set(['VP8 ', 'VP8L', 'VP8X', 'ALPH', 'ANIM', 'ANMF', 'ICCP']);

export function cleanWebp(bytes: Uint8Array): Uint8Array {
  const chunks = webpChunks(bytes)
    .filter((c) => WEBP_KEEP.has(c.type))
    .map((c) => {
      if (c.type !== 'VP8X') return c.raw;
      const copy = c.raw.slice();
      copy[8] = (copy[8] ?? 0) & ~0x0c; // clear the EXIF (0x08) and XMP (0x04) flags
      return copy;
    });
  const body = concat(chunks);
  const head = new Uint8Array(12);
  head.set([0x52, 0x49, 0x46, 0x46], 0); // RIFF
  new DataView(head.buffer).setUint32(4, body.length + 4, true);
  head.set([0x57, 0x45, 0x42, 0x50], 8); // WEBP
  return concat([head, body]);
}

export function imageExtension(bytes: Uint8Array): { ext: string; mime: string } | null {
  switch (sniffKind(bytes)) {
    case 'jpeg': return { ext: 'jpg', mime: 'image/jpeg' };
    case 'png': return { ext: 'png', mime: 'image/png' };
    case 'webp': return { ext: 'webp', mime: 'image/webp' };
    default: return null;
  }
}

/** Clean copy for JPEG, PNG and WebP. HEIC is not supported. */
export function cleanImage(bytes: Uint8Array, orientation = 1): Uint8Array {
  const kind = sniffKind(bytes);
  if (kind === 'jpeg') return cleanJpeg(bytes, orientation);
  if (kind === 'png') return cleanPng(bytes);
  if (kind === 'webp') return cleanWebp(bytes);
  throw new Error('We cannot make a clean copy of this kind of picture. Export it as JPEG or PNG with location turned off, then check it again.');
}
