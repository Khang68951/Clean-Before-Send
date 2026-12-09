import JSZip from 'jszip';
import { blankLocalLinks, cleanOfficeMetadata, paths, readText, relationships, removeParts } from '../ooxml';
import { attr } from '../docx/xml';
import { sheetsOf } from './analyze';

/**
 * Clean copy of a workbook: removes comments and notes, personal metadata,
 * the saved folder path and links to local files.
 * Hidden sheets, rows, columns, external links and pivot caches are left alone,
 * because removing them can break formulas. The report tells the user how to fix them.
 */
export async function cleanXlsx(bytes: Uint8Array): Promise<Uint8Array> {
  const zip = await JSZip.loadAsync(bytes);
  const remove: string[] = [];

  for (const sheet of await sheetsOf(zip)) {
    if (!sheet.path) continue;
    const rels = await relationships(zip, sheet.path);
    const comments = rels.filter((r) => /\/(comments|threadedComment)$/.test(r.type));
    if (comments.length === 0) continue;
    remove.push(...comments.map((r) => r.target));

    // The VML drawing that draws note boxes. Keep it if it also holds buttons or other controls.
    let xml = await readText(zip, sheet.path);
    for (const r of rels.filter((x) => /\/vmlDrawing$/.test(x.type))) {
      const vml = await readText(zip, r.target);
      const shapes = [...vml.matchAll(/<x:ClientData\b[^>]*ObjectType\s*=\s*"([^"]*)"/g)].map((m) => m[1]);
      if (shapes.every((t) => t === 'Note')) {
        remove.push(r.target);
        xml = xml.replace(/<legacyDrawing\b[^>]*\/>/g, (tag) => (attr(tag, 'r:id') === r.id ? '' : tag));
      }
    }
    zip.file(sheet.path, xml);
  }
  remove.push(...paths(zip, /^xl\/persons\/[^/]+\.xml$/));
  await removeParts(zip, remove);

  // The folder the workbook was saved in, and the "read-only recommended" user name.
  let workbook = await readText(zip, 'xl/workbook.xml');
  workbook = workbook
    .replace(/<mc:AlternateContent\b[^>]*>(?:(?!<\/mc:AlternateContent>)[\s\S])*?x15ac:absPath[\s\S]*?<\/mc:AlternateContent>/g, '')
    .replace(/<x15ac:absPath\b[^>]*\/>/g, '')
    .replace(/(<fileSharing\b[^>]*?)\s+userName\s*=\s*("[^"]*"|'[^']*')/g, '$1');
  zip.file('xl/workbook.xml', workbook);

  await cleanOfficeMetadata(zip, null);
  await blankLocalLinks(zip, /^xl\/(worksheets|drawings)\/_rels\/.*\.rels$/);
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}
