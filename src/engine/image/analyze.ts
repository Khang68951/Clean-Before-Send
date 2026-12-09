import exifr from 'exifr';
import type { Finding, Report } from '../types';
import { maskText, maskToken, shorten } from '../mask';
import { sniffKind } from '../detect';
import { SCAN_NOT_CHECKED, scanText } from '../text/scan';
import { pngChunks, jpegSegments } from './containers';

export type ImageKind = 'jpeg' | 'png' | 'webp' | 'heic';

export const IMAGE_NOT_CHECKED = [
  'What the picture shows: faces, screens, papers, street signs or house numbers',
  'Text inside the picture',
  'Camera-brand "maker notes" in detail',
  'The video part of Live Photos',
  SCAN_NOT_CHECKED,
];

/** exifr output with mergeOutput: false. Values are whatever the file holds. */
type Block = Record<string, unknown>;
type Meta = Record<string, Block | undefined>;

export async function readMeta(bytes: Uint8Array): Promise<Meta> {
  try {
    const out: unknown = await exifr.parse(bytes, {
      tiff: true,
      ifd0: {},
      exif: true,
      gps: true,
      ifd1: true,
      interop: false,
      xmp: true,
      iptc: true,
      icc: false,
      jfif: false,
      ihdr: false,
      makerNote: false,
      userComment: true,
      mergeOutput: false,
      reviveValues: false,
      multiSegment: true,
    });
    return out && typeof out === 'object' ? (out as Meta) : {};
  } catch {
    // exifr throws on files with no metadata at all.
    return {};
  }
}

function str(v: unknown): string {
  if (v === null || v === undefined) return '';
  if (typeof v === 'string') return v.replace(/\0+$/, '').trim();
  if (typeof v === 'number') return String(v);
  if (Array.isArray(v)) return v.map(str).filter(Boolean).join(', ');
  if (v instanceof Uint8Array) return '';
  if (typeof v === 'object') {
    const o = v as Record<string, unknown>;
    // XMP language alternatives look like { lang: 'x-default', value: '...' }.
    if ('value' in o) return str(o.value);
    return Object.values(o).map(str).filter(Boolean).join(', ');
  }
  return '';
}

function pick(meta: Meta, keys: [block: string, key: string][]): string[] {
  const out: string[] = [];
  for (const [b, k] of keys) {
    const v = str(meta[b]?.[k]);
    if (v && !out.includes(v)) out.push(v);
  }
  return out;
}

function toDegrees(v: unknown, ref: unknown): number | null {
  if (typeof v === 'number') return v;
  if (!Array.isArray(v) || v.length === 0) return null;
  const [d = 0, m = 0, s = 0] = v.map(Number);
  let deg = d + m / 60 + s / 3600;
  if (ref === 'S' || ref === 'W') deg = -deg;
  return Number.isFinite(deg) ? deg : null;
}

export function gpsOf(meta: Meta): { lat: number; lon: number } | null {
  const g = meta.gps ?? {};
  const lat = typeof g.latitude === 'number' ? g.latitude : toDegrees(g.GPSLatitude, g.GPSLatitudeRef);
  const lon = typeof g.longitude === 'number' ? g.longitude : toDegrees(g.GPSLongitude, g.GPSLongitudeRef);
  if (lat === null || lon === null || (lat === 0 && lon === 0)) return null;
  return { lat, lon };
}

interface TextNote {
  key: string;
  value: string;
}

/** Free-text notes: JPEG comments, PNG text chunks and EXIF description fields. */
function textNotes(bytes: Uint8Array, kind: ImageKind, meta: Meta): TextNote[] {
  const notes: TextNote[] = [];
  if (kind === 'jpeg') {
    for (const s of jpegSegments(bytes)) {
      if (s.marker === 0xfe) notes.push({ key: 'Comment', value: new TextDecoder('latin1').decode(s.payload) });
    }
  }
  if (kind === 'png') {
    for (const c of pngChunks(bytes)) {
      if (c.type !== 'tEXt' && c.type !== 'iTXt' && c.type !== 'zTXt') continue;
      const zero = c.data.indexOf(0);
      const key = new TextDecoder('latin1').decode(c.data.subarray(0, zero < 0 ? c.data.length : zero));
      if (key === 'XML:com.adobe.xmp') continue;
      let value = '';
      if (c.type === 'tEXt') value = new TextDecoder('latin1').decode(c.data.subarray(zero + 1));
      if (c.type === 'iTXt') {
        // keyword \0 compressed-flag method lang \0 translated \0 text
        const compressed = c.data[zero + 1] === 1;
        let p = zero + 3;
        for (let n = 0; n < 2 && p < c.data.length; p++) if (c.data[p] === 0) n++;
        value = compressed ? '(compressed text)' : new TextDecoder('utf-8').decode(c.data.subarray(p));
      }
      if (c.type === 'zTXt') value = '(compressed text)';
      notes.push({ key, value });
    }
  }
  for (const [b, k] of [['ifd0', 'ImageDescription'], ['exif', 'UserComment'], ['ifd0', 'XPComment'], ['ifd0', 'XPSubject'], ['ifd0', 'XPKeywords'], ['dc', 'description']] as const) {
    const v = str(meta[b]?.[k]);
    if (v && !/^(ASCII|UNICODE)?\s*$/.test(v)) notes.push({ key: k, value: v });
  }
  return notes;
}

export async function analyzeImage(bytes: Uint8Array, fileName: string): Promise<Report> {
  const kind = sniffKind(bytes) as ImageKind;
  const findings: Finding[] = [];
  const report: Report = {
    fileName,
    fileType: 'image',
    findings,
    checkedAt: new Date().toISOString(),
    notChecked: [...IMAGE_NOT_CHECKED],
  };
  const meta = await readMeta(bytes);

  // 1. Location.
  const gps = gpsOf(meta);
  if (gps) {
    findings.push({
      id: 'image.gps',
      severity: 'high',
      title: 'The place where the photo was taken',
      explanation: 'The picture holds GPS coordinates. Anyone can paste them into a map and see the exact spot, such as your home.',
      // Rounded to about 1 km, so the report itself does not repeat the exact spot.
      evidence: `Near ${gps.lat.toFixed(2)}, ${gps.lon.toFixed(2)} (exact position hidden here)`,
      fixable: true,
    });
  }
  const places = pick(meta, [['photoshop', 'City'], ['photoshop', 'State'], ['photoshop', 'Country'], ['Iptc4xmpCore', 'Location'], ['iptc', 'City'], ['iptc', 'Sublocation'], ['iptc', 'Country']]);
  if (places.length > 0) {
    findings.push({
      id: 'image.place-names',
      severity: 'medium',
      title: 'Place names saved in the picture',
      explanation: 'The picture has a city, area or country written into it.',
      evidence: shorten(places.join(', '), 60),
      fixable: true,
    });
  }

  // 2. Owner and author names.
  const owners = pick(meta, [
    ['ifd0', 'Artist'], ['ifd0', 'Copyright'], ['ifd0', 'XPAuthor'], ['exif', 'OwnerName'], ['exif', 'CameraOwnerName'],
    ['dc', 'creator'], ['dc', 'rights'], ['iptc', 'Byline'], ['iptc', 'By-line'], ['iptc', 'Credit'], ['photoshop', 'Credit'],
  ]);
  if (owners.length > 0) {
    findings.push({
      id: 'image.owner',
      severity: 'medium',
      title: 'Names of the owner or author',
      explanation: 'The picture says who took it or who owns the camera.',
      evidence: shorten(owners.join(', '), 60),
      fixable: true,
    });
  }

  // 3. Camera or phone, and serial numbers.
  const device = pick(meta, [['ifd0', 'Make'], ['ifd0', 'Model'], ['exif', 'LensMake'], ['exif', 'LensModel'], ['aux', 'Lens']]);
  const serials = pick(meta, [['exif', 'SerialNumber'], ['exif', 'BodySerialNumber'], ['exif', 'LensSerialNumber'], ['aux', 'SerialNumber']]);
  if (device.length + serials.length > 0) {
    const uniq = device.filter((d, i) => !device.some((o, j) => j !== i && o.includes(d) && o !== d));
    findings.push({
      id: 'image.device',
      severity: serials.length ? 'medium' : 'info',
      title: serials.length ? 'Camera details and serial number' : 'The camera or phone that took it',
      explanation: serials.length
        ? 'The picture names the camera and its serial number. A serial number can link this photo to others you have posted.'
        : 'The picture names the camera or phone model.',
      evidence: [shorten(uniq.join(' · '), 60), serials.length ? `serial ${serials.map((s) => maskToken(s, 2)).join(', ')}` : ''].filter(Boolean).join(' · '),
      fixable: true,
    });
  }

  // 4. Preview picture inside the file.
  const ifd1 = meta.ifd1;
  if (ifd1 && (ifd1.ThumbnailOffset !== undefined || ifd1.ThumbnailLength !== undefined || ifd1.JPEGInterchangeFormat !== undefined)) {
    findings.push({
      id: 'image.thumbnail',
      severity: 'medium',
      title: 'A small preview copy inside the file',
      explanation: 'Some apps do not update this preview when you crop or edit. It can still show what you cut out.',
      fixable: true,
    });
  }

  // 5. Text notes.
  const notes = textNotes(bytes, kind, meta);
  if (notes.length > 0) {
    const ai = notes.some((n) => /^(parameters|prompt|workflow|negative_prompt|Dream|sd-metadata)$/i.test(n.key));
    findings.push({
      id: 'image.text',
      severity: 'medium',
      title: ai ? 'AI image prompt or settings saved in the picture' : 'Text notes saved in the picture',
      explanation: ai
        ? 'The picture holds the prompt and settings used to make it. Anyone can read them.'
        : 'The picture holds text you cannot see when you view it, such as comments or descriptions.',
      evidence: `${shorten([...new Set(notes.map((n) => n.key))].join(', '), 40)} · ${maskText(notes.map((n) => n.value).join(' '))}`,
      fixable: true,
    });
  }

  // 6. Edit history and software.
  const history = meta.xmpMM?.History ?? meta.photoshop?.DocumentAncestors;
  if (history !== undefined) {
    findings.push({
      id: 'image.edit-history',
      severity: 'info',
      title: 'Edit history',
      explanation: 'The picture records how it was edited, and sometimes the names of earlier files.',
      evidence: Array.isArray(history) ? `${history.length} steps` : undefined,
      fixable: true,
    });
  }
  const software = pick(meta, [['ifd0', 'Software'], ['xmp', 'CreatorTool']]);
  if (software.length > 0) {
    findings.push({
      id: 'image.software',
      severity: 'info',
      title: 'The app used to make or edit it',
      explanation: 'The picture names the software that saved it.',
      evidence: shorten(software.join(', '), 60),
      fixable: true,
    });
  }

  // 7. Dates.
  const dates = pick(meta, [['exif', 'DateTimeOriginal'], ['exif', 'CreateDate'], ['ifd0', 'ModifyDate'], ['ifd0', 'DateTime'], ['xmp', 'CreateDate']]);
  if (dates.length > 0) {
    findings.push({
      id: 'image.dates',
      severity: 'info',
      title: 'The date and time it was taken',
      explanation: 'The picture records when it was taken or saved.',
      evidence: shorten(dates[0] ?? '', 40),
      fixable: true,
    });
  }

  if (kind === 'heic') {
    report.notChecked.unshift('Making a clean copy: browsers other than Safari cannot open HEIC pictures');
  }

  // 8. Secrets and ID numbers in the notes.
  findings.push(...scanText(notes.map((n) => ({ text: n.value }))));
  return report;
}

/** EXIF rotation (1-8), so the clean copy keeps the picture the right way up. */
export async function readOrientation(bytes: Uint8Array): Promise<number> {
  try {
    const o: unknown = await exifr.orientation(bytes);
    return typeof o === 'number' ? o : 1;
  } catch {
    return 1;
  }
}
