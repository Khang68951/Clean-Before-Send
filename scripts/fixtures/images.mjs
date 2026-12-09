// Picture fixtures (JPEG and PNG): at least 5 that must be flagged and 3 that must not.
// EXIF blocks are written by hand with a tiny TIFF writer, so we control every tag.
import { readFileSync } from 'node:fs';
import { crc32, deflateSync } from 'node:zlib';
import { save } from './common.mjs';

const BASE_JPEG = readFileSync(new URL('../fixture-assets/base.jpg', import.meta.url));

// ---------- TIFF / EXIF writer (little-endian) ----------

const ASCII = 2;
const SHORT = 3;
const LONG = 4;
const RATIONAL = 5;
const TYPE_SIZE = { [ASCII]: 1, [SHORT]: 2, [LONG]: 4, [RATIONAL]: 8 };

const count = (e) => (e.type === ASCII ? Buffer.byteLength(e.value, 'latin1') + 1 : e.value.length);
const byteLen = (e) => count(e) * TYPE_SIZE[e.type];
const extra = (e) => (byteLen(e) > 4 ? byteLen(e) + (byteLen(e) % 2) : 0);
const ifdSize = (entries) => 2 + 12 * entries.length + 4 + entries.reduce((s, e) => s + extra(e), 0);

function writeValue(buf, at, e) {
  if (e.type === ASCII) buf.write(`${e.value}\0`, at, 'latin1');
  else if (e.type === SHORT) e.value.forEach((v, i) => buf.writeUInt16LE(v, at + 2 * i));
  else if (e.type === LONG) e.value.forEach((v, i) => buf.writeUInt32LE(v, at + 4 * i));
  else e.value.forEach(([a, b], i) => { buf.writeUInt32LE(a, at + 8 * i); buf.writeUInt32LE(b, at + 8 * i + 4); });
}

function writeIfd(buf, off, entries, next) {
  const sorted = [...entries].sort((a, b) => a.tag - b.tag);
  buf.writeUInt16LE(sorted.length, off);
  let data = off + 2 + 12 * sorted.length + 4;
  sorted.forEach((e, i) => {
    const p = off + 2 + 12 * i;
    buf.writeUInt16LE(e.tag, p);
    buf.writeUInt16LE(e.type, p + 2);
    buf.writeUInt32LE(count(e), p + 4);
    let at = p + 8;
    if (byteLen(e) > 4) {
      buf.writeUInt32LE(data, p + 8);
      at = data;
      data += extra(e);
    }
    writeValue(buf, at, e);
  });
  buf.writeUInt32LE(next, off + 2 + 12 * sorted.length);
}

const a = (tag, value) => ({ tag, type: ASCII, value });
const s = (tag, ...value) => ({ tag, type: SHORT, value });
const l = (tag, ...value) => ({ tag, type: LONG, value });
const r = (tag, ...value) => ({ tag, type: RATIONAL, value });

/** Build a TIFF block with IFD0, optional EXIF and GPS sub-IFDs, and an optional IFD1 thumbnail. */
export function tiff({ ifd0 = [], exif = [], gps = [], thumb = null }) {
  const ifd0e = [...ifd0];
  if (exif.length) ifd0e.push(l(0x8769, 0));
  if (gps.length) ifd0e.push(l(0x8825, 0));
  const ifd1e = thumb ? [s(0x0103, 6), l(0x0201, 0), l(0x0202, thumb.length)] : [];

  let off = 8;
  const o0 = off; off += ifdSize(ifd0e);
  const oE = exif.length ? off : 0; off += exif.length ? ifdSize(exif) : 0;
  const oG = gps.length ? off : 0; off += gps.length ? ifdSize(gps) : 0;
  const o1 = thumb ? off : 0; off += thumb ? ifdSize(ifd1e) : 0;
  const oT = thumb ? off : 0; off += thumb ? thumb.length : 0;

  for (const e of ifd0e) {
    if (e.tag === 0x8769) e.value = [oE];
    if (e.tag === 0x8825) e.value = [oG];
  }
  for (const e of ifd1e) if (e.tag === 0x0201) e.value = [oT];

  const buf = Buffer.alloc(off);
  buf.write('II', 0, 'latin1');
  buf.writeUInt16LE(42, 2);
  buf.writeUInt32LE(o0, 4);
  writeIfd(buf, o0, ifd0e, o1);
  if (exif.length) writeIfd(buf, oE, exif, 0);
  if (gps.length) writeIfd(buf, oG, gps, 0);
  if (thumb) {
    writeIfd(buf, o1, ifd1e, 0);
    thumb.copy(buf, oT);
  }
  return buf;
}

// ---------- JPEG ----------

function segment(marker, payload) {
  const head = Buffer.alloc(4);
  head.writeUInt16BE(0xff00 | marker, 0);
  head.writeUInt16BE(payload.length + 2, 2);
  return Buffer.concat([head, payload]);
}

/** Insert segments right after the SOI marker of the base JPEG. */
function jpegWith(...segments) {
  return Buffer.concat([BASE_JPEG.subarray(0, 2), ...segments, BASE_JPEG.subarray(2)]);
}

const exifSegment = (t) => segment(0xe1, Buffer.concat([Buffer.from('Exif\0\0', 'latin1'), t]));
const xmpSegment = (x) => segment(0xe1, Buffer.concat([Buffer.from('http://ns.adobe.com/xap/1.0/\0', 'latin1'), Buffer.from(x, 'utf8')]));
const comSegment = (text) => segment(0xfe, Buffer.from(text, 'latin1'));

const GPS = [
  a(0x0001, 'N'), r(0x0002, [40, 1], [44, 1], [5424, 100]),
  a(0x0003, 'W'), r(0x0004, [73, 1], [59, 1], [1092, 100]),
];

const xmpPacket = (inner) =>
  `<?xpacket begin="\uFEFF" id="W5M0MpCehiHzreSzNTczkc9d"?><x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">${inner}</rdf:RDF></x:xmpmeta><?xpacket end="w"?>`;

// ---------- PNG ----------

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}

/** A small 16x8 RGB picture, with extra chunks before the image data. */
function png(...extraChunks) {
  const w = 16;
  const h = 8;
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // RGB
  const raw = Buffer.alloc(h * (1 + w * 3));
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const p = y * (1 + w * 3) + 1 + x * 3;
      raw[p] = x < 8 ? 40 : 200;
      raw[p + 1] = 120;
      raw[p + 2] = y < 4 ? 80 : 160;
    }
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    ...extraChunks,
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

const tEXt = (key, value) => chunk('tEXt', Buffer.from(`${key}\0${value}`, 'latin1'));
const iTXt = (key, value) => chunk('iTXt', Buffer.concat([Buffer.from(`${key}\0\0\0\0\0`, 'latin1'), Buffer.from(value, 'utf8')]));

export async function imageFixtures() {
  // ---- Clean ----
  await save('jpeg-clean.jpg', BASE_JPEG);
  // Only the rotation and resolution: harmless, nothing to report.
  await save('jpeg-orientation.jpg', jpegWith(exifSegment(tiff({ ifd0: [s(0x0112, 6), r(0x011a, [72, 1]), r(0x011b, [72, 1]), s(0x0128, 2)] }))));
  await save('png-clean.png', png());
  // Colour and size chunks only.
  const gama = Buffer.alloc(4);
  gama.writeUInt32BE(45455);
  const phys = Buffer.alloc(9);
  phys.writeUInt32BE(2835, 0);
  phys.writeUInt32BE(2835, 4);
  phys[8] = 1;
  await save('png-colour-info.png', png(chunk('gAMA', gama), chunk('sRGB', Buffer.from([0])), chunk('pHYs', phys)));

  // ---- Bad (JPEG) ----
  await save('jpeg-gps.jpg', jpegWith(exifSegment(tiff({ ifd0: [a(0x010f, 'Apple'), a(0x0110, 'iPhone 15 Pro')], gps: GPS }))));
  await save(
    'jpeg-device.jpg',
    jpegWith(exifSegment(tiff({ ifd0: [a(0x010f, 'Canon'), a(0x0110, 'Canon EOS R5'), a(0x0131, 'Adobe Photoshop 25.0')], exif: [a(0xa431, '0123456789AB'), a(0xa434, 'RF24-105mm F4 L IS USM'), a(0x9003, '2024:01:02 03:04:05')] }))),
  );
  await save('jpeg-owner.jpg', jpegWith(exifSegment(tiff({ ifd0: [a(0x013b, 'Jane Example'), a(0x8298, '(c) Jane Example')], exif: [a(0xa430, 'Jane Example')] }))));
  await save('jpeg-thumbnail.jpg', jpegWith(exifSegment(tiff({ ifd0: [s(0x0112, 1)], thumb: BASE_JPEG }))));
  await save('jpeg-comment.jpg', jpegWith(comSegment('Taken at 12 Oak Street, call Jane 555-201-7788')));
  await save(
    'jpeg-xmp.jpg',
    jpegWith(
      xmpSegment(
        xmpPacket(
          `<rdf:Description rdf:about="" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:xmp="http://ns.adobe.com/xap/1.0/" xmlns:xmpMM="http://ns.adobe.com/xap/1.0/mm/" xmlns:stEvt="http://ns.adobe.com/xap/1.0/sType/ResourceEvent#" xmp:CreatorTool="Adobe Photoshop 25.0">` +
            `<dc:creator><rdf:Seq><rdf:li>Jane Example</rdf:li></rdf:Seq></dc:creator>` +
            `<xmpMM:History><rdf:Seq><rdf:li stEvt:action="saved" stEvt:when="2024-01-02T03:04:05Z"/><rdf:li stEvt:action="cropped"/></rdf:Seq></xmpMM:History></rdf:Description>`,
        ),
      ),
    ),
  );

  // ---- Bad (PNG) ----
  await save('png-text.png', png(tEXt('Author', 'Jane Example'), tEXt('Comment', 'Draft for ACME, internal only')));
  await save('png-ai-prompt.png', png(tEXt('parameters', 'portrait of Jane Example at 12 Oak Street, Steps: 30, Seed: 1234')));
  await save('png-exif-gps.png', png(chunk('eXIf', tiff({ ifd0: [a(0x010f, 'Google'), a(0x0110, 'Pixel 8')], gps: GPS }))));
  await save(
    'png-xmp.png',
    png(iTXt('XML:com.adobe.xmp', xmpPacket(`<rdf:Description rdf:about="" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:creator><rdf:Seq><rdf:li>Jane Example</rdf:li></rdf:Seq></dc:creator></rdf:Description>`))),
  );
  const time = Buffer.from([0x07, 0xe8, 1, 2, 3, 4, 5]);
  await save('png-secret-text.png', png(chunk('tIME', time), tEXt('Description', 'api_key=sk-ant-REDACTEDexample0123456789abcdef')));
}
