import JSZip from 'jszip';
import { blankLocalLinks, cleanOfficeMetadata, paths, readText, relationships, removeParts } from '../ooxml';
import { slidesOf } from './analyze';

/**
 * Clean copy of a presentation: removes comments, comment authors, speaker notes,
 * personal metadata and links to local files.
 * Hidden slides and content outside the slide are left alone; the report says how to fix them.
 */
export async function cleanPptx(bytes: Uint8Array): Promise<Uint8Array> {
  const zip = await JSZip.loadAsync(bytes);
  const remove = [
    ...paths(zip, /^ppt\/comments\/[^/]+\.xml$/),
    ...['ppt/commentAuthors.xml', 'ppt/authors.xml'].filter((p) => zip.file(p)),
  ];

  for (const s of await slidesOf(zip)) {
    for (const r of await relationships(zip, s.path)) if (/\/notesSlide$/.test(r.type)) remove.push(r.target);
    // New-style comments are linked from an extension in the slide. Drop it with the comments.
    const xml = await readText(zip, s.path);
    const next = xml.replace(/<p:ext\b[^>]*>\s*<p188:commentRel\b[^>]*\/>\s*<\/p:ext>/g, '').replace(/<p:extLst>\s*<\/p:extLst>/g, '');
    if (next !== xml) zip.file(s.path, next);
  }
  // Notes pages for slides that no longer exist.
  remove.push(...paths(zip, /^ppt\/notesSlides\/[^/]+\.xml$/).filter((p) => !remove.includes(p)));

  await removeParts(zip, remove);
  await cleanOfficeMetadata(zip, null);
  await blankLocalLinks(zip, /^ppt\/(slides|slideLayouts|slideMasters)\/_rels\/.*\.rels$/);
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}
