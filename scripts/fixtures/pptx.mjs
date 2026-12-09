// PowerPoint fixtures: at least 5 files that must be flagged and 3 that must not.
import JSZip from 'jszip';
import { ZIP_OPTS, appXml, coreXml, rels, save, xml } from './common.mjs';

const P = 'http://schemas.openxmlformats.org/presentationml/2006/main';
const A = 'http://schemas.openxmlformats.org/drawingml/2006/main';
const RNS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const CT = 'application/vnd.openxmlformats-officedocument.presentationml';
const NS = `xmlns:a="${A}" xmlns:r="${RNS}" xmlns:p="${P}"`;

/** A text box at (x, y) in EMU. */
function textBox(id, text, x = 838200, y = 365125, cx = 10515600, cy = 1325563) {
  return (
    `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="TextBox ${id}"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr>` +
    `<p:spPr><a:xfrm><a:off x="${x}" y="${y}"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr>` +
    `<p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:rPr lang="en-US"/><a:t>${text}</a:t></a:r></a:p></p:txBody></p:sp>`
  );
}

function slideXml(shapes, { hidden = false, ext = '' } = {}) {
  return xml(
    `<p:sld ${NS}${hidden ? ' show="0"' : ''}><p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>${shapes}</p:spTree>${ext}</p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>`,
  );
}

function notesXml(body) {
  return xml(
    `<p:notes ${NS}><p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>` +
      `<p:sp><p:nvSpPr><p:cNvPr id="2" name="Slide Image"/><p:cNvSpPr/><p:nvPr><p:ph type="sldImg"/></p:nvPr></p:nvSpPr><p:spPr/></p:sp>` +
      `<p:sp><p:nvSpPr><p:cNvPr id="3" name="Notes"/><p:cNvSpPr/><p:nvPr><p:ph type="body" idx="1"/></p:nvPr></p:nvSpPr><p:spPr/><p:txBody><a:bodyPr/><a:lstStyle/><a:p>${body ? `<a:r><a:rPr lang="en-US"/><a:t>${body}</a:t></a:r>` : ''}</a:p></p:txBody></p:sp>` +
      `<p:sp><p:nvSpPr><p:cNvPr id="4" name="Slide Number"/><p:cNvSpPr/><p:nvPr><p:ph type="sldNum" idx="5"/></p:nvPr></p:nvSpPr><p:spPr/><p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:fld id="{1}" type="slidenum"><a:t>1</a:t></a:fld></a:p></p:txBody></p:sp>` +
      `</p:spTree></p:cSld></p:notes>`,
  );
}

const LAYOUT = xml(`<p:sldLayout ${NS}><p:cSld name="Blank"><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/></p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>`);
const MASTER = xml(
  `<p:sldMaster ${NS}><p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/></p:spTree></p:cSld>` +
    `<p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/>` +
    `<p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst></p:sldMaster>`,
);

/**
 * slides: [{ shapes, hidden?, notes?, rels?: [[id,type,target,external]], ext? }]
 */
async function buildPptx({ slides, core = {}, app = {}, parts = {}, presRels = [], types = '' }) {
  const zip = new JSZip();
  const slideTypes = slides
    .map((s, i) => `<Override PartName="/ppt/slides/slide${i + 1}.xml" ContentType="${CT}.slide+xml"/>` + (s.notes !== undefined ? `<Override PartName="/ppt/notesSlides/notesSlide${i + 1}.xml" ContentType="${CT}.notesSlide+xml"/>` : ''))
    .join('');
  zip.file(
    '[Content_Types].xml',
    xml(
      `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>` +
        `<Override PartName="/ppt/presentation.xml" ContentType="${CT}.presentation.main+xml"/><Override PartName="/ppt/slideMasters/slideMaster1.xml" ContentType="${CT}.slideMaster+xml"/><Override PartName="/ppt/slideLayouts/slideLayout1.xml" ContentType="${CT}.slideLayout+xml"/>${slideTypes}` +
        `<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/><Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/>${types}</Types>`,
    ),
    ZIP_OPTS,
  );
  zip.file('_rels/.rels', rels([['rId1', 'officeDocument', 'ppt/presentation.xml'], ['rId2', 'http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties', 'docProps/core.xml'], ['rId3', 'extended-properties', 'docProps/app.xml']]), ZIP_OPTS);
  zip.file(
    'ppt/presentation.xml',
    xml(
      `<p:presentation ${NS}><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rIdM"/></p:sldMasterIdLst><p:sldIdLst>` +
        slides.map((_, i) => `<p:sldId id="${256 + i}" r:id="rId${i + 1}"/>`).join('') +
        `</p:sldIdLst><p:sldSz cx="12192000" cy="6858000"/><p:notesSz cx="6858000" cy="9144000"/></p:presentation>`,
    ),
    ZIP_OPTS,
  );
  zip.file('ppt/_rels/presentation.xml.rels', rels([['rIdM', 'slideMaster', 'slideMasters/slideMaster1.xml'], ...slides.map((_, i) => [`rId${i + 1}`, 'slide', `slides/slide${i + 1}.xml`]), ...presRels]), ZIP_OPTS);
  zip.file('ppt/slideMasters/slideMaster1.xml', MASTER, ZIP_OPTS);
  zip.file('ppt/slideMasters/_rels/slideMaster1.xml.rels', rels([['rId1', 'slideLayout', '../slideLayouts/slideLayout1.xml']]), ZIP_OPTS);
  zip.file('ppt/slideLayouts/slideLayout1.xml', LAYOUT, ZIP_OPTS);
  zip.file('ppt/slideLayouts/_rels/slideLayout1.xml.rels', rels([['rId1', 'slideMaster', '../slideMasters/slideMaster1.xml']]), ZIP_OPTS);
  slides.forEach((s, i) => {
    const n = i + 1;
    zip.file(`ppt/slides/slide${n}.xml`, slideXml(s.shapes, s), ZIP_OPTS);
    const r = [['rId1', 'slideLayout', '../slideLayouts/slideLayout1.xml'], ...(s.rels ?? [])];
    if (s.notes !== undefined) {
      r.push(['rIdN', 'notesSlide', `../notesSlides/notesSlide${n}.xml`]);
      zip.file(`ppt/notesSlides/notesSlide${n}.xml`, notesXml(s.notes), ZIP_OPTS);
      zip.file(`ppt/notesSlides/_rels/notesSlide${n}.xml.rels`, rels([['rId1', 'slide', `../slides/slide${n}.xml`]]), ZIP_OPTS);
    }
    zip.file(`ppt/slides/_rels/slide${n}.xml.rels`, rels(r), ZIP_OPTS);
  });
  zip.file('docProps/core.xml', coreXml(core), ZIP_OPTS);
  zip.file('docProps/app.xml', appXml({ template: '', ...app }).replace('<Template></Template>', '').replace('Microsoft Office Word', 'Microsoft Office PowerPoint'), ZIP_OPTS);
  for (const [p, c] of Object.entries(parts)) zip.file(p, c, ZIP_OPTS);
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}

const title = (t) => textBox(2, t);

export async function pptxFixtures() {
  // ---- Clean ----
  await save('pptx-clean.pptx', await buildPptx({ slides: [{ shapes: title('Quarterly update') }, { shapes: title('Next steps') }] }));
  // A notes page with only the slide number and an empty notes box.
  await save('pptx-clean-empty-notes.pptx', await buildPptx({ slides: [{ shapes: title('Agenda'), notes: '' }] }));
  // A link to a web page, and a shape that touches the slide edge but is still on it.
  await save(
    'pptx-clean-web-link.pptx',
    await buildPptx({
      slides: [
        {
          shapes: title('Visit us') + textBox(3, 'Footer', 11000000, 6500000, 1500000, 400000),
          rels: [['rId9', 'hyperlink', 'https://example.com/', true]],
        },
      ],
    }),
  );

  // ---- Bad ----
  await save('pptx-hidden-slide.pptx', await buildPptx({ slides: [{ shapes: title('Pricing') }, { shapes: title('Internal margin: 42%'), hidden: true }] }));

  await save('pptx-notes.pptx', await buildPptx({ slides: [{ shapes: title('Pricing'), notes: 'Do not mention the layoffs planned for May.' }] }));

  await save(
    'pptx-comments.pptx',
    await buildPptx({
      slides: [{ shapes: title('Pricing'), rels: [['rIdC', 'comments', '../comments/comment1.xml']] }],
      presRels: [['rIdA', 'commentAuthors', 'commentAuthors.xml']],
      parts: {
        'ppt/commentAuthors.xml': xml(`<p:cmAuthorLst ${NS}><p:cmAuthor id="0" name="Jane Example" initials="JE" lastIdx="1" clrIdx="0"/></p:cmAuthorLst>`),
        'ppt/comments/comment1.xml': xml(`<p:cmLst ${NS}><p:cm authorId="0" dt="2024-01-02T00:00:00.000" idx="1"><p:pos x="10" y="10"/><p:text>Client will push back, our floor is 80k.</p:text></p:cm></p:cmLst>`),
      },
      types: `<Override PartName="/ppt/commentAuthors.xml" ContentType="${CT}.commentAuthors+xml"/><Override PartName="/ppt/comments/comment1.xml" ContentType="${CT}.comments+xml"/>`,
    }),
  );

  await save(
    'pptx-modern-comments.pptx',
    await buildPptx({
      slides: [
        {
          shapes: title('Pricing'),
          rels: [['rIdC', 'http://schemas.microsoft.com/office/2018/10/relationships/comments', '../comments/modernComment_100_1.xml']],
          ext: `<p:extLst><p:ext uri="{6950BFC3-D8DA-4A85-94F7-54DA5524770B}"><p188:commentRel xmlns:p188="http://schemas.microsoft.com/office/powerpoint/2018/8/main" r:id="rIdC"/></p:ext></p:extLst>`,
        },
      ],
      presRels: [['rIdA', 'http://schemas.microsoft.com/office/2018/10/relationships/authors', 'authors.xml']],
      parts: {
        'ppt/authors.xml': xml(`<p188:authorLst xmlns:p188="http://schemas.microsoft.com/office/powerpoint/2018/8/main"><p188:author id="{A1}" name="Bob Reviewer" initials="BR" userId="bob@example.com" providerId="AD"/></p188:authorLst>`),
        'ppt/comments/modernComment_100_1.xml': xml(`<p188:cmLst xmlns:a="${A}" xmlns:p188="http://schemas.microsoft.com/office/powerpoint/2018/8/main"><p188:cm id="{C1}" authorId="{A1}" created="2024-01-02T00:00:00.000"><p188:txBody><a:bodyPr/><a:p><a:r><a:t>Remove this before it goes out.</a:t></a:r></a:p></p188:txBody></p188:cm></p188:cmLst>`),
      },
      types: `<Override PartName="/ppt/authors.xml" ContentType="application/vnd.ms-powerpoint.authors+xml"/><Override PartName="/ppt/comments/modernComment_100_1.xml" ContentType="application/vnd.ms-powerpoint.comments+xml"/>`,
    }),
  );

  await save('pptx-off-slide.pptx', await buildPptx({ slides: [{ shapes: title('Pricing') + textBox(3, 'Old price 95k', 13000000, 500000, 2000000, 500000) }] }));

  await save('pptx-metadata.pptx', await buildPptx({ slides: [{ shapes: title('Pricing') }], core: { creator: 'Jane Example', title: 'ACME pitch v7' }, app: { company: 'ACME Corp' } }));

  await save(
    'pptx-local-link.pptx',
    await buildPptx({ slides: [{ shapes: title('See source'), rels: [['rId9', 'hyperlink', 'file:///\\\\fileserver\\deals\\acme\\model.xlsx', true]] }] }),
  );

  await save('pptx-secrets.pptx', await buildPptx({ slides: [{ shapes: title('Demo login') + textBox(3, 'password: Summer2024!', 838200, 2000000) }] }));
}
