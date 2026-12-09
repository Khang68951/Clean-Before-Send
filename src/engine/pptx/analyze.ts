import JSZip from 'jszip';
import type { Finding, Report } from '../types';
import { maskText, shorten } from '../mask';
import {
  localLinkTargets,
  localLinksFinding,
  officeMetadataFindings,
  packageFindings,
  paragraphText,
  paths,
  plural,
  readText,
  relationships,
} from '../ooxml';
import { SCAN_NOT_CHECKED, scanText, type TextChunk } from '../text/scan';
import { attr, startTags } from '../docx/xml';

export const PPTX_NOT_CHECKED = [
  'Things hidden behind other shapes or pictures',
  'Parts of pictures that were cropped (the full picture may still be in the file)',
  'Text inside pictures',
  'What is inside embedded files and charts (we only list them)',
  'Old versions kept by OneDrive, SharePoint or Google Drive',
  SCAN_NOT_CHECKED,
];

export interface SlideInfo {
  number: number;
  path: string;
  hidden: boolean;
}

/** Slides in presentation order. */
export async function slidesOf(zip: JSZip): Promise<SlideInfo[]> {
  const pres = await readText(zip, 'ppt/presentation.xml');
  const rels = await relationships(zip, 'ppt/presentation.xml');
  const out: SlideInfo[] = [];
  for (const tag of startTags(pres, 'p:sldId')) {
    const path = rels.find((r) => r.id === attr(tag, 'r:id'))?.target;
    if (!path) continue;
    const xml = await readText(zip, path);
    const root = startTags(xml, 'p:sld')[0] ?? '';
    const show = attr(root, 'show');
    out.push({ number: out.length + 1, path, hidden: show === '0' || show === 'false' });
  }
  return out;
}

/** Text of the notes body (not the slide number or the slide picture). */
export function notesText(xml: string): string {
  const bodies = [...xml.matchAll(/<p:sp>([\s\S]*?)<\/p:sp>/g)].map((m) => m[1] ?? '').filter((sp) => /<p:ph\b[^>]*type="body"/.test(sp));
  return bodies.map((b) => paragraphText(b, 'a:p', 'a:t')).join('\n').trim();
}

/** Remove group shapes (innermost first), since their children use the group's own coordinates. */
function withoutGroups(xml: string): string {
  let s = xml;
  for (let i = 0; i < 20 && /<p:grpSp>/.test(s); i++) s = s.replace(/<p:grpSp>(?:(?!<p:grpSp>)[\s\S])*?<\/p:grpSp>/g, '');
  return s;
}

/** Shapes placed completely outside the slide. They do not show in the slide show, but are in the file. */
export function offSlideText(xml: string, width: number, height: number): string[] {
  const out: string[] = [];
  for (const m of withoutGroups(xml).matchAll(/<p:(sp|pic|graphicFrame|cxnSp)>([\s\S]*?)<\/p:\1>/g)) {
    const body = m[2] ?? '';
    const off = startTags(body, 'a:off')[0];
    const ext = startTags(body, 'a:ext')[0];
    if (!off || !ext) continue;
    const x = Number(attr(off, 'x'));
    const y = Number(attr(off, 'y'));
    const cx = Number(attr(ext, 'cx'));
    const cy = Number(attr(ext, 'cy'));
    if (![x, y, cx, cy].every(Number.isFinite)) continue;
    if (x >= width || y >= height || x + cx <= 0 || y + cy <= 0) out.push(paragraphText(body, 'a:p', 'a:t') || (m[1] === 'pic' ? '[picture]' : '[shape]'));
  }
  return out;
}

export async function analyzePptx(bytes: Uint8Array, fileName: string): Promise<Report> {
  const findings: Finding[] = [];
  const report: Report = { fileName, fileType: 'pptx', findings, checkedAt: new Date().toISOString(), notChecked: [...PPTX_NOT_CHECKED] };
  const unreadable = (why: string): Report => {
    findings.push({ id: 'pptx.unreadable', severity: 'info', title: 'We could not read this PowerPoint file', explanation: `${why} Nothing below was checked.`, fixable: false });
    report.notChecked = ['Everything inside the file'];
    return report;
  };

  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(bytes);
  } catch {
    return unreadable('The file may be damaged or password-protected.');
  }
  const pres = await readText(zip, 'ppt/presentation.xml');
  if (!pres) return unreadable('This does not look like a .pptx file.');
  const size = startTags(pres, 'p:sldSz')[0] ?? '';
  const width = Number(attr(size, 'cx')) || 12192000;
  const height = Number(attr(size, 'cy')) || 6858000;

  const slides = await slidesOf(zip);
  const chunks: TextChunk[] = [];
  const withNotes: { slide: number; text: string }[] = [];
  const offSlide: { slide: number; text: string }[] = [];
  for (const s of slides) {
    const xml = await readText(zip, s.path);
    chunks.push({ text: paragraphText(xml, 'a:p', 'a:t'), location: { slide: s.number } });
    for (const t of offSlideText(xml, width, height)) offSlide.push({ slide: s.number, text: t });
    const notesPath = (await relationships(zip, s.path)).find((r) => /\/notesSlide$/.test(r.type))?.target;
    if (notesPath) {
      const text = notesText(await readText(zip, notesPath));
      if (text) {
        withNotes.push({ slide: s.number, text });
        chunks.push({ text, location: { slide: s.number } });
      }
    }
  }

  // 1. Hidden slides.
  const hidden = slides.filter((s) => s.hidden);
  if (hidden.length > 0) {
    findings.push({
      id: 'pptx.hidden-slides',
      severity: 'high',
      title: plural(hidden.length, 'hidden slide'),
      explanation: 'Hidden slides do not show in the slide show, but they are in the file. Anyone who opens it can see them.',
      evidence: `Slide ${hidden.map((s) => s.number).slice(0, 10).join(', ')}`,
      location: { slide: hidden[0]?.number },
      fixable: false,
    });
  }

  // 2. Speaker notes.
  if (withNotes.length > 0) {
    findings.push({
      id: 'pptx.speaker-notes',
      severity: 'medium',
      title: `Speaker notes on ${plural(withNotes.length, 'slide')}`,
      explanation: 'Speaker notes are sent with the file. They often hold talking points that were not meant for the audience.',
      evidence: `Slide ${withNotes.map((n) => n.slide).slice(0, 10).join(', ')} · ${maskText(withNotes[0]?.text ?? '')}`,
      location: { slide: withNotes[0]?.slide },
      fixable: true,
    });
  }

  // 3. Comments (old and new style).
  const commentParts = paths(zip, /^ppt\/comments\/[^/]+\.xml$/);
  let comments = 0;
  for (const p of commentParts) {
    const xml = await readText(zip, p);
    comments += startTags(xml, 'p:cm').length + startTags(xml, 'p188:cm').length;
    chunks.push({ text: paragraphText(xml, 'p:cm', 'p:text') + '\n' + paragraphText(xml, 'a:p', 'a:t') });
  }
  const authorsXml = (await readText(zip, 'ppt/commentAuthors.xml')) + (await readText(zip, 'ppt/authors.xml'));
  const authors = [...new Set([...startTags(authorsXml, 'p:cmAuthor'), ...startTags(authorsXml, 'p188:author')].map((t) => attr(t, 'name') ?? '').filter(Boolean))];
  if (comments > 0) {
    findings.push({
      id: 'pptx.comments',
      severity: 'high',
      title: plural(comments, 'comment') + ' in the file',
      explanation: 'Comments travel with the file. They often hold internal notes and show who wrote them.',
      evidence: authors.length ? `By: ${authors.slice(0, 5).map((a) => shorten(a, 40)).join(', ')}` : undefined,
      fixable: true,
    });
  }

  // 4. Things placed outside the slide.
  if (offSlide.length > 0) {
    findings.push({
      id: 'pptx.off-slide',
      severity: 'medium',
      title: 'Content placed outside the slide',
      explanation: 'Some text or pictures sit outside the slide edges. They do not show in the slide show, but anyone can see them in edit view.',
      evidence: `Slide ${[...new Set(offSlide.map((o) => o.slide))].slice(0, 10).join(', ')} · ${maskText(offSlide.map((o) => o.text).join(' '))}`,
      location: { slide: offSlide[0]?.slide },
      fixable: false,
    });
  }

  // 5. Links to local files, embedded files, macros, preview picture.
  findings.push(...localLinksFinding('pptx', await localLinkTargets(zip, /^ppt\/(slides|notesSlides|slideLayouts|slideMasters)\/_rels\/.*\.rels$/)));
  findings.push(...packageFindings(zip, 'pptx', 'ppt'));

  // 6. Metadata, including comment authors.
  findings.push(...(await officeMetadataFindings(zip, 'pptx')));

  // 7. Secrets and ID numbers on slides, in notes and in comments.
  findings.push(...scanText(chunks));
  return report;
}
