import JSZip from 'jszip';
import { storyParts } from './analyze';
import { attr, startTags } from './xml';
import { blankLocalLinks, cleanOfficeMetadata, dropElement, readText, removeParts } from '../ooxml';

export interface DocxCleanOptions {
  /**
   * true: accept every tracked change, then clean ("Accept all and clean").
   * false: leave tracked changes as they are ("Keep and just warn").
   * We never accept changes unless the user picked this.
   */
  acceptTrackedChanges: boolean;
}

const COMMENT_PARTS = ['word/comments.xml', 'word/commentsExtended.xml', 'word/commentsIds.xml', 'word/commentsExtensible.xml', 'word/people.xml'];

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
  await removeParts(zip, COMMENT_PARTS.filter((p) => zip.file(p)));

  // Core, app and custom properties, and the preview picture.
  await cleanOfficeMetadata(zip, 'Normal.dotm');

  // Settings: attached template path and revision-session IDs.
  let settings = await readText(zip, 'word/settings.xml');
  if (settings) {
    settings = dropElement(settings, 'w:attachedTemplate');
    settings = dropElement(settings, 'w:rsids');
    zip.file('word/settings.xml', settings);
  }

  // The attached template relationship in settings.xml.rels.
  const settingsRels = 'word/_rels/settings.xml.rels';
  const sr = await readText(zip, settingsRels);
  if (sr) zip.file(settingsRels, sr.replace(/<Relationship\b[^>]*\/>/g, (tag) => (/attachedTemplate$/.test(attr(tag, 'Type') ?? '') ? '' : tag)));

  // Links to local or network files: drop the link target, keep the text.
  await blankLocalLinks(zip, /^word\/_rels\/.*\.rels$/);

  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}

/** Count tracked-change markers, for tests and the UI. */
export function countTrackedChanges(xml: string): number {
  return ['w:ins', 'w:del', 'w:moveFrom', 'w:moveTo', 'w:rPrChange', 'w:pPrChange'].reduce((n, q) => n + startTags(xml, q).length, 0);
}
