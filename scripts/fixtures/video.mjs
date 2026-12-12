// Video fixtures: real tiny VP9 videos (frames from fixture-assets/vp9-frames.json) in MP4/MOV boxes,
// with the kinds of metadata phones, cameras and editors write.
import { readFile } from 'node:fs/promises';
import { save } from './common.mjs';

const assets = JSON.parse(await readFile(new URL('../fixture-assets/vp9-frames.json', import.meta.url), 'utf8'));
const frames = assets.frames.map((f) => ({ key: f.key, data: Uint8Array.from(atob(f.data), (c) => c.charCodeAt(0)) }));
const utf8 = (s) => new TextEncoder().encode(s);
/** Box types are bytes; "©" is 0xA9. */
const typeBytes = (t) => (typeof t === 'string' ? Uint8Array.from(t, (c) => c.charCodeAt(0)) : t);

function concat(parts) {
  const list = parts.map((p) => (p instanceof Uint8Array ? p : Uint8Array.from(p)));
  const out = new Uint8Array(list.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of list) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}
const u8 = (n) => [n & 0xff];
const u16 = (n) => [(n >> 8) & 0xff, n & 0xff];
const u32 = (n) => [(n >>> 24) & 0xff, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff];
const zeros = (n) => new Uint8Array(n);

function box(type, ...parts) {
  const body = concat(parts);
  return concat([u32(body.length + 8), typeBytes(type), body]);
}
const full = (type, version, flags, ...parts) => box(type, [version, (flags >> 16) & 0xff, (flags >> 8) & 0xff, flags & 0xff], ...parts);

const MATRIX = concat([u32(0x00010000), u32(0), u32(0), u32(0), u32(0x00010000), u32(0), u32(0), u32(0), u32(0x40000000)]);
/** Seconds since 1904, the QuickTime clock. */
const qtTime = (iso) => Math.floor(Date.parse(iso) / 1000) + 2_082_844_800;
const DATE = qtTime('2024-01-02T03:04:05Z');

const mvhd = (time, nextTrack) =>
  full('mvhd', 0, 0, u32(time), u32(time), u32(1000), u32(1000), u32(0x00010000), u16(0x0100), zeros(10), MATRIX, zeros(24), u32(nextTrack));
const tkhd = (id, time, w, h) =>
  full('tkhd', 0, 3, u32(time), u32(time), u32(id), u32(0), u32(1000), zeros(8), u16(0), u16(0), u16(0), u16(0), MATRIX, u32(w << 16), u32(h << 16));
const mdhd = (time) => full('mdhd', 0, 0, u32(time), u32(time), u32(1000), u32(1000), u16(0x55c4), u16(0));
const hdlr = (handler, name) => full('hdlr', 0, 0, u32(0), utf8(handler), zeros(12), utf8(name), [0]);
const dinf = () => box('dinf', full('dref', 0, 0, u32(1), full('url ', 0, 1)));

function stbl(entry, sizes, chunkOffset, delta, sync) {
  return box(
    'stbl',
    full('stsd', 0, 0, u32(1), entry),
    full('stts', 0, 0, u32(1), u32(sizes.length), u32(delta)),
    ...(sync ? [full('stss', 0, 0, u32(1), u32(1))] : []),
    full('stsc', 0, 0, u32(1), u32(1), u32(sizes.length), u32(1)),
    full('stsz', 0, 0, u32(0), u32(sizes.length), ...sizes.map(u32)),
    full('stco', 0, 0, u32(1), u32(chunkOffset)),
  );
}

function videoTrak(time, offset) {
  const vpcC = full('vpcC', 1, 0, u8(0), u8(10), u8(0x82), u8(1), u8(1), u8(1), u16(0));
  const entry = box('vp09', zeros(6), u16(1), u16(0), u16(0), zeros(12), u16(assets.width), u16(assets.height), u32(0x00480000), u32(0x00480000), u32(0), u16(1), zeros(32), u16(0x18), u16(0xffff), vpcC);
  return box(
    'trak',
    tkhd(1, time, assets.width, assets.height),
    box('mdia', mdhd(time), hdlr('vide', 'VideoHandler'), box('minf', full('vmhd', 0, 1, zeros(8)), dinf(), stbl(entry, frames.map((f) => f.data.length), offset, 100, true))),
  );
}

/** A GoPro-style GPS track: handler "meta", sample format "gpmd". */
const GPS_SAMPLES = [utf8('DEVC GPS5 48.8584 2.2945 fake-sample-1'), utf8('DEVC GPS5 48.8585 2.2946 fake-sample-2')];
function gpsTrak(time, offset) {
  const entry = box('gpmd', zeros(6), u16(1), u32(0));
  return box('trak', tkhd(2, time, 0, 0), box('mdia', mdhd(time), hdlr('meta', 'GoPro MET'), box('minf', full('nmhd', 0, 0), dinf(), stbl(entry, GPS_SAMPLES.map((s) => s.length), offset, 500, false))));
}

/** QuickTime "©xxx" text: 2-byte length, 2-byte language, text. */
const qtText = (type, value) => box(type, u16(utf8(value).length), u16(0x15c7), utf8(value));
/** iTunes-style tag with a UTF-8 "data" box. */
const tag = (type, value) => box(type, box('data', u32(1), u32(0), utf8(value)));

/** Apple's keyed metadata: moov/meta with hdlr "mdta", keys and ilst. */
function appleMeta(pairs) {
  const keys = full('keys', 0, 0, u32(pairs.length), ...pairs.map(([k]) => box('mdta', utf8(k))));
  const items = pairs.map(([, v], i) => box(new Uint8Array(u32(i + 1)), box('data', u32(1), u32(0), utf8(v))));
  return box('meta', hdlr('mdta', ''), keys, box('ilst', ...items));
}

const XMP = utf8('<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description xmlns:xmpMM="http://ns.adobe.com/xap/1.0/mm/" xmpMM:WindowsAtomFilePath="C:\\Users\\jane\\Videos\\project.prproj"/></rdf:RDF></x:xmpmeta>');

/** ftyp + moov + mdat. moov comes first, so chunk offsets are known after one dry run. */
function movie({ brand = 'isom', compat = ['isom', 'iso2', 'mp41'], time = 0, moovExtra = [], gps = false, top = [] }) {
  const ftyp = box('ftyp', utf8(brand), u32(0x200), ...compat.map(utf8));
  const videoData = concat(frames.map((f) => f.data));
  const gpsData = concat(GPS_SAMPLES);
  const build = (videoAt, gpsAt) =>
    box('moov', mvhd(time, gps ? 3 : 2), videoTrak(time, videoAt), ...(gps ? [gpsTrak(time, gpsAt)] : []), ...moovExtra);
  const dry = build(0, 0);
  const mdatStart = ftyp.length + dry.length + top.reduce((n, b) => n + b.length, 0);
  const moov = build(mdatStart + 8, mdatStart + 8 + videoData.length);
  const mdat = box('mdat', videoData, ...(gps ? [gpsData] : []));
  return concat([ftyp, moov, ...top, mdat]);
}

export async function videoFixtures() {
  // Clean: no metadata, no times.
  await save('video-clean.mp4', movie({}));
  // Android-style: location in udta/©xyz, tags in udta/meta/ilst, a recording date.
  await save(
    'video-gps.mp4',
    movie({
      time: DATE,
      moovExtra: [
        box(
          'udta',
          qtText('©xyz', '+48.8584+002.2945/'),
          full('meta', 0, 0, hdlr('mdir', ''), box('ilst', tag('©too', 'Lavf60.3.100'), tag('©nam', 'Trip to the tower'), tag('©ART', 'Jane Example'))),
        ),
      ],
    }),
  );
  // iPhone-style MOV: Apple keyed metadata and an XMP block from an editor.
  await save(
    'video-iphone.mov',
    movie({
      brand: 'qt  ',
      compat: ['qt  '],
      time: DATE,
      moovExtra: [
        appleMeta([
          ['com.apple.quicktime.location.ISO6709', '+37.3318-122.0312+011.000/'],
          ['com.apple.quicktime.make', 'Apple'],
          ['com.apple.quicktime.model', 'iPhone 15'],
          ['com.apple.quicktime.software', '17.2'],
          ['com.apple.quicktime.creationdate', '2024-01-02T10:04:05+0700'],
        ]),
        box('udta', box('XMP_', XMP)),
      ],
    }),
  );
  // GoPro-style: a GPS data track and camera boxes in udta.
  await save('video-gopro.mp4', movie({ gps: true, moovExtra: [box('udta', box('FIRM', utf8('HD9.01.01.60.00')), box('CAME', zeros(16)))] }));
}
