import JSZip from 'jszip';
import type { Finding, Report } from '../types';
import { shorten } from '../mask';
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
import { attr, decodeEntities, startTags } from '../docx/xml';

export const XLSX_NOT_CHECKED = [
  'Data hidden by white font, number formats like ;;; or tiny columns',
  'Old values kept by formulas or charts that point to other cells',
  'What is inside embedded files (we only list them)',
  'Numbers stored as numbers (we scan text cells for ID numbers)',
  'Old versions kept by OneDrive, SharePoint or Google Drive',
  SCAN_NOT_CHECKED,
];

export interface SheetInfo {
  name: string;
  path: string;
  state: 'visible' | 'hidden' | 'veryHidden';
}

/** Sheets in workbook order, with the part each one lives in. */
export async function sheetsOf(zip: JSZip): Promise<SheetInfo[]> {
  const workbook = await readText(zip, 'xl/workbook.xml');
  const rels = await relationships(zip, 'xl/workbook.xml');
  return startTags(workbook, 'sheet').map((tag) => {
    const rid = attr(tag, 'r:id') ?? '';
    const state = attr(tag, 'state');
    return {
      name: attr(tag, 'name') ?? '?',
      path: rels.find((r) => r.id === rid)?.target ?? '',
      state: state === 'hidden' || state === 'veryHidden' ? state : 'visible',
    };
  });
}

/** "AB12" -> column 28 (1-based). */
export function columnIndex(ref: string): number {
  let n = 0;
  for (const ch of ref.toUpperCase()) {
    const c = ch.charCodeAt(0);
    if (c < 65 || c > 90) break;
    n = n * 26 + (c - 64);
  }
  return n;
}

interface Cell {
  row: number;
  col: number;
}

/** Cells that hold a value (not just formatting). */
function cellsWithData(sheetXml: string): Cell[] {
  const out: Cell[] = [];
  for (const m of sheetXml.matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
    const body = m[2] ?? '';
    if (!/<(v|is|f)\b/.test(body)) continue;
    const ref = attr(`<c${m[1] ?? ''}>`, 'r') ?? '';
    const row = Number(/\d+/.exec(ref)?.[0]);
    if (Number.isFinite(row)) out.push({ row, col: columnIndex(ref) });
  }
  return out;
}

export interface HiddenRowsCols {
  rows: number[];
  cols: number[];
}

/** Hidden rows and columns that actually contain data. */
export function hiddenWithData(sheetXml: string): HiddenRowsCols {
  const rows = new Set<number>();
  for (const m of sheetXml.matchAll(/<row\b([^>]*)>([\s\S]*?)<\/row>/g)) {
    const tag = `<row${m[1] ?? ''}>`;
    const hidden = attr(tag, 'hidden');
    if (hidden !== '1' && hidden !== 'true') continue;
    if (/<c\b[^>]*>[\s\S]*?<(v|is|f)\b/.test(m[2] ?? '')) rows.add(Number(attr(tag, 'r')));
  }

  const ranges = startTags(sheetXml, 'col')
    .filter((t) => ['1', 'true'].includes(attr(t, 'hidden') ?? ''))
    .map((t) => [Number(attr(t, 'min')), Number(attr(t, 'max'))] as const)
    .filter(([a, b]) => Number.isFinite(a) && Number.isFinite(b));
  const cols = new Set<number>();
  if (ranges.length > 0) {
    for (const c of cellsWithData(sheetXml)) {
      if (ranges.some(([a, b]) => c.col >= a && c.col <= b)) cols.add(c.col);
    }
  }
  return { rows: [...rows].filter(Number.isFinite).sort((a, b) => a - b), cols: [...cols].sort((a, b) => a - b) };
}

export function columnName(n: number): string {
  let s = '';
  for (let x = n; x > 0; x = Math.floor((x - 1) / 26)) s = String.fromCharCode(65 + ((x - 1) % 26)) + s;
  return s;
}

function listNumbers(ns: number[], fmt: (n: number) => string, max = 6): string {
  const shown = ns.slice(0, max).map(fmt).join(', ');
  return ns.length > max ? `${shown} and ${ns.length - max} more` : shown;
}

export async function analyzeXlsx(bytes: Uint8Array, fileName: string): Promise<Report> {
  const findings: Finding[] = [];
  const report: Report = { fileName, fileType: 'xlsx', findings, checkedAt: new Date().toISOString(), notChecked: [...XLSX_NOT_CHECKED] };
  const unreadable = (why: string): Report => {
    findings.push({ id: 'xlsx.unreadable', severity: 'info', title: 'We could not read this Excel file', explanation: `${why} Nothing below was checked.`, fixable: false });
    report.notChecked = ['Everything inside the file'];
    return report;
  };

  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(bytes);
  } catch {
    return unreadable('The file may be damaged or password-protected.');
  }
  const workbook = await readText(zip, 'xl/workbook.xml');
  if (!workbook) return unreadable('This does not look like an .xlsx file.');

  const sheets = await sheetsOf(zip);
  const sheetXml = new Map<string, string>();
  for (const s of sheets) if (s.path) sheetXml.set(s.path, await readText(zip, s.path));

  // 1. Hidden and very hidden sheets.
  const hidden = sheets.filter((s) => s.state === 'hidden');
  if (hidden.length > 0) {
    findings.push({
      id: 'xlsx.hidden-sheets',
      severity: 'high',
      title: plural(hidden.length, 'hidden sheet'),
      explanation: 'Hidden sheets are sent with the file. Anyone can right-click a tab and choose Unhide.',
      evidence: shorten(hidden.map((s) => s.name).join(', '), 80),
      location: { sheet: hidden[0]?.name },
      fixable: false,
    });
  }
  const veryHidden = sheets.filter((s) => s.state === 'veryHidden');
  if (veryHidden.length > 0) {
    findings.push({
      id: 'xlsx.very-hidden-sheets',
      severity: 'high',
      title: plural(veryHidden.length, '"very hidden" sheet'),
      explanation: 'These sheets do not even show in the Unhide list, so you may not know they exist. They are still in the file, and anyone can open them.',
      evidence: shorten(veryHidden.map((s) => s.name).join(', '), 80),
      location: { sheet: veryHidden[0]?.name },
      fixable: false,
    });
  }

  // 2. Hidden rows and columns that hold data.
  for (const s of sheets) {
    const h = hiddenWithData(sheetXml.get(s.path) ?? '');
    if (h.rows.length + h.cols.length === 0) continue;
    findings.push({
      id: 'xlsx.hidden-rows-cols',
      severity: 'medium',
      title: 'Hidden rows or columns with data',
      explanation: 'Hidden rows and columns are still in the file. Anyone can unhide them, or see them in formulas and filters.',
      evidence: [h.rows.length ? `Rows ${listNumbers(h.rows, String)}` : '', h.cols.length ? `Columns ${listNumbers(h.cols, columnName)}` : ''].filter(Boolean).join(' · '),
      location: { sheet: s.name },
      fixable: false,
    });
  }

  // 3. Comments and notes.
  const textChunks: TextChunk[] = [];
  let noteCount = 0;
  let threadCount = 0;
  const authors = new Set<string>();
  let firstCommentSheet: string | undefined;
  for (const s of sheets) {
    for (const r of await relationships(zip, s.path)) {
      if (/\/comments$/.test(r.type)) {
        const xml = await readText(zip, r.target);
        const n = startTags(xml, 'comment').length;
        noteCount += n;
        if (n) firstCommentSheet ??= s.name;
        for (const m of xml.matchAll(/<author>([^<]*)<\/author>/g)) authors.add(decodeEntities(m[1] ?? ''));
        textChunks.push({ text: paragraphText(xml, 'comment', 't'), location: { sheet: s.name } });
      } else if (/\/threadedComment$/.test(r.type)) {
        const xml = await readText(zip, r.target);
        const n = startTags(xml, 'threadedComment').length;
        threadCount += n;
        if (n) firstCommentSheet ??= s.name;
        textChunks.push({ text: paragraphText(xml, 'threadedComment', 'text'), location: { sheet: s.name } });
      }
    }
  }
  for (const p of paths(zip, /^xl\/persons\/[^/]+\.xml$/)) {
    for (const t of startTags(await readText(zip, p), 'person')) {
      const n = attr(t, 'displayName');
      if (n) authors.add(n);
    }
  }
  // Threaded comments also write a plain note for older Excel versions, so count them once.
  const comments = Math.max(threadCount, noteCount);
  if (comments > 0) {
    findings.push({
      id: 'xlsx.comments',
      severity: 'high',
      title: `${plural(comments, 'comment')} or notes in the file`,
      explanation: 'Comments and notes travel with the file. They often hold internal notes and show who wrote them.',
      evidence: authors.size ? `By: ${[...authors].slice(0, 5).map((a) => shorten(a.replace(/^tc=\{[^}]*\}$/, 'unknown'), 40)).join(', ')}` : undefined,
      location: { sheet: firstCommentSheet },
      fixable: true,
    });
  }

  // 4. Links to other workbooks.
  const externalPaths: string[] = [];
  let externalWithValues = 0;
  for (const r of (await relationships(zip, 'xl/workbook.xml')).filter((x) => /\/externalLink$/.test(x.type))) {
    const xml = await readText(zip, r.target);
    if (/<cell\b[^>]*>\s*<v>/.test(xml)) externalWithValues++;
    for (const er of await relationships(zip, r.target)) if (er.external) externalPaths.push(er.target);
  }
  if (externalPaths.length > 0) {
    findings.push({
      id: 'xlsx.external-links',
      severity: 'medium',
      title: plural(externalPaths.length, 'link') + ' to other workbooks',
      explanation:
        'Formulas point to other files. The file shows their folder paths' +
        (externalWithValues ? ', and keeps a copy of the values it last read from them.' : '.'),
      evidence: shorten(externalPaths[0] ?? '', 70),
      fixable: false,
    });
  }

  // 5. Folder the file was last saved in.
  const absPath = startTags(workbook, 'x15ac:absPath').map((t) => attr(t, 'url') ?? '').find(Boolean);
  if (absPath) {
    findings.push({
      id: 'xlsx.folder-path',
      severity: 'medium',
      title: 'The folder path where the file was saved',
      explanation: 'Excel saves the folder path of the file. It can show your user name and folder names.',
      evidence: shorten(absPath, 70),
      fixable: true,
    });
  }

  // 6. Named ranges.
  const names = [...workbook.matchAll(/<definedName\b([^>]*)>([^<]*)<\/definedName>/g)].map((m) => ({
    tag: `<definedName${m[1] ?? ''}>`,
    ref: decodeEntities(m[2] ?? ''),
  }));
  const userNames = names.filter((n) => !(attr(n.tag, 'name') ?? '').startsWith('_xlnm.'));
  const hiddenNames = userNames.filter((n) => ['1', 'true'].includes(attr(n.tag, 'hidden') ?? ''));
  if (hiddenNames.length > 0) {
    findings.push({
      id: 'xlsx.hidden-names',
      severity: 'medium',
      title: plural(hiddenNames.length, 'hidden named range'),
      explanation: 'Hidden names do not show in Excel\'s Name Manager. Add-ins and old versions often leave them behind, with paths or values inside.',
      evidence: shorten(hiddenNames.map((n) => attr(n.tag, 'name') ?? '').join(', '), 70),
      fixable: false,
    });
  }
  const visibleNames = userNames.filter((n) => !hiddenNames.includes(n));
  if (visibleNames.length > 0) {
    findings.push({
      id: 'xlsx.named-ranges',
      severity: 'info',
      title: plural(visibleNames.length, 'named range'),
      explanation: 'Named ranges can point to hidden sheets or other files. Check them in Formulas > Name Manager.',
      evidence: shorten(visibleNames.map((n) => attr(n.tag, 'name') ?? '').join(', '), 70),
      fixable: false,
    });
  }

  // 7. Pivot table caches and data connections.
  const pivotRecords = paths(zip, /^xl\/pivotCache\/pivotCacheRecords\d*\.xml$/);
  if (pivotRecords.length > 0) {
    findings.push({
      id: 'xlsx.pivot-cache',
      severity: 'medium',
      title: 'Pivot tables keep a full copy of their source data',
      explanation: 'A pivot table may show a summary, but the file stores every source row. Anyone can double-click a total to see them.',
      fixable: false,
    });
  }
  const connections = await readText(zip, 'xl/connections.xml');
  const connTags = startTags(connections, 'connection');
  if (connTags.length > 0) {
    const detail = connTags.map((t) => attr(t, 'name') ?? '').filter(Boolean);
    const leaky = /(?:Server|Data Source|User ID|UID)=/i.test(decodeEntities(connections));
    findings.push({
      id: 'xlsx.data-connections',
      severity: 'medium',
      title: plural(connTags.length, 'data connection'),
      explanation: leaky
        ? 'The file stores connections to databases or files, including server names or user names.'
        : 'The file stores connections to databases or files. They can show server and folder names.',
      evidence: detail.length ? shorten(detail.join(', '), 60) : undefined,
      fixable: false,
    });
  }

  // 8. Links to local files, embedded files, macros, preview picture.
  findings.push(...localLinksFinding('xlsx', await localLinkTargets(zip, /^xl\/(worksheets|drawings)\/_rels\/.*\.rels$/)));
  findings.push(...packageFindings(zip, 'xlsx', 'xl'));

  // 9. Metadata. fileSharing can hold the name of whoever set "read-only recommended".
  const sharingUser = startTags(workbook, 'fileSharing').map((t) => attr(t, 'userName') ?? '');
  findings.push(...(await officeMetadataFindings(zip, 'xlsx', sharingUser)));

  // 10. Secrets and ID numbers in text cells and comments.
  const shared = await readText(zip, 'xl/sharedStrings.xml');
  textChunks.unshift({ text: paragraphText(shared, 'si', 't') });
  for (const s of sheets) {
    const inline = paragraphText(sheetXml.get(s.path) ?? '', 'is', 't');
    if (inline) textChunks.push({ text: inline, location: { sheet: s.name } });
  }
  findings.push(...scanText(textChunks));

  return report;
}
