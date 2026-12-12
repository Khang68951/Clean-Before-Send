/**
 * The text a reader can see on each PDF page, for a Word or plain-text copy.
 * Uses the same rules as the checks, but stricter: text under any shape or picture painted
 * later (highlighter marks excepted), white text, invisible text, tiny text and text outside
 * the page are all left out.
 * Unapplied redaction marks and filled box notes count as covers too.
 */
import { PDFJS_SAFE_PARAMS, findWhiteText, type PdfjsLike } from './analyze';
import { coverage, area, type Box } from './geometry';
import { interpretOperatorList, type PageContent } from './interpret';

/** A glyph counts as covered if this much of it sits under a later shape or picture. */
const COVERED = 0.3;

interface Kept {
  char: string;
  box: Box;
}

interface Cover {
  order: number;
  box: Box;
}

function toBox(r: ArrayLike<number> | undefined): Box | null {
  if (!r || r.length < 4) return null;
  const [a = 0, b = 0, c = 0, d = 0] = Array.from(r);
  if (![a, b, c, d].every(Number.isFinite)) return null;
  return [Math.min(a, c), Math.min(b, d), Math.max(a, c), Math.max(b, d)];
}

/** Visible glyphs of one page, in reading order, as lines. An empty string marks a paragraph gap. */
export function visibleLines(content: PageContent, view: Box, annotCovers: Box[] = []): string[] {
  const covers: Cover[] = [
    ...content.shapes.filter((s) => s.normalBlend && s.alpha >= 0.6 && area(s.box) > 4).map((s) => ({ order: s.order, box: s.box })),
    ...content.images.map((i) => ({ order: i.order, box: i.box })),
    ...annotCovers.map((box) => ({ order: Number.MAX_SAFE_INTEGER, box })),
  ];
  const white = new Set(findWhiteText(content));
  const kept: Kept[] = [];
  for (const run of content.texts) {
    if (run.renderMode === 3 || run.renderMode === 7 || run.alpha < 0.05 || white.has(run)) continue;
    if (run.effectiveSize > 0 && run.effectiveSize < 1.5) continue;
    for (const g of run.glyphs) {
      if (coverage(g.box, view) === 0) continue;
      if (covers.some((c) => c.order > run.order && coverage(g.box, c.box) >= COVERED)) continue;
      kept.push({ char: g.char, box: g.box });
    }
  }
  return toLines(kept);
}

/** Group glyphs into lines by height on the page, then order each line left to right. */
function toLines(glyphs: Kept[]): string[] {
  const mid = (g: Kept) => (g.box[1] + g.box[3]) / 2;
  const height = (g: Kept) => Math.max(1, g.box[3] - g.box[1]);
  const sorted = [...glyphs].sort((a, b) => mid(b) - mid(a));
  const lines: { y: number; h: number; glyphs: Kept[] }[] = [];
  for (const g of sorted) {
    const line = lines.at(-1);
    if (line && Math.abs(mid(g) - line.y) <= 0.5 * Math.max(line.h, height(g))) line.glyphs.push(g);
    else lines.push({ y: mid(g), h: height(g), glyphs: [g] });
  }
  const out: string[] = [];
  let prev: { y: number; h: number } | null = null;
  for (const line of lines) {
    line.glyphs.sort((a, b) => a.box[0] - b.box[0]);
    let s = '';
    let lastEnd = Number.NEGATIVE_INFINITY;
    for (const g of line.glyphs) {
      if (s && !s.endsWith(' ') && g.box[0] - lastEnd > 0.25 * line.h && g.char !== ' ') s += ' ';
      s += g.char;
      lastEnd = g.box[2];
    }
    s = s.replace(/[ﬀ-ﬆ]/g, (c) => c.normalize('NFKC')).replace(/\s+/g, ' ').trim();
    if (!s) continue;
    if (prev && prev.y - line.y > 1.8 * Math.max(prev.h, line.h) && out.length) out.push('');
    out.push(s);
    prev = line;
  }
  return out;
}

interface ExportPage {
  view: number[];
  getOperatorList(): Promise<{ fnArray: ArrayLike<number>; argsArray: ArrayLike<unknown> }>;
  getAnnotations(): Promise<{ annotationType: number; rect: number[]; interiorColor?: ArrayLike<number> | null }[]>;
}

/** Visible text of every page. onPage reports progress. */
export async function exportPdfText(pdfjs: PdfjsLike, bytes: Uint8Array, onPage?: (done: number, total: number) => void): Promise<string[][]> {
  const task = pdfjs.getDocument({ ...PDFJS_SAFE_PARAMS, data: bytes.slice() });
  const doc = await task.promise;
  try {
    const T = pdfjs.AnnotationType;
    const pages: string[][] = [];
    for (let n = 1; n <= doc.numPages; n++) {
      const page = (await doc.getPage(n)) as unknown as ExportPage;
      const view = toBox(page.view) ?? [0, 0, 612, 792];
      const content = interpretOperatorList(pdfjs.OPS, await page.getOperatorList());
      const annotCovers: Box[] = [];
      for (const a of await page.getAnnotations()) {
        const box = toBox(a.rect);
        if (!box) continue;
        if (a.annotationType === T.REDACT || (a.annotationType === T.SQUARE && a.interiorColor && a.interiorColor.length >= 3)) annotCovers.push(box);
      }
      pages.push(visibleLines(content, view, annotCovers));
      onPage?.(n, doc.numPages);
    }
    return pages;
  } finally {
    await task.destroy();
  }
}

export function pagesToText(pages: string[][]): string {
  return pages.map((lines) => lines.join('\n')).join('\n\n') + '\n';
}
