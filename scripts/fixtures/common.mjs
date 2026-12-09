// Shared helpers for the fixture builders.
import { mkdir, writeFile } from 'node:fs/promises';

export const OUT = new URL('../../tests/fixtures/', import.meta.url);
await mkdir(OUT, { recursive: true });
export const FIXED_DATE = new Date('2024-01-02T03:04:05Z');
export const ZIP_OPTS = { date: FIXED_DATE, createFolders: false };
export const R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
export const PKG_RELS = 'http://schemas.openxmlformats.org/package/2006/relationships';

export async function save(name, bytes) {
  await writeFile(new URL(name, OUT), bytes);
}

export const xml = (body) => `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n${body}`;

export function rels(list) {
  return xml(
    `<Relationships xmlns="${PKG_RELS}">` +
      list
        .map(([id, type, target, external]) => `<Relationship Id="${id}" Type="${type.startsWith('http') ? type : `${R}/${type}`}" Target="${target}"${external ? ' TargetMode="External"' : ''}/>`)
        .join('') +
      `</Relationships>`,
  );
}

export function coreXml({ creator = '', lastModifiedBy = '', revision = '1', title = '' } = {}) {
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>${title}</dc:title><dc:creator>${creator}</dc:creator><cp:lastModifiedBy>${lastModifiedBy}</cp:lastModifiedBy><cp:revision>${revision}</cp:revision><dcterms:created xsi:type="dcterms:W3CDTF">2024-01-02T03:04:05Z</dcterms:created><dcterms:modified xsi:type="dcterms:W3CDTF">2024-01-02T03:04:05Z</dcterms:modified></cp:coreProperties>`;
}

export function appXml({ company = '', manager = '', template = 'Normal.dotm', totalTime = '0' } = {}) {
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"><Template>${template}</Template><TotalTime>${totalTime}</TotalTime><Application>Microsoft Office Word</Application>${company ? `<Company>${company}</Company>` : ''}${manager ? `<Manager>${manager}</Manager>` : ''}</Properties>`;
}

