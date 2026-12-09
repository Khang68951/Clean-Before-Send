/**
 * Shared helpers for Office Open XML files (.docx, .xlsx, .pptx).
 * They are all zip files with XML parts, relationship (.rels) files and docProps.
 */
import JSZip from 'jszip';
import type { Finding } from './types';
import { shorten } from './mask';
import { attr, decodeEntities, elementText, startTags } from './docx/xml';

export type OfficeKind = 'docx' | 'xlsx' | 'pptx';

export const MIME: Record<OfficeKind, string> = {
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
};

export async function readText(zip: JSZip, path: string): Promise<string> {
  const f = zip.file(path);
  return f ? f.async('string') : '';
}

export function paths(zip: JSZip, re: RegExp): string[] {
  return Object.keys(zip.files)
    .filter((p) => re.test(p))
    .sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
}

export function plural(n: number, word: string): string {
  return `${n} ${word}${n === 1 ? '' : 's'}`;
}

/** Resolve a relationship target against the folder of the part that owns the .rels file. */
export function resolvePath(baseDir: string, target: string): string {
  if (target.startsWith('/')) return target.slice(1);
  const out: string[] = [];
  for (const p of (baseDir + target).split('/')) {
    if (p === '..') out.pop();
    else if (p !== '.' && p !== '') out.push(p);
  }
  return out.join('/');
}

/** "xl/worksheets/sheet1.xml" -> "xl/worksheets/_rels/sheet1.xml.rels" */
export function relsPathFor(part: string): string {
  const i = part.lastIndexOf('/');
  return `${part.slice(0, i + 1)}_rels/${part.slice(i + 1)}.rels`;
}

export interface Relationship {
  id: string;
  type: string;
  /** Resolved part path for internal targets, raw target for external ones. */
  target: string;
  external: boolean;
}

export async function relationships(zip: JSZip, part: string): Promise<Relationship[]> {
  const relsPath = relsPathFor(part);
  const baseDir = relsPath.replace(/_rels\/[^/]*$/, '');
  const xml = await readText(zip, relsPath);
  return startTags(xml, 'Relationship').map((tag) => {
    const external = (attr(tag, 'TargetMode') ?? '') === 'External';
    const raw = attr(tag, 'Target') ?? '';
    return {
      id: attr(tag, 'Id') ?? '',
      type: attr(tag, 'Type') ?? '',
      target: external ? raw : resolvePath(baseDir, raw),
      external,
    };
  });
}

/** Remove parts and every relationship and content-type entry that points to them. */
export async function removeParts(zip: JSZip, remove: string[]): Promise<void> {
  if (remove.length === 0) return;
  const targets = new Set(remove.map((p) => p.toLowerCase()));
  for (const p of remove) {
    zip.remove(p);
    zip.remove(relsPathFor(p));
  }

  for (const relsPath of Object.keys(zip.files).filter((p) => p.endsWith('.rels'))) {
    const baseDir = relsPath.replace(/_rels\/[^/]*$/, '');
    const xml = await readText(zip, relsPath);
    const next = xml.replace(/<Relationship\b[^>]*\/>/g, (tag) => {
      if ((attr(tag, 'TargetMode') ?? '') === 'External') return tag;
      return targets.has(resolvePath(baseDir, attr(tag, 'Target') ?? '').toLowerCase()) ? '' : tag;
    });
    if (next !== xml) zip.file(relsPath, next);
  }

  const ct = await readText(zip, '[Content_Types].xml');
  if (ct) {
    const next = ct.replace(/<Override\b[^>]*\/>/g, (tag) => {
      const part = (attr(tag, 'PartName') ?? '').replace(/^\//, '').toLowerCase();
      return targets.has(part) ? '' : tag;
    });
    if (next !== ct) zip.file('[Content_Types].xml', next);
  }
}

export function blankElement(xml: string, qname: string): string {
  const q = qname.replace(':', '\\:');
  return xml
    .replace(new RegExp(`<${q}(\\s[^>]*)?>[\\s\\S]*?</${q}>`, 'g'), `<${qname}$1></${qname}>`)
    .replace(new RegExp(`<${q}(\\s[^>]*)?/>`, 'g'), `<${qname}$1></${qname}>`);
}

export function dropElement(xml: string, qname: string): string {
  const q = qname.replace(':', '\\:');
  return xml.replace(new RegExp(`<${q}(\\s[^>]*)?>[\\s\\S]*?</${q}>`, 'g'), '').replace(new RegExp(`<${q}(\\s[^>]*)?/>`, 'g'), '');
}

export function setElement(xml: string, qname: string, value: string): string {
  const q = qname.replace(':', '\\:');
  return xml.replace(new RegExp(`<${q}(\\s[^>]*)?>[\\s\\S]*?</${q}>`, 'g'), `<${qname}$1>${value}</${qname}>`);
}

export const LOCAL_PATH = /(^|["\s])(file:|\\\\[^\\\s]+\\|[a-z]:\\)/i;
export const LOCAL_TARGET = /^(file:|\\\\|[a-z]:\\)/i;

/** External relationship targets that point to local or network files. */
export async function localLinkTargets(zip: JSZip, relsPattern: RegExp, ignoreType?: RegExp): Promise<string[]> {
  const out: string[] = [];
  for (const p of paths(zip, relsPattern)) {
    const xml = await readText(zip, p);
    for (const tag of startTags(xml, 'Relationship')) {
      if ((attr(tag, 'TargetMode') ?? '') !== 'External') continue;
      if (ignoreType?.test(attr(tag, 'Type') ?? '')) continue;
      const target = attr(tag, 'Target') ?? '';
      if (LOCAL_PATH.test(` ${target}`)) out.push(target);
    }
  }
  return out;
}

/** Point external links to local or network files at about:blank, keeping the link text. */
export async function blankLocalLinks(zip: JSZip, relsPattern: RegExp, ignoreType?: RegExp): Promise<void> {
  for (const relsPath of paths(zip, relsPattern)) {
    const xml = await readText(zip, relsPath);
    const next = xml.replace(/<Relationship\b[^>]*\/>/g, (tag) => {
      if ((attr(tag, 'TargetMode') ?? '') !== 'External') return tag;
      if (ignoreType?.test(attr(tag, 'Type') ?? '')) return tag;
      if (!LOCAL_TARGET.test(attr(tag, 'Target') ?? '')) return tag;
      return tag.replace(/\sTarget\s*=\s*("[^"]*"|'[^']*')/, ' Target="about:blank"');
    });
    if (next !== xml) zip.file(relsPath, next);
  }
}

/**
 * Findings from docProps (core, app, custom) shared by Word, Excel and PowerPoint.
 * `extraNames` are reviewer names found elsewhere in the file (e.g. word/people.xml).
 */
export async function officeMetadataFindings(zip: JSZip, kind: OfficeKind, extraNames: string[] = []): Promise<Finding[]> {
  const out: Finding[] = [];
  const core = await readText(zip, 'docProps/core.xml');
  const app = await readText(zip, 'docProps/app.xml');
  const custom = await readText(zip, 'docProps/custom.xml');

  const names = [elementText(core, 'dc:creator'), elementText(core, 'cp:lastModifiedBy'), ...extraNames].filter(Boolean);
  if (names.length > 0) {
    out.push({
      id: `${kind}.metadata.author`,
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
      id: `${kind}.metadata.company`,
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
      id: `${kind}.metadata.template-path`,
      severity: 'medium',
      title: 'Template path from your computer',
      explanation: 'The template location can show your user name and folder names.',
      evidence: shorten(template, 60),
      fixable: true,
    });
  }

  const docInfo = ['dc:title', 'dc:subject', 'cp:keywords', 'dc:description', 'cp:category'].map((q) => elementText(core, q)).filter(Boolean);
  if (docInfo.length > 0) {
    out.push({
      id: `${kind}.metadata.title`,
      severity: 'info',
      title: 'Hidden title, subject or keywords',
      explanation: 'These fields are not shown in the file. They may hold an old title or internal notes.',
      evidence: shorten(docInfo.join(' · '), 60),
      fixable: true,
    });
  }

  const revision = Number(elementText(core, 'cp:revision'));
  const totalTime = Number(elementText(app, 'TotalTime'));
  if ((Number.isFinite(revision) && revision > 1) || (Number.isFinite(totalTime) && totalTime > 0)) {
    out.push({
      id: `${kind}.metadata.edit-history`,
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
      id: `${kind}.metadata.custom`,
      severity: 'medium',
      title: 'Custom hidden fields',
      explanation: 'Companies and apps add their own hidden fields, like client or matter numbers.',
      evidence: shorten(customNames.join(', '), 60),
      fixable: true,
    });
  }
  return out;
}

/** Clear personal docProps fields, remove custom properties and the preview picture. */
export async function cleanOfficeMetadata(zip: JSZip, defaultTemplate: string | null): Promise<void> {
  const toRemove = Object.keys(zip.files).filter((p) => p === 'docProps/custom.xml' || /^docProps\/thumbnail\./i.test(p));
  await removeParts(zip, toRemove);

  let core = await readText(zip, 'docProps/core.xml');
  if (core) {
    for (const q of ['dc:creator', 'cp:lastModifiedBy', 'dc:title', 'dc:subject', 'dc:description', 'cp:keywords', 'cp:category', 'cp:contentStatus']) {
      core = blankElement(core, q);
    }
    core = dropElement(core, 'cp:lastPrinted');
    core = setElement(core, 'cp:revision', '1');
    zip.file('docProps/core.xml', core);
  }

  let app = await readText(zip, 'docProps/app.xml');
  if (app) {
    app = dropElement(app, 'Company');
    app = dropElement(app, 'Manager');
    app = dropElement(app, 'HyperlinkBase');
    if (defaultTemplate) app = setElement(app, 'Template', defaultTemplate);
    else app = dropElement(app, 'Template');
    app = setElement(app, 'TotalTime', '0');
    zip.file('docProps/app.xml', app);
  }
}

export function hasThumbnail(zip: JSZip): boolean {
  return Object.keys(zip.files).some((p) => /^docProps\/thumbnail\./i.test(p));
}

export function hasMacros(zip: JSZip): boolean {
  return Object.keys(zip.files).some((p) => /vbaProject\.bin$/i.test(p));
}

/** Embedded files, macros and the preview picture: the same in Word, Excel and PowerPoint. */
export function packageFindings(zip: JSZip, kind: OfficeKind, embedDir: string): Finding[] {
  const out: Finding[] = [];
  const embedded = paths(zip, new RegExp(`^${embedDir}/embeddings/[^/]+$`));
  if (embedded.length > 0) {
    out.push({
      id: `${kind}.embedded-files`,
      severity: 'medium',
      title: plural(embedded.length, 'file') + ' embedded inside',
      explanation: 'Embedded files, like spreadsheets, carry all their data. A chart may show a few numbers but hold the whole sheet.',
      evidence: embedded.slice(0, 5).map((p) => p.split('/').pop() ?? p).join(', '),
      fixable: false,
    });
  }
  if (hasMacros(zip)) {
    out.push({
      id: `${kind}.macros`,
      severity: 'info',
      title: 'This file contains macros',
      explanation: 'Macros are small programs. Many companies block files that have them.',
      fixable: false,
    });
  }
  if (hasThumbnail(zip)) {
    out.push({
      id: `${kind}.thumbnail`,
      severity: 'info',
      title: 'A preview picture of the first page',
      explanation: 'The preview may be older than the content and show things you have since removed.',
      fixable: true,
    });
  }
  return out;
}

export function localLinksFinding(kind: OfficeKind, targets: string[]): Finding[] {
  if (targets.length === 0) return [];
  return [
    {
      id: `${kind}.local-links`,
      severity: 'medium',
      title: 'Links to files on your computer or network',
      explanation: 'These links show folder names and paths from your computer or office network.',
      evidence: shorten(targets[0] ?? '', 60),
      fixable: true,
    },
  ];
}

/** Paragraph-separated text of a part, so patterns do not run across paragraphs. */
export function paragraphText(xml: string, paragraph: string, text: string): string {
  return xml
    .split(`</${paragraph}>`)
    .map((p) => {
      const q = text.replace(':', '\\:');
      const out: string[] = [];
      for (const m of p.matchAll(new RegExp(`<${q}(?:\\s[^>]*)?>([^<]*)</${q}>`, 'g'))) out.push(decodeEntities(m[1] ?? ''));
      return out.join('');
    })
    .filter((s) => s.trim())
    .join('\n');
}
