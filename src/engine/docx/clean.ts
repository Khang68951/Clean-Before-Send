import JSZip from 'jszip';
import { readText, storyParts } from './analyze';
import { attr, startTags } from './xml';

export interface DocxCleanOptions {
  /**
   * true: accept every tracked change, then clean ("Accept all and clean").
   * false: leave tracked changes as they are ("Keep and just warn").
   * We never accept changes unless the user picked this.
   */
  acceptTrackedChanges: boolean;
}

const COMMENT_PARTS = ['word/comments.xml', 'word/commentsExtended.xml', 'word/commentsIds.xml', 'word/commentsExtensible.xml', 'word/people.xml'];

/** Remove parts and every relationship and content-type entry that points to them. */
async function removeParts(zip: JSZip, paths: string[]): Promise<void> {
  const targets = new Set(paths.map((p) => p.toLowerCase()));
  for (const p of paths) zip.remove(p);

  for (const relsPath of Object.keys(zip.files).filter((p) => p.endsWith('.rels'))) {
    // "word/_rels/document.xml.rels" -> base dir "word/"; "_rels/.rels" -> "".
    const baseDir = relsPath.replace(/_rels\/[^/]*$/, '');
    const xml = await readText(zip, relsPath);
    const next = xml.replace(/<Relationship\b[^>]*\/>/g, (tag) => {
      const target = attr(tag, 'Target') ?? '';
      if ((attr(tag, 'TargetMode') ?? '') === 'External') return tag;
      const resolved = resolvePath(baseDir, target).toLowerCase();
      return targets.has(resolved) ? '' : tag;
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

function resolvePath(baseDir: string, target: string): string {
  if (target.startsWith('/')) return target.slice(1);
  const parts = (baseDir + target).split('/');
  const out: string[] = [];
  for (const p of parts) {
    if (p === '..') out.pop();
    else if (p !== '.' && p !== '') out.push(p);
  }
  return out.join('/');
}

/** Accept all tracked changes in one story part. */
export function acceptChanges(xml: string): string {
  let s = xml;
  // Self-closing markers first, so the paired patterns below never start on them.
  s = s.replace(/<w:(ins|del|cellIns|cellDel|cellMerge)\b[^>]*\/>/g, '');
  s = s.replace(/<w:(moveFromRangeStart|moveFromRangeEnd|moveToRangeStart|moveToRangeEnd)\b[^>]*\/>/g, '');
  // Formatting changes: drop the record of the old formatting.
  s = s.replace(/<w:(rPrChange|pPrChange|sectPrChange|tblPrChange|tblGridChange|trPrChange|tcPrChange|tblPrExChange|numberingChange)\b[^>]*\/>/g, '');
  s = s.replace(/<w:(rPrChange|pPrChange|sectPrChange|tblPrChange|tblGridChange|trPrChange|tcPrChange|tblPrExChange|numberingChange)\b[^>]*>[\s\S]*?<\/w:\1>/g, '');
  // Deletions and moved-away text disappear.
  s = s.replace(/<w:del\b[^>]*>[\s\S]*?<\/w:del>/g, '');
  s = s.replace(/<w:moveFrom\b[^>]*>[\s\S]*?<\/w:moveFrom>/g, '');
  // Insertions and moved-here text stay, without the wrapper.
  s = s.replace(/<w:(ins|moveTo)\b[^>]*>/g, '').replace(/<\/w:(ins|moveTo)>/g, '');
  return s;
}

function removeCommentAnchors(xml: string): string {
  return xml.replace(/<w:(commentRangeStart|commentRangeEnd|commentReference)\b[^>]*\/>/g, '');
}

function blankElement(xml: string, qname: string): string {
  const q = qname.replace(':', '\\:');
  return xml
    .replace(new RegExp(`<${q}(\\s[^>]*)?>[\\s\\S]*?</${q}>`, 'g'), `<${qname}$1></${qname}>`)
    .replace(new RegExp(`<${q}(\\s[^>]*)?/>`, 'g'), `<${qname}$1></${qname}>`);
}

function dropElement(xml: string, qname: string): string {
  const q = qname.replace(':', '\\:');
  return xml.replace(new RegExp(`<${q}(\\s[^>]*)?>[\\s\\S]*?</${q}>`, 'g'), '').replace(new RegExp(`<${q}(\\s[^>]*)?/>`, 'g'), '');
}

function setElement(xml: string, qname: string, value: string): string {
  const q = qname.replace(':', '\\:');
  return xml.replace(new RegExp(`<${q}(\\s[^>]*)?>[\\s\\S]*?</${q}>`, 'g'), `<${qname}$1>${value}</${qname}>`);
}

export async function cleanDocx(bytes: Uint8Array, options: DocxCleanOptions): Promise<Uint8Array> {
  const zip = await JSZip.loadAsync(bytes);

  // Stories: comment anchors and (optionally) tracked changes.
  for (const path of storyParts(zip)) {
    let xml = await readText(zip, path);
    xml = removeCommentAnchors(xml);
    if (options.acceptTrackedChanges) xml = acceptChanges(xml);
    zip.file(path, xml);
  }

  // Comment parts. people.xml lists reviewers; Word rebuilds it if needed.
  const toRemove = COMMENT_PARTS.filter((p) => zip.file(p));

  // Custom properties and thumbnail.
  for (const p of Object.keys(zip.files)) {
    if (p === 'docProps/custom.xml' || /^docProps\/thumbnail\./i.test(p)) toRemove.push(p);
  }
  await removeParts(zip, toRemove);

  // Core properties.
  let core = await readText(zip, 'docProps/core.xml');
  if (core) {
    for (const q of ['dc:creator', 'cp:lastModifiedBy', 'dc:title', 'dc:subject', 'dc:description', 'cp:keywords', 'cp:category', 'cp:contentStatus']) {
      core = blankElement(core, q);
    }
    core = dropElement(core, 'cp:lastPrinted');
    core = setElement(core, 'cp:revision', '1');
    zip.file('docProps/core.xml', core);
  }

  // App properties.
  let app = await readText(zip, 'docProps/app.xml');
  if (app) {
    app = dropElement(app, 'Company');
    app = dropElement(app, 'Manager');
    app = dropElement(app, 'HyperlinkBase');
    app = setElement(app, 'Template', 'Normal.dotm');
    app = setElement(app, 'TotalTime', '0');
    zip.file('docProps/app.xml', app);
  }

  // Settings: attached template path and revision-session IDs.
  let settings = await readText(zip, 'word/settings.xml');
  if (settings) {
    settings = dropElement(settings, 'w:attachedTemplate');
    settings = dropElement(settings, 'w:rsids');
    zip.file('word/settings.xml', settings);
  }

  // Links to local or network files: drop the link target, keep the text.
  for (const relsPath of Object.keys(zip.files).filter((p) => /^word\/_rels\/.*\.rels$/.test(p))) {
    const xml = await readText(zip, relsPath);
    const next = xml.replace(/<Relationship\b[^>]*\/>/g, (tag) => {
      const target = attr(tag, 'Target') ?? '';
      const isExternal = (attr(tag, 'TargetMode') ?? '') === 'External';
      if (isExternal && /^(file:|\\\\|[a-z]:\\)/i.test(target)) {
        return tag.replace(/\sTarget\s*=\s*("[^"]*"|'[^']*')/, ' Target="about:blank"');
      }
      // Attached template relationship in settings.xml.rels.
      if (/attachedTemplate$/.test(attr(tag, 'Type') ?? '')) return '';
      return tag;
    });
    if (next !== xml) zip.file(relsPath, next);
  }

  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}

/** Count tracked-change markers, for tests and the UI. */
export function countTrackedChanges(xml: string): number {
  return ['w:ins', 'w:del', 'w:moveFrom', 'w:moveTo', 'w:rPrChange', 'w:pPrChange'].reduce((n, q) => n + startTags(xml, q).length, 0);
}
