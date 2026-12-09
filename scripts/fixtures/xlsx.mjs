// Excel fixtures: at least 5 files that must be flagged and 3 that must not.
import JSZip from 'jszip';
import { ZIP_OPTS, appXml, coreXml, rels, save, xml } from './common.mjs';

const MAIN = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const CT = 'application/vnd.openxmlformats-officedocument.spreadsheetml';

const cell = (ref, text) => `<c r="${ref}" t="inlineStr"><is><t>${text}</t></is></c>`;
const num = (ref, n) => `<c r="${ref}"><v>${n}</v></c>`;
const row = (r, cells, attrs = '') => `<row r="${r}"${attrs}>${cells}</row>`;

/**
 * sheets: [{ name, state?, data, cols?, after?, rels?: [[id,type,target,external]], parts?: {path: content} }]
 */
async function buildXlsx({ sheets, core = {}, app = {}, workbookExtra = '', workbookRels = [], definedNames = '', parts = {}, types = '' }) {
  const zip = new JSZip();
  const sheetTypes = sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="${CT}.worksheet+xml"/>`).join('');
  zip.file(
    '[Content_Types].xml',
    xml(
      `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="vml" ContentType="application/vnd.openxmlformats-officedocument.vmlDrawing"/>` +
        `<Override PartName="/xl/workbook.xml" ContentType="${CT}.sheet.main+xml"/>${sheetTypes}` +
        `<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/><Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/>${types}</Types>`,
    ),
    ZIP_OPTS,
  );
  zip.file('_rels/.rels', rels([['rId1', 'officeDocument', 'xl/workbook.xml'], ['rId2', 'http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties', 'docProps/core.xml'], ['rId3', 'extended-properties', 'docProps/app.xml']]), ZIP_OPTS);
  zip.file(
    'xl/workbook.xml',
    xml(
      `<workbook xmlns="${MAIN}" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006">${workbookExtra}<sheets>` +
        sheets.map((s, i) => `<sheet name="${s.name}" sheetId="${i + 1}"${s.state ? ` state="${s.state}"` : ''} r:id="rId${i + 1}"/>`).join('') +
        `</sheets>${definedNames ? `<definedNames>${definedNames}</definedNames>` : ''}</workbook>`,
    ),
    ZIP_OPTS,
  );
  zip.file('xl/_rels/workbook.xml.rels', rels([...sheets.map((_, i) => [`rId${i + 1}`, 'worksheet', `worksheets/sheet${i + 1}.xml`]), ...workbookRels]), ZIP_OPTS);
  sheets.forEach((s, i) => {
    zip.file(
      `xl/worksheets/sheet${i + 1}.xml`,
      xml(`<worksheet xmlns="${MAIN}" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">${s.cols ? `<cols>${s.cols}</cols>` : ''}<sheetData>${s.data}</sheetData>${s.after ?? ''}</worksheet>`),
      ZIP_OPTS,
    );
    if (s.rels) zip.file(`xl/worksheets/_rels/sheet${i + 1}.xml.rels`, rels(s.rels), ZIP_OPTS);
  });
  zip.file('docProps/core.xml', coreXml(core), ZIP_OPTS);
  zip.file('docProps/app.xml', appXml({ template: '', ...app }).replace('<Template></Template>', '').replace('Microsoft Office Word', 'Microsoft Excel'), ZIP_OPTS);
  for (const [p, c] of Object.entries(parts)) zip.file(p, c, ZIP_OPTS);
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}

const basic = row(1, cell('A1', 'Item') + cell('B1', 'Amount')) + row(2, cell('A2', 'Paper') + num('B2', 12));

export async function xlsxFixtures() {
  // ---- Clean ----
  await save('xlsx-clean.xlsx', await buildXlsx({ sheets: [{ name: 'Budget', data: basic }] }));

  // Hidden columns with no data, a print area and a filter: normal workbook features, nothing to report.
  await save(
    'xlsx-clean-features.xlsx',
    await buildXlsx({
      sheets: [{ name: 'Budget', data: basic, cols: '<col min="5" max="16384" width="9" hidden="1"/>' }],
      definedNames: `<definedName name="_xlnm.Print_Area" localSheetId="0">Budget!$A$1:$B$2</definedName><definedName name="_xlnm._FilterDatabase" localSheetId="0" hidden="1">Budget!$A$1:$B$2</definedName>`,
    }),
  );

  // A link to a web page is fine.
  await save(
    'xlsx-clean-web-link.xlsx',
    await buildXlsx({
      sheets: [
        {
          name: 'Links',
          data: row(1, cell('A1', 'Our site')),
          after: '<hyperlinks><hyperlink ref="A1" r:id="rId1"/></hyperlinks>',
          rels: [['rId1', 'hyperlink', 'https://example.com/', true]],
        },
      ],
    }),
  );

  // ---- Bad ----
  await save(
    'xlsx-hidden-sheet.xlsx',
    await buildXlsx({ sheets: [{ name: 'Summary', data: basic }, { name: 'Salaries', state: 'hidden', data: row(1, cell('A1', 'Jane') + num('B1', 98000)) }] }),
  );
  await save(
    'xlsx-very-hidden.xlsx',
    await buildXlsx({ sheets: [{ name: 'Summary', data: basic }, { name: 'Margins', state: 'veryHidden', data: row(1, cell('A1', 'Cost') + num('B1', 41)) }] }),
  );
  await save(
    'xlsx-hidden-rows-cols.xlsx',
    await buildXlsx({
      sheets: [
        {
          name: 'Staff',
          cols: '<col min="3" max="3" width="9" hidden="1"/>',
          data:
            row(1, cell('A1', 'Name') + cell('B1', 'Team') + cell('C1', 'Salary')) +
            row(2, cell('A2', 'Jane') + cell('B2', 'Ops') + num('C2', 98000)) +
            row(3, cell('A3', 'Bob') + cell('B3', 'Legal') + num('C3', 87000), ' hidden="1"'),
        },
      ],
    }),
  );

  const vml = `<xml xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:x="urn:schemas-microsoft-com:office:excel"><v:shape id="_x0000_s1025" type="#_x0000_t202"><x:ClientData ObjectType="Note"><x:Row>1</x:Row><x:Column>1</x:Column></x:ClientData></v:shape></xml>`;
  await save(
    'xlsx-comments.xlsx',
    await buildXlsx({
      sheets: [
        {
          name: 'Budget',
          data: basic,
          after: '<legacyDrawing r:id="rId2"/>',
          rels: [
            ['rId1', 'comments', '../comments1.xml'],
            ['rId2', 'vmlDrawing', '../drawings/vmlDrawing1.vml'],
            ['rId3', 'http://schemas.microsoft.com/office/2017/10/relationships/threadedComment', '../threadedComments/threadedComment1.xml'],
          ],
        },
      ],
      workbookRels: [['rIdP', 'http://schemas.microsoft.com/office/2017/10/relationships/person', 'persons/person.xml']],
      parts: {
        'xl/comments1.xml': xml(`<comments xmlns="${MAIN}"><authors><author>Jane Example</author></authors><commentList><comment ref="B2" authorId="0"><text><r><t>Inflated by 20% for the client.</t></r></text></comment></commentList></comments>`),
        'xl/drawings/vmlDrawing1.vml': vml,
        'xl/threadedComments/threadedComment1.xml': xml(`<ThreadedComments xmlns="http://schemas.microsoft.com/office/spreadsheetml/2018/threadedcomments"><threadedComment ref="B2" id="{1}" personId="{P1}"><text>Inflated by 20% for the client.</text></threadedComment></ThreadedComments>`),
        'xl/persons/person.xml': xml(`<personList xmlns="http://schemas.microsoft.com/office/spreadsheetml/2018/threadedcomments"><person displayName="Jane Example" id="{P1}" userId="jane@example.com" providerId="AD"/></personList>`),
      },
      types:
        `<Override PartName="/xl/comments1.xml" ContentType="${CT}.comments+xml"/>` +
        `<Override PartName="/xl/threadedComments/threadedComment1.xml" ContentType="application/vnd.ms-excel.threadedcomments+xml"/>` +
        `<Override PartName="/xl/persons/person.xml" ContentType="application/vnd.ms-excel.person+xml"/>`,
    }),
  );

  await save(
    'xlsx-external-link.xlsx',
    await buildXlsx({
      sheets: [{ name: 'Budget', data: row(1, `<c r="A1"><f>[1]Rates!A1</f><v>0.07</v></c>`) }],
      workbookRels: [['rIdX', 'externalLink', 'externalLinks/externalLink1.xml']],
      parts: {
        'xl/externalLinks/externalLink1.xml': xml(`<externalLink xmlns="${MAIN}" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><externalBook r:id="rId1"><sheetNames><sheetName val="Rates"/></sheetNames><sheetDataSet><sheetData sheetId="0"><row r="1"><cell r="A1"><v>0.07</v></cell></row></sheetData></sheetDataSet></externalBook></externalLink>`),
        'xl/externalLinks/_rels/externalLink1.xml.rels': rels([['rId1', 'externalLinkPath', 'file:///C:\\Users\\jane.example\\Finance\\Rates%202024.xlsx', true]]),
      },
      types: `<Override PartName="/xl/externalLinks/externalLink1.xml" ContentType="${CT}.externalLink+xml"/>`,
    }),
  );

  await save(
    'xlsx-metadata.xlsx',
    await buildXlsx({
      sheets: [{ name: 'Budget', data: basic }],
      core: { creator: 'Jane Example', lastModifiedBy: 'Bob Reviewer', revision: '1' },
      app: { company: 'ACME Corp' },
      workbookExtra:
        `<fileSharing readOnlyRecommended="1" userName="Jane Example"/>` +
        `<mc:AlternateContent xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006"><mc:Choice Requires="x15"><x15ac:absPath xmlns:x15ac="http://schemas.microsoft.com/office/spreadsheetml/2010/11/ac" url="C:\\Users\\jane.example\\Documents\\Deals\\"/></mc:Choice></mc:AlternateContent>`,
    }),
  );

  await save(
    'xlsx-names.xlsx',
    await buildXlsx({
      sheets: [{ name: 'Budget', data: basic }],
      definedNames: `<definedName name="OldRates" hidden="1">'C:\\Users\\jane\\[old.xlsx]Rates'!$A$1</definedName><definedName name="Total">Budget!$B$2</definedName>`,
    }),
  );

  await save(
    'xlsx-pivot.xlsx',
    await buildXlsx({
      sheets: [{ name: 'Summary', data: basic }],
      parts: {
        'xl/pivotCache/pivotCacheDefinition1.xml': xml(`<pivotCacheDefinition xmlns="${MAIN}" recordCount="2"/>`),
        'xl/pivotCache/pivotCacheRecords1.xml': xml(`<pivotCacheRecords xmlns="${MAIN}" count="2"><r><s v="Jane"/><n v="98000"/></r><r><s v="Bob"/><n v="87000"/></r></pivotCacheRecords>`),
        'xl/connections.xml': xml(`<connections xmlns="${MAIN}"><connection id="1" name="HR database" type="1"><dbPr connection="Provider=SQLOLEDB;Data Source=hr-sql01;User ID=jexample;" command="SELECT * FROM salaries"/></connection></connections>`),
      },
    }),
  );

  // Secrets in shared strings.
  const shared = xml(`<sst xmlns="${MAIN}" count="3" uniqueCount="3"><si><t>Card</t></si><si><t>4111 1111 1111 1111</t></si><si><t>AKIAABCDEFGHIJ7Q2X3Z</t></si></sst>`);
  const zipSecrets = await buildXlsx({
    sheets: [{ name: 'Keys', data: row(1, `<c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c>`) + row(2, `<c r="A2" t="s"><v>2</v></c>`) }],
    workbookRels: [['rIdS', 'sharedStrings', 'sharedStrings.xml']],
    parts: { 'xl/sharedStrings.xml': shared },
    types: `<Override PartName="/xl/sharedStrings.xml" ContentType="${CT}.sharedStrings+xml"/>`,
  });
  await save('xlsx-secrets.xlsx', zipSecrets);
}
