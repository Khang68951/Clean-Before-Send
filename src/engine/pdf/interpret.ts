import { IDENTITY, multiply, scaleOf, transformBox, union, type Box, type Matrix } from './geometry';

/**
 * A tiny interpreter over a pdf.js operator list. It follows the graphics state
 * (CTM, fill colour, alpha) and the text state so we know, for every piece of text
 * and every filled shape, WHERE it is, WHAT colour it is, and IN WHICH ORDER it was painted.
 *
 * Paint order matters: a box painted AFTER some text hides that text.
 * White text painted AFTER a dark box is normal design, not hiding.
 */

export type Rgb = [number, number, number];

export interface Glyph {
  char: string;
  box: Box;
}

export interface TextRun {
  /** Position in the paint order. */
  order: number;
  text: string;
  glyphs: Glyph[];
  box: Box;
  color: Rgb | null;
  alpha: number;
  /** PDF text render mode: 3 = invisible, 7 = clip only. */
  renderMode: number;
  /** Font size after all transforms, in points. */
  effectiveSize: number;
}

export interface FilledShape {
  order: number;
  box: Box;
  color: Rgb | null;
  alpha: number;
  /** False for blend modes like Multiply, where text below stays visible (highlighter pens). */
  normalBlend: boolean;
}

export interface ImagePaint {
  order: number;
  box: Box;
}

export interface PageContent {
  texts: TextRun[];
  shapes: FilledShape[];
  images: ImagePaint[];
}

/** The parts of pdf.js we use: the OPS table and an operator list. */
export interface OperatorListLike {
  fnArray: ArrayLike<number>;
  argsArray: ArrayLike<unknown>;
}

interface PdfGlyph {
  unicode?: string;
  width?: number;
  isSpace?: boolean;
}

interface GraphicsState {
  ctm: Matrix;
  fill: Rgb | null;
  fillAlpha: number;
  normalBlend: boolean;
  font: { size: number };
  charSpacing: number;
  wordSpacing: number;
  hScale: number;
  leading: number;
  rise: number;
  renderMode: number;
}

const FILL_OPS = ['fill', 'eoFill', 'fillStroke', 'eoFillStroke', 'closeFillStroke', 'closeEOFillStroke'];

function hexToRgb(hex: string): Rgb | null {
  const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex);
  if (!m || !m[1] || !m[2] || !m[3]) return null;
  return [parseInt(m[1], 16) / 255, parseInt(m[2], 16) / 255, parseInt(m[3], 16) / 255];
}

function isNormalBlend(v: unknown): boolean {
  // pdf.js maps blend modes to canvas names: 'source-over' is Normal.
  const name = Array.isArray(v) ? v[0] : v;
  return name === undefined || name === null || name === 'source-over' || name === 'Normal' || name === 'Compatible';
}

function asNumber(v: unknown, fallback = 0): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : fallback;
}

function asMatrix(v: unknown): Matrix | null {
  // pdf.js passes matrices either as [a..f] or wrapped as [[a..f]].
  const arr = Array.isArray(v) && v.length === 1 && (Array.isArray(v[0]) || ArrayBuffer.isView(v[0])) ? v[0] : v;
  if (!arr || (!Array.isArray(arr) && !ArrayBuffer.isView(arr))) return null;
  const nums = Array.from(arr as ArrayLike<number>);
  if (nums.length < 6 || nums.slice(0, 6).some((n) => typeof n !== 'number' || !Number.isFinite(n))) return null;
  return nums.slice(0, 6) as Matrix;
}

function translate(x: number, y: number): Matrix {
  return [1, 0, 0, 1, x, y];
}

export function interpretOperatorList(ops: Record<string, number>, list: OperatorListLike): PageContent {
  const name = new Map<number, string>();
  for (const [k, v] of Object.entries(ops)) name.set(v, k);

  const texts: TextRun[] = [];
  const shapes: FilledShape[] = [];
  const images: ImagePaint[] = [];

  let gs: GraphicsState = {
    ctm: IDENTITY,
    fill: [0, 0, 0],
    fillAlpha: 1,
    normalBlend: true,
    font: { size: 0 },
    charSpacing: 0,
    wordSpacing: 0,
    hScale: 1,
    leading: 0,
    rise: 0,
    renderMode: 0,
  };
  const stack: GraphicsState[] = [];
  let tm: Matrix = IDENTITY;
  let tlm: Matrix = IDENTITY;
  let order = 0;

  const moveText = (x: number, y: number): void => {
    tlm = multiply(translate(x, y), tlm);
    tm = tlm;
  };

  const showText = (glyphs: unknown): void => {
    if (!Array.isArray(glyphs)) return;
    const fs = gs.font.size;
    const th = gs.hScale;
    const out: Glyph[] = [];
    for (const g of glyphs as (PdfGlyph | number | null)[]) {
      if (typeof g === 'number') {
        tm = multiply(translate((-g / 1000) * fs * th, 0), tm);
        continue;
      }
      if (!g) continue;
      const w = asNumber(g.width) / 1000;
      const trm = multiply(multiply([fs * th, 0, 0, fs, 0, gs.rise], tm), gs.ctm);
      const box = transformBox(trm, [0, -0.2, Math.max(w, 0.01), 0.8]);
      out.push({ char: g.unicode ?? '', box });
      const tx = (w * fs + gs.charSpacing + (g.isSpace ? gs.wordSpacing : 0)) * th;
      tm = multiply(translate(tx, 0), tm);
    }
    if (out.length === 0) return;
    const text = out.map((g) => g.char).join('');
    const sizeMatrix = multiply(multiply([fs * th, 0, 0, fs, 0, 0], tm), gs.ctm);
    texts.push({
      order: order++,
      text,
      glyphs: out,
      box: union(out.map((g) => g.box)),
      color: gs.fill,
      alpha: gs.fillAlpha,
      renderMode: gs.renderMode,
      effectiveSize: scaleOf(sizeMatrix),
    });
  };

  for (let i = 0; i < list.fnArray.length; i++) {
    const op = name.get(list.fnArray[i] ?? -1);
    const args = (list.argsArray[i] ?? []) as unknown[];
    switch (op) {
      case 'save':
        stack.push({ ...gs, font: { ...gs.font } });
        break;
      case 'restore':
        gs = stack.pop() ?? gs;
        break;
      case 'transform': {
        const m = asMatrix(args);
        if (m) gs.ctm = multiply(m, gs.ctm);
        break;
      }
      case 'paintFormXObjectBegin': {
        stack.push({ ...gs, font: { ...gs.font } });
        const m = asMatrix(args[0]);
        if (m) gs.ctm = multiply(m, gs.ctm);
        break;
      }
      case 'paintFormXObjectEnd':
        gs = stack.pop() ?? gs;
        break;
      case 'setFillRGBColor':
        gs.fill = typeof args[0] === 'string' ? hexToRgb(args[0]) : null;
        break;
      case 'setFillColorN':
      case 'setFillColor':
      case 'shadingFill':
        // Patterns and shadings: colour unknown.
        if (op !== 'shadingFill') gs.fill = null;
        break;
      case 'setGState': {
        const entries = Array.isArray(args[0]) ? (args[0] as unknown[]) : [];
        for (const e of entries) {
          if (!Array.isArray(e)) continue;
          if (e[0] === 'ca') gs.fillAlpha = asNumber(e[1], 1);
          if (e[0] === 'BM') gs.normalBlend = isNormalBlend(e[1]);
        }
        break;
      }
      case 'beginText':
        tm = IDENTITY;
        tlm = IDENTITY;
        break;
      case 'setFont':
        gs.font = { size: asNumber(args[1]) };
        break;
      case 'setTextMatrix': {
        const m = asMatrix(args);
        if (m) {
          tm = m;
          tlm = m;
        }
        break;
      }
      case 'moveText':
        moveText(asNumber(args[0]), asNumber(args[1]));
        break;
      case 'setLeadingMoveText':
        gs.leading = -asNumber(args[1]);
        moveText(asNumber(args[0]), asNumber(args[1]));
        break;
      case 'setLeading':
        gs.leading = asNumber(args[0]);
        break;
      case 'nextLine':
        moveText(0, -gs.leading);
        break;
      case 'setCharSpacing':
        gs.charSpacing = asNumber(args[0]);
        break;
      case 'setWordSpacing':
        gs.wordSpacing = asNumber(args[0]);
        break;
      case 'setHScale':
        gs.hScale = asNumber(args[0], 100) / 100;
        break;
      case 'setTextRise':
        gs.rise = asNumber(args[0]);
        break;
      case 'setTextRenderingMode':
        gs.renderMode = asNumber(args[0]);
        break;
      case 'showText':
      case 'showSpacedText':
        showText(args[0]);
        break;
      case 'nextLineShowText':
        moveText(0, -gs.leading);
        showText(args[0]);
        break;
      case 'nextLineSetSpacingShowText':
        gs.wordSpacing = asNumber(args[0]);
        gs.charSpacing = asNumber(args[1]);
        moveText(0, -gs.leading);
        showText(args[2]);
        break;
      case 'constructPath': {
        const paintOp = name.get(asNumber(args[0], -1));
        const mm = args[2];
        if (paintOp && FILL_OPS.includes(paintOp) && mm && (Array.isArray(mm) || ArrayBuffer.isView(mm))) {
          const [x0, y0, x1, y1] = Array.from(mm as ArrayLike<number>);
          if ([x0, y0, x1, y1].every((n) => typeof n === 'number' && Number.isFinite(n))) {
            shapes.push({
              order: order++,
              box: transformBox(gs.ctm, [x0 as number, y0 as number, x1 as number, y1 as number]),
              color: gs.fill,
              alpha: gs.fillAlpha,
              normalBlend: gs.normalBlend,
            });
          }
        }
        break;
      }
      case 'paintImageXObject':
      case 'paintInlineImageXObject':
      case 'paintImageMaskXObject':
      case 'paintImageXObjectRepeat':
        images.push({ order: order++, box: transformBox(gs.ctm, [0, 0, 1, 1]) });
        break;
      default:
        break;
    }
  }

  return { texts, shapes, images };
}

/** Relative luminance-ish brightness, 0 = black, 1 = white. */
export function brightness(c: Rgb): number {
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
}
