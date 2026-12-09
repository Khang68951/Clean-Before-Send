import type { Finding, Report } from '../types';
import { maskText, shorten } from '../mask';
import { SCAN_NOT_CHECKED, scanText, type TextChunk } from '../text/scan';
import { area, coverage, union, type Box } from './geometry';
import { brightness, interpretOperatorList, type FilledShape, type PageContent, type TextRun } from './interpret';

/** The subset of pdf.js we need. Works with both the browser and the Node ("legacy") build. */
export interface PdfjsLike {
  OPS: Record<string, number>;
  AnnotationType: Record<string, number>;
  getDocument(params: Record<string, unknown>): { promise: Promise<PdfDocLike>; destroy(): Promise<void> };
}

export interface PdfDocLike {
  numPages: number;
  getPage(n: number): Promise<PdfPageLike>;
  getMetadata(): Promise<{ info: Record<string, unknown>; metadata: { getAll(): Record<string, unknown> } | null }>;
  // pdf.js v6 returns Maps here; older versions returned plain objects.
  getAttachments(): Promise<MapOrRecord<{ filename: string }> | null>;
  getJSActions(): Promise<MapOrRecord<unknown> | null>;
  getOptionalContentConfig(): Promise<Iterable<[string, { name: string | null; visible: boolean }]>>;
}

type MapOrRecord<T> = Map<string, T> | Record<string, T>;

function valuesOf<T>(v: MapOrRecord<T> | null): T[] {
  if (!v) return [];
  return v instanceof Map ? [...v.values()] : Object.values(v);
}

export interface PdfPageLike {
  view: number[];
  getOperatorList(): Promise<{ fnArray: ArrayLike<number>; argsArray: ArrayLike<unknown> }>;
  getAnnotations(): Promise<PdfAnnotation[]>;
}

export interface PdfAnnotation {
  annotationType: number;
  subtype?: string;
  rect: number[];
  contentsObj?: { str?: string };
  titleObj?: { str?: string };
  interiorColor?: ArrayLike<number> | null;
  opacity?: number;
  url?: string;
  unsafeUrl?: string;
  file?: { filename?: string };
}

export const PDF_NOT_CHECKED = [
  'Text inside pictures or scanned pages (we do not read images)',
  'Black boxes that are pictures instead of shapes',
  'Text hidden by clipping paths',
  'Digital signature details',
  'Fonts that draw different letters than the text says',
  'Clues from the spacing of the letters next to a redaction',
  SCAN_NOT_CHECKED,
];

const OPAQUE = 0.95;
const MAX_FINDINGS_PER_CHECK = 25;

/** Shared parameters for pdf.js. No eval, no network, no system fonts. */
export const PDFJS_SAFE_PARAMS = {
  isEvalSupported: false,
  enableXfa: false,
  disableAutoFetch: true,
  disableStream: true,
  disableRange: true,
  verbosity: 0,
} as const;

function toBox(r: number[]): Box | null {
  if (r.length < 4 || r.some((n) => typeof n !== 'number' || !Number.isFinite(n))) return null;
  const [a, b, c, d] = r as [number, number, number, number];
  return [Math.min(a, c), Math.min(b, d), Math.max(a, c), Math.max(b, d)];
}

function round(b: Box): Box {
  return b.map((n) => Math.round(n * 10) / 10) as Box;
}

function isVisibleText(t: string): boolean {
  return /\S/.test(t);
}

/** Text painted earlier and covered by an opaque shape painted later. */
export function findTextUnderShapes(content: PageContent, extraShapes: FilledShape[] = []): { shape: FilledShape; text: string }[] {
  const covers = [...content.shapes, ...extraShapes].filter(
    (s) => s.color !== null && s.alpha >= OPAQUE && s.normalBlend && area(s.box) > 4,
  );
  const results = new Map<FilledShape, string[]>();
  for (const run of content.texts) {
    if (run.renderMode === 3 || run.renderMode === 7) continue;
    for (const g of run.glyphs) {
      if (!isVisibleText(g.char)) continue;
      const hider = covers.find((s) => s.order > run.order && coverage(g.box, s.box) >= 0.6);
      if (!hider) continue;
      const list = results.get(hider) ?? [];
      list.push(g.char);
      results.set(hider, list);
    }
  }
  return [...results.entries()].map(([shape, chars]) => ({ shape, text: chars.join('') }));
}

/** White (or near-white) text with nothing dark painted underneath it. */
export function findWhiteText(content: PageContent): TextRun[] {
  return content.texts.filter((run) => {
    if (!isVisibleText(run.text) || run.color === null || run.alpha < 0.05) return false;
    if (run.renderMode === 3 || run.renderMode === 7) return false;
    if (brightness(run.color) < 0.95) return false;
    const background = [...content.shapes, ...content.images.map((i) => ({ ...i, color: null, alpha: 1, normalBlend: true }))].find(
      (s) => s.order < run.order && coverage(run.box, s.box) >= 0.5 && (s.color === null || brightness(s.color) < 0.85),
    );
    return !background;
  });
}

function textOf(runs: TextRun[]): string {
  return runs.map((r) => r.text).join(' ');
}

export async function analyzePdf(pdfjs: PdfjsLike, bytes: Uint8Array, fileName: string): Promise<Report> {
  const findings: Finding[] = [];
  const report: Report = {
    fileName,
    fileType: 'pdf',
    findings,
    checkedAt: new Date().toISOString(),
    notChecked: [...PDF_NOT_CHECKED],
  };

  const task = pdfjs.getDocument({ ...PDFJS_SAFE_PARAMS, data: bytes.slice() });
  let doc: PdfDocLike;
  try {
    doc = await task.promise;
  } catch (err) {
    const isPassword = err instanceof Error && err.name === 'PasswordException';
    findings.push({
      id: isPassword ? 'pdf.password' : 'pdf.unreadable',
      severity: 'info',
      title: isPassword ? 'This PDF is password-protected' : 'We could not read this PDF',
      explanation: isPassword
        ? 'We cannot look inside a locked file. Remove the password in your PDF app, then check it again.'
        : 'The file may be damaged. Nothing below was checked.',
      fixable: false,
    });
    report.notChecked = ['Everything inside the file'];
    return report;
  }

  try {
    const T = pdfjs.AnnotationType;
    const commentTypes = new Set(
      ['TEXT', 'FREETEXT', 'HIGHLIGHT', 'UNDERLINE', 'SQUIGGLY', 'STRIKEOUT', 'CARET', 'INK', 'STAMP', 'SQUARE', 'CIRCLE', 'LINE', 'POLYGON', 'POLYLINE']
        .map((k) => T[k])
        .filter((v): v is number => typeof v === 'number'),
    );
    const comments: { page: number; author: string; text: string }[] = [];
    const attachmentsFromAnnots: string[] = [];
    const localLinks: { page: number; target: string }[] = [];
    const counts = { under: 0, white: 0, tiny: 0, off: 0 };
    const pageText: TextChunk[] = [];

    for (let p = 1; p <= doc.numPages; p++) {
      const page = await doc.getPage(p);
      const view = toBox(page.view) ?? [0, 0, 612, 792];
      const opList = await page.getOperatorList();
      const content = interpretOperatorList(pdfjs.OPS, opList);
      const annots = await page.getAnnotations();
      pageText.push({ text: content.texts.map((r) => r.text).join(' '), location: { page: p } });

      // Annotations are painted on top of the page, so a filled box annotation can hide text too.
      const annotShapes: FilledShape[] = [];
      for (const a of annots) {
        const box = toBox(a.rect);
        if (!box) continue;
        if (a.annotationType === T.REDACT) {
          findings.push({
            id: 'pdf.redaction-not-applied',
            severity: 'high',
            title: 'A redaction was marked but never applied',
            explanation: 'Someone marked this area for redaction, but the text underneath is still in the file. Anyone can read it.',
            location: { page: p, bbox: round(box) },
            fixable: true,
          });
          continue;
        }
        if (a.annotationType === T.SQUARE && a.interiorColor && a.interiorColor.length >= 3) {
          const c = Array.from(a.interiorColor).slice(0, 3).map((n) => n / 255) as [number, number, number];
          annotShapes.push({ order: Number.MAX_SAFE_INTEGER, box, color: c, alpha: a.opacity ?? 1, normalBlend: true });
        }
        if (a.annotationType === T.FILEATTACHMENT) {
          attachmentsFromAnnots.push(a.file?.filename ?? 'unnamed file');
          continue;
        }
        if (a.annotationType === T.LINK) {
          const target = a.unsafeUrl ?? a.url ?? '';
          if (/^(file:|\\\\|[a-z]:\\)/i.test(target)) localLinks.push({ page: p, target });
          continue;
        }
        if (commentTypes.has(a.annotationType)) {
          const text = a.contentsObj?.str ?? '';
          const author = a.titleObj?.str ?? '';
          if (text || author) comments.push({ page: p, author, text });
        }
      }

      // 1. Fake redaction: text under an opaque shape painted later.
      for (const { shape, text } of findTextUnderShapes(content, annotShapes)) {
        if (counts.under++ >= MAX_FINDINGS_PER_CHECK) break;
        const dark = shape.color !== null && brightness(shape.color) < 0.3;
        findings.push({
          id: 'pdf.text-under-box',
          severity: 'high',
          title: dark ? 'Text is still readable under a black box' : 'Text is hidden under a shape',
          explanation: 'The box only covers the text on screen. The words are still in the file, so anyone can copy and paste them.',
          location: { page: p, bbox: round(shape.box) },
          evidence: maskText(text),
          fixable: true,
        });
      }

      // 2. White text on a white page.
      const white = findWhiteText(content);
      if (white.length > 0 && counts.white++ < MAX_FINDINGS_PER_CHECK) {
        findings.push({
          id: 'pdf.white-text',
          severity: 'medium',
          title: 'White text you cannot see',
          explanation: 'This text is white on a white page. You cannot see it, but anyone can select, copy or search it.',
          location: { page: p, bbox: round(union(white.map((r) => r.box))) },
          evidence: maskText(textOf(white)),
          fixable: true,
        });
      }

      // 3. Invisible text (render mode 3). Usually an OCR layer on scanned pages.
      const invisible = content.texts.filter((r) => (r.renderMode === 3 || r.alpha < 0.05) && isVisibleText(r.text));
      if (invisible.length > 0) {
        const scanned = content.images.some((i) => coverage(i.box, view) > 0 && area(i.box) > area(view) * 0.5);
        findings.push({
          id: 'pdf.invisible-text',
          severity: scanned ? 'info' : 'medium',
          title: scanned ? 'Hidden text layer (from scanning)' : 'Invisible text',
          explanation: scanned
            ? 'This page looks scanned. It has an invisible text layer so you can search it. Check that the text matches what you see.'
            : 'This text is set to be invisible. Anyone can still copy or search it.',
          location: { page: p, bbox: round(union(invisible.map((r) => r.box))) },
          evidence: maskText(textOf(invisible)),
          fixable: true,
        });
      }

      // 4. Tiny text.
      const tiny = content.texts.filter(
        (r) => isVisibleText(r.text) && r.renderMode !== 3 && r.renderMode !== 7 && r.effectiveSize > 0 && r.effectiveSize < 1.5,
      );
      if (tiny.length > 0 && counts.tiny++ < MAX_FINDINGS_PER_CHECK) {
        findings.push({
          id: 'pdf.tiny-text',
          severity: 'medium',
          title: 'Text too small to see',
          explanation: 'Some text is so small it looks like a dot or a line. It can still be copied or searched.',
          location: { page: p, bbox: round(union(tiny.map((r) => r.box))) },
          evidence: maskText(textOf(tiny)),
          fixable: true,
        });
      }

      // 5. Text outside the visible page.
      const outside = content.texts.filter((r) => isVisibleText(r.text) && coverage(r.box, view) === 0);
      if (outside.length > 0 && counts.off++ < MAX_FINDINGS_PER_CHECK) {
        findings.push({
          id: 'pdf.text-off-page',
          severity: 'medium',
          title: 'Text placed outside the page',
          explanation: 'Some text sits outside the visible page area. You cannot see it, but it is still in the file.',
          location: { page: p },
          evidence: maskText(textOf(outside)),
          fixable: true,
        });
      }
    }

    // Comments and markups.
    if (comments.length > 0) {
      const authors = [...new Set(comments.map((c) => c.author).filter(Boolean))];
      findings.push({
        id: 'pdf.comments',
        severity: 'medium',
        title: `${comments.length} comment${comments.length > 1 ? 's' : ''} or markup${comments.length > 1 ? 's' : ''}`,
        explanation: 'Comments and notes travel with the file. They may show internal remarks and who wrote them.',
        location: { page: comments[0]?.page },
        evidence: authors.length ? `By: ${authors.slice(0, 5).map((a) => shorten(a, 40)).join(', ')}` : undefined,
        fixable: true,
      });
    }

    // Attached files.
    const attachments = await doc.getAttachments().catch(() => null);
    const attachedNames = [...valuesOf(attachments).map((a) => a.filename), ...attachmentsFromAnnots];
    if (attachedNames.length > 0) {
      findings.push({
        id: 'pdf.attachments',
        severity: 'high',
        title: `${attachedNames.length} file${attachedNames.length > 1 ? 's are' : ' is'} attached inside this PDF`,
        explanation: 'A PDF can carry other files inside it. The person you send it to can open them.',
        evidence: attachedNames.slice(0, 5).map((n) => shorten(n, 40)).join(', '),
        fixable: true,
      });
    }

    if (localLinks.length > 0) {
      findings.push({
        id: 'pdf.local-links',
        severity: 'medium',
        title: 'Links to files on your computer or network',
        explanation: 'These links show folder names and paths from your computer or office network.',
        location: { page: localLinks[0]?.page },
        evidence: shorten(localLinks[0]?.target ?? '', 50),
        fixable: true,
      });
    }

    // Hidden layers.
    try {
      const oc = await doc.getOptionalContentConfig();
      const hidden = [...oc].filter(([, g]) => !g.visible).map(([, g]) => g.name ?? 'unnamed');
      if (hidden.length > 0) {
        findings.push({
          id: 'pdf.hidden-layers',
          severity: 'medium',
          title: `${hidden.length} hidden layer${hidden.length > 1 ? 's' : ''}`,
          explanation: 'Layers can be switched off so you do not see them. Anyone can switch them back on.',
          evidence: hidden.slice(0, 5).map((n) => shorten(n, 40)).join(', '),
          fixable: true,
        });
      }
    } catch {
      // No optional content.
    }

    // Scripts.
    const js = await doc.getJSActions().catch(() => null);
    if (valuesOf(js).length > 0) {
      findings.push({
        id: 'pdf.javascript',
        severity: 'info',
        title: 'This PDF contains scripts',
        explanation: 'Scripts can run when the file is opened. Some readers block them. The clean copy has none.',
        fixable: true,
      });
    }

    // Metadata.
    const meta = await doc.getMetadata().catch(() => null);
    if (meta) findings.push(...metadataFindings(meta.info, meta.metadata?.getAll() ?? null));

    // Earlier versions kept inside the file (incremental saves).
    const versions = countSavedVersions(bytes);
    if (versions > 1) {
      findings.push({
        id: 'pdf.incremental-saves',
        severity: 'medium',
        title: 'Earlier versions may still be inside the file',
        explanation: `This file was saved ${versions} times on top of itself. Older versions, including removed text, can sometimes be recovered.`,
        fixable: true,
      });
    }

    // Secrets and ID numbers in the page text and in comments.
    findings.push(...scanText([...pageText, ...comments.map((c) => ({ text: c.text, location: { page: c.page } }))]));
  } finally {
    await task.destroy();
  }

  return report;
}

/** Count "%%EOF" markers, ignoring the extra one a linearized ("fast web view") file has. */
export function countSavedVersions(bytes: Uint8Array): number {
  const text = new TextDecoder('latin1').decode(bytes);
  const eofs = text.match(/%%EOF/g)?.length ?? 0;
  const linearized = /\/Linearized\s/.test(text.slice(0, 2048));
  return Math.max(1, linearized ? eofs - 1 : eofs);
}

function str(v: unknown): string {
  return typeof v === 'string' ? v.trim() : '';
}

export function metadataFindings(info: Record<string, unknown>, xmp: Record<string, unknown> | null): Finding[] {
  const out: Finding[] = [];
  const author = str(info.Author) || str(xmp?.['dc:creator']);
  if (author) {
    out.push({
      id: 'pdf.metadata.author',
      severity: 'medium',
      title: 'Author name is saved in the file',
      explanation: 'The file says who made it. This can reveal a name you did not mean to share.',
      evidence: shorten(author, 50),
      fixable: true,
    });
  }
  const title = str(info.Title);
  const subject = str(info.Subject);
  const keywords = str(info.Keywords);
  if (title || subject || keywords) {
    out.push({
      id: 'pdf.metadata.title',
      severity: 'info',
      title: 'Hidden title, subject or keywords',
      explanation: 'These fields are not shown on the page. They may hold an old file name or internal notes.',
      evidence: shorten([title, subject, keywords].filter(Boolean).join(' · '), 60),
      fixable: true,
    });
  }
  const software = [str(info.Creator), str(info.Producer)].filter(Boolean);
  if (software.length > 0) {
    out.push({
      id: 'pdf.metadata.software',
      severity: 'info',
      title: 'The app used to make the file',
      explanation: 'The file names the software that made it. This is usually harmless.',
      evidence: shorten([...new Set(software)].join(' · '), 60),
      fixable: true,
    });
  }
  if (str(info.CreationDate) || str(info.ModDate)) {
    out.push({
      id: 'pdf.metadata.dates',
      severity: 'info',
      title: 'Created and edited dates',
      explanation: 'The file records when it was made and last changed.',
      fixable: true,
    });
  }
  const custom = info.Custom;
  if (custom && typeof custom === 'object' && Object.keys(custom).length > 0) {
    out.push({
      id: 'pdf.metadata.custom',
      severity: 'medium',
      title: 'Custom hidden fields',
      explanation: 'Apps and companies can add their own hidden fields, like document IDs or client names.',
      evidence: shorten(Object.keys(custom).join(', '), 60),
      fixable: true,
    });
  }
  if (xmp && Object.keys(xmp).length > 0) {
    out.push({
      id: 'pdf.metadata.xmp',
      severity: 'info',
      title: 'Extra metadata block (XMP)',
      explanation: 'A second, hidden block of details about the file. It can hold edit history and names.',
      fixable: true,
    });
  }
  return out;
}
