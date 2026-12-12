import type { Finding, Report } from '../types';
import { maskText, shorten } from '../mask';
import { SCAN_NOT_CHECKED, scanText } from '../text/scan';
import { boxAt, childBoxes, find, fourcc, metaChildren, payload, u32, u64, type Box } from './boxes';
import type { ByteSource } from './source';

/** The biggest metadata box we read into memory (the "moov" box of a long video is a few MB). */
export const MAX_META_BYTES = 256 * 1024 * 1024;

const XMP_UUID = 'be7acfcb97a942e89c71999491e3afac';
/** Seconds between 1904-01-01 (QuickTime clock) and 1970-01-01. */
const MAC_EPOCH = 2_082_844_800;

/** Data tracks that cameras use for GPS paths, by sample format. */
const GPS_TRACKS: Record<string, string> = { gpmd: 'GoPro', camm: 'camera motion', djmd: 'DJI drone', rtmd: 'Sony' };

export const VIDEO_NOT_CHECKED = [
  'What the video shows or what you can hear in it (faces, voices, screens, street signs)',
  'Dates or places burned into the picture itself',
  'Subtitles and extra sound tracks',
  SCAN_NOT_CHECKED,
];

/** A change to the clean copy: zero `len` bytes at `at`. For whole boxes, typeAt is where the box type is; it becomes "free". */
export interface Patch {
  at: number;
  len: number;
  typeAt?: number;
}

/** Patch that turns a whole box into an empty "free" box of the same size. */
export function blankBox(box: Box, shift = 0): Patch {
  return { at: box.start + box.header - shift, len: box.end - box.start - box.header, typeAt: box.start + 4 - shift };
}

export interface DataTrack {
  format: string;
  label: string;
  gps: boolean;
  /** The trak box. */
  box: Box;
  /** File ranges holding the track's samples. Empty if we could not work them out. */
  samples: [number, number][];
}

export interface Tags {
  location: { lat: number; lon: number } | null;
  hasLocation: boolean;
  owners: string[];
  notes: { key: string; value: string }[];
  device: string[];
  software: string[];
  dates: string[];
  xmp: boolean;
  other: string[];
}

export interface VideoScan {
  ok: boolean;
  fragmented: boolean;
  /** Where moov sits in the file, and its bytes. */
  moov: Box | null;
  moovBytes: Uint8Array;
  /** Patches inside moov, relative to moov's start. */
  moovPatches: Patch[];
  /** Whole top-level boxes to blank (XMP blocks, metadata outside moov). */
  topBlank: Box[];
  tooBig: string[];
  tags: Tags;
  dataTracks: DataTrack[];
}

const TAG_KIND: Record<string, keyof Pick<Tags, 'owners' | 'device' | 'software' | 'dates'> | 'notes' | 'location'> = {
  '©xyz': 'location', 'location.ISO6709': 'location', loci: 'location',
  '©mak': 'device', '©mod': 'device', make: 'device', model: 'device', 'camera.identifier': 'device', 'camera.lens_model': 'device',
  '©swr': 'software', '©too': 'software', '©enc': 'software', software: 'software', version: 'software', encoder: 'software',
  '©day': 'dates', creationdate: 'dates', date: 'dates', yrrc: 'dates',
  '©ART': 'owners', '©aut': 'owners', '©cpy': 'owners', '©prf': 'owners', '©dir': 'owners', '©prd': 'owners', '©wrt': 'owners',
  auth: 'owners', cprt: 'owners', perf: 'owners', author: 'owners', artist: 'owners', copyright: 'owners', publisher: 'owners',
  producer: 'owners', director: 'owners', owner: 'owners',
  '©nam': 'notes', '©cmt': 'notes', '©des': 'notes', '©inf': 'notes', '©key': 'notes', titl: 'notes', dscp: 'notes', kywd: 'notes',
  desc: 'notes', ldes: 'notes', title: 'notes', displayname: 'notes', description: 'notes', comment: 'notes', keywords: 'notes',
  information: 'notes',
};
const THREE_GPP = /^(auth|titl|dscp|cprt|perf|gnre|kywd|albm)$/;
const IGNORE = /^(free|skip|hdlr|wide|udta|meta|keys|ilst|data|pad )$/;

// eslint-disable-next-line no-control-regex -- stripping NULs and control characters is the point
const CONTROL = /[\u0000-\u0008\u000b-\u001f\u007f]/g;

function text(b: Uint8Array): string {
  return new TextDecoder('utf-8').decode(b).replace(CONTROL, '').trim();
}

/** Readable label for an unknown box type, for the report. */
function label(type: string): string {
  return /^[\x20-\x7e©]{4}$/.test(type) ? type.trim() : 'data';
}

/** "+37.3318-122.0312+011.000/" (ISO 6709) -> degrees. */
export function parseIso6709(s: string): { lat: number; lon: number } | null {
  const m = /^([+-]\d{1,2}(?:\.\d+)?)([+-]\d{1,3}(?:\.\d+)?)/.exec(s.trim());
  if (!m) return null;
  const lat = Number(m[1]);
  const lon = Number(m[2]);
  return Math.abs(lat) <= 90 && Math.abs(lon) <= 180 ? { lat, lon } : null;
}

/** Value of an iTunes/QuickTime "data" box, if it is text. */
function dataValue(b: Uint8Array, item: Box): string | null {
  const data = find(childBoxes(b, item.start + item.header, item.end), 'data');
  if (!data) return null;
  const kind = u32(b, payload(data)) & 0xffffff;
  const value = b.subarray(payload(data) + 8, data.end);
  if (kind === 1) return text(value);
  if (kind === 2) return new TextDecoder('utf-16be').decode(value).trim();
  return '';
}

/** Value of a QuickTime "©xxx" or 3GPP user-data box. */
function udtaValue(b: Uint8Array, box: Box): string {
  const p = payload(box);
  if (fourcc(b, p + 4) === 'data') return dataValue(b, box) ?? '';
  if (THREE_GPP.test(box.type)) {
    const bom = b[p + 6] === 0xfe && b[p + 7] === 0xff;
    const raw = b.subarray(p + 6, box.end);
    return bom ? new TextDecoder('utf-16be').decode(raw.subarray(2)).replace(CONTROL, '').trim() : text(raw);
  }
  // QuickTime international text: 2-byte length, 2-byte language, then the text.
  const len = ((b[p] ?? 0) << 8) | (b[p + 1] ?? 0);
  if (len > 0 && p + 4 + len <= box.end) return text(b.subarray(p + 4, p + 4 + len));
  return text(b.subarray(p, box.end));
}

/** 3GPP "loci": name, role, then longitude, latitude and altitude as 16.16 fixed-point numbers. */
function lociValue(b: Uint8Array, box: Box): { lat: number; lon: number } | null {
  let p = payload(box) + 6;
  while (p < box.end && b[p] !== 0) p++;
  p += 2; // NUL, role
  if (p + 8 > box.end) return null;
  const fixed = (at: number) => (u32(b, at) | 0) / 65536;
  const lon = fixed(p);
  const lat = fixed(p + 4);
  return Math.abs(lat) <= 90 && Math.abs(lon) <= 180 ? { lat, lon } : null;
}

function emptyTags(): Tags {
  return { location: null, hasLocation: false, owners: [], notes: [], device: [], software: [], dates: [], xmp: false, other: [] };
}

function addTag(tags: Tags, key: string, value: string | null, loc?: { lat: number; lon: number } | null): void {
  const short = key.replace(/^com\.(apple\.quicktime|android|apple\.photos)\./, '');
  const kind = TAG_KIND[key] ?? TAG_KIND[short];
  if (kind === 'location') {
    tags.hasLocation = true;
    tags.location ??= loc ?? (value ? parseIso6709(value) : null);
  } else if (kind === 'notes') {
    if (value) tags.notes.push({ key: label(short), value });
  } else if (kind) {
    if (value) tags[kind].push(value);
  } else if (!IGNORE.test(key)) {
    tags.other.push(short.length > 24 ? shorten(short, 24) : label(short));
  }
}

/** Read a "meta" box: Apple's keyed list (mdta) or iTunes-style tags (mdir). */
function readMeta(b: Uint8Array, meta: Box, tags: Tags): void {
  const kids = metaChildren(b, meta);
  const keysBox = find(kids, 'keys');
  const keys: string[] = [];
  if (keysBox) {
    const count = u32(b, payload(keysBox) + 4);
    let p = payload(keysBox) + 8;
    for (let i = 0; i < count && p + 8 <= keysBox.end; i++) {
      const size = u32(b, p);
      if (size < 8 || p + size > keysBox.end) break;
      keys.push(text(b.subarray(p + 8, p + size)));
      p += size;
    }
  }
  const ilst = find(kids, 'ilst');
  for (const item of ilst ? childBoxes(b, payload(ilst), ilst.end) : []) {
    const index = u32(b, item.start + 4);
    const key = keysBox && index >= 1 && index <= keys.length ? (keys[index - 1] ?? '') : item.type;
    addTag(tags, key, dataValue(b, item));
  }
  for (const k of kids) {
    if (k.type === 'XMP_' || k.type === 'xml ') tags.xmp = true;
  }
}

function readUdta(b: Uint8Array, udta: Box, tags: Tags): void {
  for (const c of childBoxes(b, payload(udta), udta.end)) {
    if (c.type === 'meta') readMeta(b, c, tags);
    else if (c.type === 'XMP_') tags.xmp = true;
    else if (c.type === 'loci') addTag(tags, 'loci', null, lociValue(b, c));
    else addTag(tags, c.type, udtaValue(b, c));
  }
}

function isXmpUuid(b: Uint8Array, box: Box): boolean {
  const id = Array.from(b.subarray(payload(box), payload(box) + 16), (x) => x.toString(16).padStart(2, '0')).join('');
  return id === XMP_UUID;
}

/** The creation and change times in mvhd, tkhd and mdhd (version 0: 32-bit, version 1: 64-bit). */
function timeFields(b: Uint8Array, box: Box, tags: Tags, patches: Patch[]): void {
  const p = payload(box);
  const v1 = b[p] === 1;
  const size = v1 ? 8 : 4;
  for (const at of [p + 4, p + 4 + size]) {
    const secs = v1 ? u64(b, at) : u32(b, at);
    if (secs === 0) continue;
    if (box.type === 'mvhd' && at === p + 4) {
      const d = new Date((secs - MAC_EPOCH) * 1000);
      if (!Number.isNaN(d.getTime()) && d.getUTCFullYear() > 1970) tags.dates.push(d.toISOString().slice(0, 16).replace('T', ' '));
    }
    patches.push({ at, len: size });
  }
}

/** Byte ranges in the file that hold one track's samples, from its sample tables. */
export function sampleRanges(b: Uint8Array, stbl: Box): [number, number][] {
  const kids = childBoxes(b, payload(stbl), stbl.end);
  const stsc = find(kids, 'stsc');
  const stsz = find(kids, 'stsz');
  const stco = find(kids, 'stco') ?? find(kids, 'co64');
  if (!stsc || !stsz || !stco) return [];
  const wide = stco.type === 'co64';
  const chunkCount = u32(b, payload(stco) + 4);
  const offsets: number[] = [];
  for (let i = 0; i < chunkCount; i++) {
    const at = payload(stco) + 8 + i * (wide ? 8 : 4);
    if (at + (wide ? 8 : 4) > stco.end) return [];
    offsets.push(wide ? u64(b, at) : u32(b, at));
  }
  const fixed = u32(b, payload(stsz) + 4);
  const sampleCount = u32(b, payload(stsz) + 8);
  const sizeOf = (n: number) => (fixed !== 0 ? fixed : u32(b, payload(stsz) + 12 + n * 4));
  if (fixed === 0 && payload(stsz) + 12 + sampleCount * 4 > stsz.end) return [];
  const runs: { first: number; perChunk: number }[] = [];
  const entries = u32(b, payload(stsc) + 4);
  for (let i = 0; i < entries; i++) {
    const at = payload(stsc) + 8 + i * 12;
    if (at + 12 > stsc.end) return [];
    runs.push({ first: u32(b, at), perChunk: u32(b, at + 4) });
  }
  const out: [number, number][] = [];
  let sample = 0;
  for (let c = 0; c < offsets.length && sample < sampleCount; c++) {
    let run: { first: number; perChunk: number } | undefined;
    for (const r of runs) if (r.first <= c + 1) run = r;
    if (!run) return [];
    let len = 0;
    for (let s = 0; s < run.perChunk && sample < sampleCount; s++) len += sizeOf(sample++);
    const start = offsets[c] ?? 0;
    if (len > 0) out.push([start, start + len]);
  }
  return out;
}

/** Read the top-level boxes by their headers only. */
async function topLevel(src: ByteSource): Promise<Box[]> {
  const out: Box[] = [];
  let p = 0;
  while (p + 8 <= src.size && out.length < 200_000) {
    const head = await src.read(p, Math.min(p + 16, src.size));
    const box = boxAt(head, 0, src.size, p);
    if (!box) break;
    out.push(box);
    p = box.end;
  }
  return out;
}

export async function scanVideo(src: ByteSource): Promise<VideoScan> {
  const tags = emptyTags();
  const scan: VideoScan = { ok: false, fragmented: false, moov: null, moovBytes: new Uint8Array(0), moovPatches: [], topBlank: [], tooBig: [], tags, dataTracks: [] };
  const top = await topLevel(src);
  scan.fragmented = top.some((x) => x.type === 'moof');

  // Metadata outside moov: XMP blocks and stray udta/meta boxes.
  for (const box of top) {
    if (box.type !== 'uuid' && box.type !== 'udta' && box.type !== 'meta') continue;
    if (box.end - box.start > 64 * 1024 * 1024) {
      scan.tooBig.push(box.type);
      continue;
    }
    const b = await src.read(box.start, box.end);
    const local: Box = { ...box, start: 0, end: b.length };
    if (box.type === 'uuid') {
      if (!isXmpUuid(b, local)) continue;
      tags.xmp = true;
    } else if (box.type === 'udta') readUdta(b, local, tags);
    else readMeta(b, local, tags);
    scan.topBlank.push(box);
  }

  const moov = find(top, 'moov');
  if (!moov || moov.end - moov.start > MAX_META_BYTES) return scan;
  const b = await src.read(moov.start, moov.end);
  scan.moov = moov;
  scan.moovBytes = b;
  scan.ok = true;
  const patches = scan.moovPatches;
  const blank = (box: Box) => patches.push(blankBox(box));
  const readAndBlank = (box: Box) => {
    if (box.type === 'udta') readUdta(b, box, tags);
    else readMeta(b, box, tags);
    blank(box);
  };

  for (const c of childBoxes(b, moov.header, b.length)) {
    if (c.type === 'mvhd') timeFields(b, c, tags, patches);
    else if (c.type === 'mvex') scan.fragmented = true;
    else if (c.type === 'udta' || c.type === 'meta') readAndBlank(c);
    else if (c.type === 'uuid') {
      if (isXmpUuid(b, c)) tags.xmp = true;
      else tags.other.push('uuid');
      blank(c);
    } else if (c.type === 'trak') {
      const kids = childBoxes(b, payload(c), c.end);
      const tkhd = find(kids, 'tkhd');
      if (tkhd) timeFields(b, tkhd, tags, patches);
      for (const k of kids) if (k.type === 'udta' || k.type === 'meta') readAndBlank(k);
      const mdia = find(kids, 'mdia');
      const mdiaKids = mdia ? childBoxes(b, payload(mdia), mdia.end) : [];
      const mdhd = find(mdiaKids, 'mdhd');
      if (mdhd) timeFields(b, mdhd, tags, patches);
      const hdlr = find(mdiaKids, 'hdlr');
      const handler = hdlr ? fourcc(b, payload(hdlr) + 8) : '';
      const minf = find(mdiaKids, 'minf');
      const stbl = minf ? find(childBoxes(b, payload(minf), minf.end), 'stbl') : undefined;
      const stsd = stbl ? find(childBoxes(b, payload(stbl), stbl.end), 'stsd') : undefined;
      const format = stsd ? fourcc(b, payload(stsd) + 12) : '';
      const gps = format in GPS_TRACKS;
      if (gps || handler === 'meta' || handler === 'camm') {
        const samples = stbl ? sampleRanges(b, stbl).filter(([s, e]) => s >= 0 && e <= src.size) : [];
        scan.dataTracks.push({ format, label: GPS_TRACKS[format] ?? label(format), gps, box: { ...c, start: c.start + moov.start, end: c.end + moov.start }, samples });
      }
    }
  }
  return scan;
}

function uniq(list: string[]): string[] {
  return [...new Set(list.map((s) => s.trim()).filter(Boolean))];
}

export async function analyzeVideo(src: ByteSource, fileName: string): Promise<Report> {
  const findings: Finding[] = [];
  const report: Report = { fileName, fileType: 'video', findings, checkedAt: new Date().toISOString(), notChecked: [...VIDEO_NOT_CHECKED] };
  const scan = await scanVideo(src);
  if (!scan.ok) {
    findings.push({
      id: 'video.unreadable',
      severity: 'info',
      title: 'We could not read this video',
      explanation: 'The file may be damaged, or still being recorded or copied. Nothing below was checked.',
      fixable: false,
    });
    report.notChecked = ['Everything inside the file'];
    return report;
  }
  const { tags } = scan;

  if (tags.hasLocation) {
    findings.push({
      id: 'video.gps',
      severity: 'high',
      title: 'The place where the video was filmed',
      explanation: 'The video holds GPS coordinates. Anyone can paste them into a map and see the exact spot, such as your home.',
      // Rounded to about 1 km, so the report itself does not repeat the exact spot.
      evidence: tags.location ? `Near ${tags.location.lat.toFixed(2)}, ${tags.location.lon.toFixed(2)} (exact position hidden here)` : undefined,
      fixable: true,
    });
  }
  for (const gps of [true, false]) {
    const tracks = scan.dataTracks.filter((t) => t.gps === gps);
    if (tracks.length === 0) continue;
    findings.push({
      id: gps ? 'video.gps-track' : 'video.data-track',
      severity: gps ? 'high' : 'medium',
      title: gps ? 'A GPS path saved in the video' : 'A hidden data track',
      explanation: gps
        ? 'The camera saved a track of sensor data next to the picture. It usually records where the camera went, second by second.'
        : 'The video has a track of camera data that players do not show. It may hold sensor, face or location data.',
      evidence: uniq(tracks.map((t) => `${t.label} (${t.format})`)).join(', '),
      fixable: !scan.fragmented && tracks.every((t) => t.samples.length > 0),
    });
  }
  const owners = uniq(tags.owners);
  if (owners.length) {
    findings.push({
      id: 'video.owner',
      severity: 'medium',
      title: 'Names of the owner or author',
      explanation: 'The video says who made it or who owns it.',
      evidence: shorten(owners.join(', '), 60),
      fixable: true,
    });
  }
  if (tags.notes.length) {
    findings.push({
      id: 'video.text',
      severity: 'medium',
      title: 'Text notes saved in the video',
      explanation: 'The video holds text you do not see when you play it, such as a title, comment or description.',
      evidence: `${shorten(uniq(tags.notes.map((n) => n.key)).join(', '), 40)} · ${maskText(tags.notes.map((n) => n.value).join(' '))}`,
      fixable: true,
    });
  }
  if (tags.xmp) {
    findings.push({
      id: 'video.edit-history',
      severity: 'medium',
      title: 'Editing details saved by a video app',
      explanation: 'Apps like Premiere save editing details in the video. They can include file names and folder paths from your computer.',
      fixable: true,
    });
  }
  const device = uniq(tags.device);
  if (device.length) {
    findings.push({
      id: 'video.device',
      severity: 'info',
      title: 'The camera or phone that filmed it',
      explanation: 'The video names the camera or phone model.',
      evidence: shorten(device.join(' · '), 60),
      fixable: true,
    });
  }
  const software = uniq(tags.software);
  if (software.length) {
    findings.push({
      id: 'video.software',
      severity: 'info',
      title: 'The app used to make or edit it',
      explanation: 'The video names the software that saved it.',
      evidence: shorten(software.join(', '), 60),
      fixable: true,
    });
  }
  const dates = uniq(tags.dates);
  if (dates.length) {
    findings.push({
      id: 'video.dates',
      severity: 'info',
      title: 'The date and time it was filmed',
      explanation: 'The video records when it was filmed or saved.',
      evidence: shorten(dates[0] ?? '', 40),
      fixable: true,
    });
  }
  const other = uniq(tags.other);
  if (other.length) {
    findings.push({
      id: 'video.other',
      severity: 'info',
      title: 'Other hidden details from the camera or app',
      explanation: 'The video has more saved details we do not name here. Some cameras store settings, serial numbers or IDs this way.',
      evidence: shorten(other.join(', '), 60),
      fixable: true,
    });
  }
  if (scan.fragmented) report.notChecked.unshift('Details saved inside the parts of a streamed (fragmented) video');
  if (scan.tooBig.length) report.notChecked.unshift('Very large extra data blocks in the file');

  findings.push(...scanText(tags.notes.map((n) => ({ text: n.value }))));
  return report;
}
