import JSZip from 'jszip';
import type { Finding, Report } from '../types';
import { maskText, shorten } from '../mask';
import { attr, elementText, isOn, startTags, textOf } from './xml';

export const DOCX_NOT_CHECKED = [
  'Text hidden through a style (we only check direct formatting)',
  'Text inside pictures',
  'What is inside embedded files (we only list them)',
  'Old versions kept by OneDrive, SharePoint or Google Drive',
  'Location and camera data inside pictures',
];

/** Parts that hold document text ("stories"). */
export function storyParts(zip: JSZip): string[] {
  return Object.keys(zip.files).filter((p) =>
    /^word\/(document|header\d*|footer\d*|footnotes|endnotes|glossary\/document)\.xml$/.test(p),
  );
}

export async function readText(zip: JSZip, path: string): Promise<string> {
  const f = zip.file(path);
  return f ? f.async('string') : '';
}

const CHANGE_TAGS = ['w:ins', 'w:del', 'w:moveFrom', 'w:moveTo'];
const FORMAT_CHANGE_TAGS = ['w:rPrChange', 'w:pPrChange', 'w:sectPrChange', 'w:tblPrChange', 'w:trPrChange', 'w:tcPrChange', 'w:numberingChange'];

const LOCAL_PATH = /(^|["\s])(file:|\\\\[^\\\s]+\\|[a-z]:\\)/i;
const FILE_FIELDS = /^\s*(INCLUDETEXT|INCLUDEPICTURE|LINK|DDE|DDEAUTO|IMPORT)\b/i;

/** Runs (<w:r>) whose own formatting matches a test, with their text. */
function runsWhere(xml: string, test: (rPr: string) => boolean): string[] {
  const out: string[] = [];
  for (const m of xml.matchAll(/<w:r(?=[\s>])[^>]*>([\s\S]*?)<\/w:r>/g)) {
    const inner = (m[1] ?? '').replace(/<w:rPrChange\b[\s\S]*?<\/w:rPrChange>/g, '');
    const rPr = /<w:rPr>([\s\S]*?)<\/w:rPr>/.exec(inner)?.[1] ?? '';
    if (!rPr || !test(rPr)) continue;
    const t = textOf(inner);
    if (/\S/.test(t)) out.push(t);
  }
  return out;
}

function isWhite(rPr: string): boolean {
  const color = startTags(rPr, 'w:color').map((t) => attr(t, 'w:val')?.toUpperCase());
  if (!color.some((c) => c === 'FFFFFF')) return false;
  const hasHighlight = startTags(rPr, 'w:highlight').some((t) => (attr(t, 'w:val') ?? 'none') !== 'none');
  const hasShading = startTags(rPr, 'w:shd').some((t) => {
    const fill = (attr(t, 'w:fill') ?? 'auto').toUpperCase();
    return fill !== 'AUTO' && fill !== 'FFFFFF';
  });
  return !hasHighlight && !hasShading;
}

function isTiny(rPr: string): boolean {
  // w:sz is in half-points. 3 = 1.5 pt.
  return startTags(rPr, 'w:sz').some((t) => {
    const v = Number(attr(t, 'w:val'));
    return Number.isFinite(v) && v > 0 && v <= 3;
  });
}

function plural(n: number, word: string): string {
  return `${n} ${word}${n === 1 ? '' : 's'}`;
}

export async function analyzeDocx(bytes: Uint8Array, fileName: string): Promise<Report> {
  const findings: Finding[] = [];
  const report: Report = {
    fileName,
    fileType: 'docx',
    findings,
    checkedAt: new Date().toISOString(),
    notChecked: [...DOCX_NOT_CHECKED],
  };

  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(bytes);
  } catch {
    findings.push({
      id: 'docx.unreadable',
      severity: 'info',
      title: 'We could not read this Word file',
      explanation: 'The file may be damaged or password-protected. Nothing below was checked.',
      fixable: false,
    });
    report.notChecked = ['Everything inside the file'];
    return report;
  }

  const stories = await Promise.all(storyParts(zip).map(async (p) => ({ path: p, xml: await readText(zip, p) })));
  const allXml = stories.map((s) => s.xml).join('\n');
  if (!zip.file('word/document.xml')) {
    findings.push({
      id: 'docx.unreadable',
      severity: 'info',
      title: 'We could not read this Word file',
      explanation: 'This does not look like a .docx file. Nothing below was checked.',
      fixable: false,
    });
    report.notChecked = ['Everything inside the file'];
    return report;
  }

  // 1. Tracked changes.
  const changeTags = CHANGE_TAGS.flatMap((t) => startTags(allXml, t).map((tag) => ({ t, tag })));
  const formatTags = FORMAT_CHANGE_TAGS.flatMap((t) => startTags(allXml, t));
  if (changeTags.length + formatTags.length > 0) {
    const ins = changeTags.filter((c) => c.t === 'w:ins' || c.t === 'w:moveTo').length;
    const del = changeTags.filter((c) => c.t === 'w:del' || c.t === 'w:moveFrom').length;
    const authors = [...new Set([...changeTags.map((c) => c.tag), ...formatTags].map((tag) => attr(tag, 'w:author')).filter((a): a is string => !!a))];
    const deleted = textOf(allXml, 'w:delText');
    const parts = [
      ins ? plural(ins, 'insertion') : '',
      del ? plural(del, 'deletion') : '',
      formatTags.length ? plural(formatTags.length, 'formatting change') : '',
    ].filter(Boolean);
    findings.push({
      id: 'docx.tracked-changes',
      severity: 'high',
      title: 'Tracked changes are still in the file',
      explanation: 'Deleted words and earlier wording are saved in the file. Anyone can show them with one click in Word.',
      evidence: [
        parts.join(', '),
        authors.length ? `by ${authors.slice(0, 5).map((a) => shorten(a, 40)).join(', ')}` : '',
        deleted ? `Deleted text: ${maskText(deleted)}` : '',
      ]
        .filter(Boolean)
        .join(' · '),
      fixable: true,
    });
  }

  // 2. Comments.
  const commentsXml = await readText(zip, 'word/comments.xml');
  const commentTags = startTags(commentsXml, 'w:comment');
  if (commentTags.length > 0) {
    const authors = [...new Set(commentTags.map((t) => attr(t, 'w:author')).filter((a): a is string => !!a))];
    findings.push({
      id: 'docx.comments',
      severity: 'high',
      title: plural(commentTags.length, 'comment') + ' in the file',
      explanation: 'Comments travel with the file. They often hold internal notes and show who wrote them.',
      evidence: authors.length ? `By: ${authors.slice(0, 5).map((a) => shorten(a, 40)).join(', ')}` : undefined,
      fixable: true,
    });
  }

  // 3. Hidden text (direct formatting).
  const hidden = stories.flatMap((s) => runsWhere(s.xml, (rPr) => isOn(rPr, 'w:vanish') || isOn(rPr, 'w:specVanish')));
  if (hidden.length > 0) {
    findings.push({
      id: 'docx.hidden-text',
      severity: 'high',
      title: 'Hidden text',
      explanation: 'Some text is set to "hidden". It does not show on screen or in print, but anyone can turn it back on.',
      evidence: maskText(hidden.join(' ')),
      fixable: false,
    });
  }

  // 4. White text.
  const white = stories.flatMap((s) => runsWhere(s.xml, isWhite));
  if (white.length > 0 && !/<w:background\b/.test(allXml)) {
    findings.push({
      id: 'docx.white-text',
      severity: 'medium',
      title: 'White text you cannot see',
      explanation: 'This text is white on a white page. You cannot see it, but anyone can select or search it.',
      evidence: maskText(white.join(' ')),
      fixable: false,
    });
  }

  // 5. Tiny text.
  const tiny = stories.flatMap((s) => runsWhere(s.xml, isTiny));
  if (tiny.length > 0) {
    findings.push({
      id: 'docx.tiny-text',
      severity: 'medium',
      title: 'Text too small to see',
      explanation: 'Some text is 1.5 points or smaller. It looks like a line, but it can still be read.',
      evidence: maskText(tiny.join(' ')),
      fixable: false,
    });
  }

  // 6. Fields that pull in other files or show local paths.
  const fieldCodes = [
    ...[...allXml.matchAll(/<w:instrText(?:\s[^>]*)?>([^<]*)<\/w:instrText>/g)].map((m) => m[1] ?? ''),
    ...startTags(allXml, 'w:fldSimple').map((t) => attr(t, 'w:instr') ?? ''),
  ];
  const riskyFields = fieldCodes.filter((c) => FILE_FIELDS.test(c) || LOCAL_PATH.test(c));
  if (riskyFields.length > 0) {
    findings.push({
      id: 'docx.field-paths',
      severity: 'medium',
      title: 'Fields that point to other files',
      explanation: 'Some fields pull content from other files. They can show folder names from your computer or network.',
      evidence: shorten(riskyFields[0]?.trim() ?? '', 60),
      fixable: false,
    });
  }

  // 7. Links to local or network files.
  const relsPaths = Object.keys(zip.files).filter((p) => /^word\/_rels\/.*\.rels$/.test(p));
  const localTargets: string[] = [];
  for (const p of relsPaths) {
    const xml = await readText(zip, p);
    for (const tag of startTags(xml, 'Relationship')) {
      const target = attr(tag, 'Target') ?? '';
      const external = (attr(tag, 'TargetMode') ?? '') === 'External';
      if (external && LOCAL_PATH.test(` ${target}`)) localTargets.push(target);
    }
  }
  if (localTargets.length > 0) {
    findings.push({
      id: 'docx.local-links',
      severity: 'medium',
      title: 'Links to files on your computer or network',
      explanation: 'These links show folder names and paths from your computer or office network.',
      evidence: shorten(localTargets[0] ?? '', 60),
      fixable: true,
    });
  }

  // 8. Embedded files.
  const embedded = Object.keys(zip.files).filter((p) => /^word\/embeddings\/[^/]+$/.test(p));
  if (embedded.length > 0) {
    findings.push({
      id: 'docx.embedded-files',
      severity: 'medium',
      title: plural(embedded.length, 'file') + ' embedded inside',
      explanation: 'Embedded files, like spreadsheets, carry all their data. A chart may show a few numbers but hold the whole sheet.',
      evidence: embedded.slice(0, 5).map((p) => p.split('/').pop() ?? p).join(', '),
      fixable: false,
    });
  }

  // 9. Macros and thumbnail.
  if (Object.keys(zip.files).some((p) => /vbaProject\.bin$/i.test(p))) {
    findings.push({
      id: 'docx.macros',
      severity: 'info',
      title: 'This file contains macros',
      explanation: 'Macros are small programs. Many companies block files that have them.',
      fixable: false,
    });
  }
  if (Object.keys(zip.files).some((p) => /^docProps\/thumbnail\./i.test(p))) {
    findings.push({
      id: 'docx.thumbnail',
      severity: 'info',
      title: 'A preview picture of the first page',
      explanation: 'The preview may be older than the text and show content you have since removed.',
      fixable: true,
    });
  }

  // 10. Metadata.
  findings.push(...(await docxMetadataFindings(zip)));
  return report;
}

export async function docxMetadataFindings(zip: JSZip): Promise<Finding[]> {
  const out: Finding[] = [];
  const core = await readText(zip, 'docProps/core.xml');
  const app = await readText(zip, 'docProps/app.xml');
  const custom = await readText(zip, 'docProps/custom.xml');
  const people = await readText(zip, 'word/people.xml');

  const names = [
    elementText(core, 'dc:creator'),
    elementText(core, 'cp:lastModifiedBy'),
    ...startTags(people, 'w15:person').map((t) => attr(t, 'w15:author') ?? ''),
  ].filter(Boolean);
  if (names.length > 0) {
    out.push({
      id: 'docx.metadata.author',
      severity: 'medium',
      title: 'Author names are saved in the file',
      explanation: 'The file says who wrote it and who changed it last.',
      evidence: [...new Set(names)].slice(0, 5).map((n) => shorten(n, 40)).join(', '),
      fixable: true,
    });
  }

  const org = [elementText(app, 'Company'), elementText(app, 'Manager')].filter(Boolean);
  if (org.length > 0) {
    out.push({
      id: 'docx.metadata.company',
      severity: 'medium',
      title: 'Company or manager name is saved',
      explanation: 'The file names a company or manager. This may not be who you are sending it as.',
      evidence: org.map((n) => shorten(n, 40)).join(', '),
      fixable: true,
    });
  }

  const template = elementText(app, 'Template');
  if (template && /[\\/]/.test(template)) {
    out.push({
      id: 'docx.metadata.template-path',
      severity: 'medium',
      title: 'Template path from your computer',
      explanation: 'The template location can show your user name and folder names.',
      evidence: shorten(template, 60),
      fixable: true,
    });
  }

  const docInfo = [elementText(core, 'dc:title'), elementText(core, 'dc:subject'), elementText(core, 'cp:keywords'), elementText(core, 'dc:description'), elementText(core, 'cp:category')].filter(Boolean);
  if (docInfo.length > 0) {
    out.push({
      id: 'docx.metadata.title',
      severity: 'info',
      title: 'Hidden title, subject or keywords',
      explanation: 'These fields are not shown on the page. They may hold an old title or internal notes.',
      evidence: shorten(docInfo.join(' · '), 60),
      fixable: true,
    });
  }

  const revision = Number(elementText(core, 'cp:revision'));
  const totalTime = Number(elementText(app, 'TotalTime'));
  if ((Number.isFinite(revision) && revision > 1) || (Number.isFinite(totalTime) && totalTime > 0)) {
    out.push({
      id: 'docx.metadata.edit-history',
      severity: 'info',
      title: 'Edit count and editing time',
      explanation: 'The file records how many times it was saved and how long it was open for editing.',
      evidence: [revision > 1 ? `${revision} saves` : '', totalTime > 0 ? `${totalTime} minutes editing` : ''].filter(Boolean).join(', '),
      fixable: true,
    });
  }

  const customNames = startTags(custom, 'property').map((t) => attr(t, 'name') ?? '').filter(Boolean);
  if (customNames.length > 0) {
    out.push({
      id: 'docx.metadata.custom',
      severity: 'medium',
      title: 'Custom hidden fields',
      explanation: 'Companies and apps add their own hidden fields, like client or matter numbers.',
      evidence: shorten(customNames.join(', '), 60),
      fixable: true,
    });
  }
  return out;
}
