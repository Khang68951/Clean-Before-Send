/// <reference lib="webworker" />
/**
 * Runs every check and every clean-up off the main thread.
 * The file arrives as a transferred ArrayBuffer and stays in this worker's memory.
 * This worker never sends file data anywhere: the only network requests it makes
 * are GETs for pdf.js font/CMap/WASM files from our own origin.
 */
import * as pdfjs from 'pdfjs-dist';
import * as pdfjsWorker from 'pdfjs-dist/build/pdf.worker.mjs';
import { analyzeFile, detectType } from '../engine';
import { cleanDocx } from '../engine/docx/clean';
import { readOrientation } from '../engine/image/analyze';
import { cleanImage, imageExtension } from '../engine/image/clean';
import { MIME } from '../engine/ooxml';
import { cleanPptx } from '../engine/pptx/clean';
import { applyProfile } from '../engine/profiles';
import { analyzeText } from '../engine/text/analyze';
import { decodeText } from '../engine/detect';
import { stripInvisible } from '../engine/text/scan';
import { cleanXlsx } from '../engine/xlsx/clean';
import { PDFJS_SAFE_PARAMS, type PdfjsLike } from '../engine/pdf/analyze';
import { buildImagePdf, type RasterPage } from '../engine/pdf/clean';
import { transformBox, type Box, type Matrix } from '../engine/pdf/geometry';
import { buildReportPdf } from '../engine/report/pdf-report';
import type { Report } from '../engine/types';
import { compareAfterClean } from '../engine/verify';
import type { WorkerRequest, WorkerResponse } from './protocol';

declare const self: DedicatedWorkerGlobalScope;

// Run pdf.js's own worker code in this thread instead of starting a nested worker.
(globalThis as unknown as { pdfjsWorker: unknown }).pdfjsWorker = pdfjsWorker;

const ASSET_BASE = new URL('/pdfjs/', self.location.origin).href;
const STANDARD_FONTS = [
  'FoxitDingbats.pfb', 'FoxitFixed.pfb', 'FoxitFixedBold.pfb', 'FoxitFixedBoldItalic.pfb', 'FoxitFixedItalic.pfb',
  'FoxitSerif.pfb', 'FoxitSerifBold.pfb', 'FoxitSerifBoldItalic.pfb', 'FoxitSerifItalic.pfb', 'FoxitSymbol.pfb',
  'LiberationSans-Bold.ttf', 'LiberationSans-BoldItalic.ttf', 'LiberationSans-Italic.ttf', 'LiberationSans-Regular.ttf',
];
const assetCache = new Map<string, Uint8Array>();

async function fetchAsset(path: string): Promise<Uint8Array> {
  const hit = assetCache.get(path);
  if (hit) return hit;
  const res = await fetch(ASSET_BASE + path, { credentials: 'omit' });
  if (!res.ok) throw new Error(`Missing ${path}`);
  const bytes = new Uint8Array(await res.arrayBuffer());
  assetCache.set(path, bytes);
  return bytes;
}

/** Serves pdf.js data files from memory (preloaded) or our own origin. */
class LocalBinaryDataFactory {
  async fetch({ kind, filename }: { kind: string; filename: string }): Promise<Uint8Array> {
    const dir = kind === 'standardFontDataUrl' ? 'standard_fonts/' : kind === 'cMapUrl' ? 'cmaps/' : 'wasm/';
    return fetchAsset(dir + filename);
  }
}

interface CanvasAndContext {
  canvas: OffscreenCanvas | null;
  context: OffscreenCanvasRenderingContext2D | null;
}

class OffscreenCanvasFactory {
  create(width: number, height: number): CanvasAndContext {
    const canvas = new OffscreenCanvas(Math.max(1, width), Math.max(1, height));
    return { canvas, context: canvas.getContext('2d', { willReadFrequently: true }) };
  }
  reset(cc: CanvasAndContext, width: number, height: number): void {
    if (!cc.canvas) return;
    cc.canvas.width = width;
    cc.canvas.height = height;
  }
  destroy(cc: CanvasAndContext): void {
    if (cc.canvas) cc.canvas.width = cc.canvas.height = 0;
    cc.canvas = null;
    cc.context = null;
  }
  getNoAlphaContext(canvas: OffscreenCanvas): OffscreenCanvasRenderingContext2D | null {
    return canvas.getContext('2d', { alpha: false });
  }
}

/** pdf.js uses SVG filters for rare colour effects; there is no DOM here, so they are skipped. */
class NoFilterFactory {
  addFilter(): string { return 'none'; }
  addHCMFilter(): string { return 'none'; }
  addAlphaFilter(): string { return 'none'; }
  addLuminosityFilter(): string { return 'none'; }
  addHighlightHCMFilter(): string { return 'none'; }
  destroy(): void {}
}

const RENDER_PARAMS = {
  ...PDFJS_SAFE_PARAMS,
  disableFontFace: true,
  useSystemFonts: false,
  useWorkerFetch: false,
  disableWorkerRendering: true,
  CanvasFactory: OffscreenCanvasFactory,
  FilterFactory: NoFilterFactory,
  BinaryDataFactory: LocalBinaryDataFactory,
  cMapPacked: true,
  cMapUrl: `${ASSET_BASE}cmaps/`,
  standardFontDataUrl: `${ASSET_BASE}standard_fonts/`,
  wasmUrl: `${ASSET_BASE}wasm/`,
};

const lib = pdfjs as unknown as PdfjsLike;

interface Entry {
  name: string;
  bytes: Uint8Array;
  base: Report;
  report: Report;
  cleanable: boolean;
}
/** Files the user dropped, by the id the page gave them. Only in this worker's memory. */
const files = new Map<number, Entry>();

function fileById(fileId: number): Entry {
  const entry = files.get(fileId);
  if (!entry) throw new Error('No file loaded');
  return entry;
}

function post(msg: WorkerResponse, transfer: Transferable[] = []): void {
  self.postMessage(msg, transfer);
}

function toArrayBuffer(u8: Uint8Array): ArrayBuffer {
  return u8.buffer.byteLength === u8.byteLength && u8.byteOffset === 0 ? (u8.buffer as ArrayBuffer) : (u8.slice().buffer as ArrayBuffer);
}

const KEEP_EXT = { docx: /^(docx|docm|dotx|dotm)$/i, xlsx: /^(xlsx|xlsm|xltx|xltm)$/i, pptx: /^(pptx|pptm|potx|potm)$/i };

/** "report.docm" -> "report-clean.docm". Keeps the original extension when it fits the type. */
function cleanName(name: string, ext: string, keep: RegExp = /$^/): string {
  const m = /\.([^.]+)$/.exec(name);
  const base = name.replace(/\.[^.]+$/, '') || 'file';
  return `${base}-clean.${m?.[1] && keep.test(m[1]) ? m[1] : ext}`;
}

async function openPdf(bytes: Uint8Array) {
  const task = pdfjs.getDocument({ ...RENDER_PARAMS, data: bytes.slice() } as Parameters<typeof pdfjs.getDocument>[0]);
  return { task, doc: await task.promise };
}

async function renderPage(page: pdfjs.PDFPageProxy, scale: number, forPrint: boolean) {
  const viewport = page.getViewport({ scale });
  const width = Math.ceil(viewport.width);
  const height = Math.ceil(viewport.height);
  const canvas = new OffscreenCanvas(width, height);
  const ctx = canvas.getContext('2d', { alpha: false });
  if (!ctx) throw new Error('Canvas is not available');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, width, height);
  await page.render({
    canvasContext: ctx as unknown as CanvasRenderingContext2D,
    canvas: canvas as unknown as HTMLCanvasElement,
    viewport,
    intent: forPrint ? 'print' : 'display',
    annotationMode: pdfjs.AnnotationMode.ENABLE,
  }).promise;
  return { canvas, ctx, viewport };
}

/** PDF box -> [x, y, width, height] in canvas pixels. */
function toPixelRect(transform: number[], box: Box): [number, number, number, number] {
  const [x0, y0, x1, y1] = transformBox(transform as Matrix, box);
  return [x0, y0, x1 - x0, y1 - y0];
}

/** Scale for ~150 dpi, capped so huge pages stay under ~16 megapixels. */
function cleanScale(widthPt: number, heightPt: number): number {
  const dpiScale = 150 / 72;
  const maxPixels = 16_000_000;
  const pixels = widthPt * dpiScale * heightPt * dpiScale;
  return pixels > maxPixels ? dpiScale * Math.sqrt(maxPixels / pixels) : dpiScale;
}

async function cleanPdf(id: number, bytes: Uint8Array): Promise<Uint8Array> {
  const { task, doc } = await openPdf(bytes);
  try {
    const pages: RasterPage[] = [];
    for (let n = 1; n <= doc.numPages; n++) {
      const page = await doc.getPage(n);
      const base = page.getViewport({ scale: 1 });
      const { canvas, ctx, viewport } = await renderPage(page, cleanScale(base.width, base.height), true);
      // A redaction that was marked but not applied: black it out, as the author intended.
      const annots = await page.getAnnotations({ intent: 'print' });
      ctx.fillStyle = '#000000';
      for (const a of annots as { annotationType: number; rect: number[] }[]) {
        if (a.annotationType !== pdfjs.AnnotationType.REDACT) continue;
        const [x, y, w, h] = toPixelRect(viewport.transform, a.rect as Box);
        ctx.fillRect(x, y, w, h);
      }
      const blob = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.85 });
      pages.push({ jpeg: new Uint8Array(await blob.arrayBuffer()), widthPt: base.width, heightPt: base.height });
      canvas.width = canvas.height = 0;
      page.cleanup();
      post({ type: 'progress', id, done: n, total: doc.numPages });
    }
    return await buildImagePdf(pages);
  } finally {
    await task.destroy();
  }
}

async function handle(msg: WorkerRequest): Promise<void> {
  switch (msg.type) {
    case 'warmup': {
      // Preload the standard fonts so cleaning works even if the network drops later.
      await Promise.allSettled(STANDARD_FONTS.map((f) => fetchAsset(`standard_fonts/${f}`)));
      post({ type: 'ready' });
      return;
    }
    case 'forget': {
      files.clear();
      return;
    }
    case 'analyze': {
      const bytes = new Uint8Array(msg.bytes);
      const base = await analyzeFile(bytes, msg.name, { pdfjs: lib });
      const type = await detectType(bytes);
      const cleanable =
        type === 'pdf' || type === 'docx' || type === 'xlsx' || type === 'pptx' ||
        (type === 'image' && imageExtension(bytes) !== null) ||
        (type === 'text' && base.findings.some((f) => f.fixable));
      const report = applyProfile(base, msg.profile);
      files.set(msg.fileId, { name: msg.name, bytes, base, report, cleanable });
      post({ type: 'report', id: msg.id, report, cleanable });
      return;
    }
    case 'scan-text': {
      // For AI agents (WebMCP): checks text without touching the files the user is looking at.
      const report = applyProfile(analyzeText(msg.text, 'text.txt'), msg.profile);
      post({ type: 'report', id: msg.id, report, cleanable: false });
      return;
    }
    case 'profile': {
      const current = fileById(msg.fileId);
      current.report = applyProfile(current.base, msg.profile);
      post({ type: 'report', id: msg.id, report: current.report, cleanable: current.cleanable });
      return;
    }
    case 'render': {
      const current = fileById(msg.fileId);
      const { task, doc } = await openPdf(current.bytes);
      try {
        const page = await doc.getPage(msg.page);
        const base = page.getViewport({ scale: 1 });
        const scale = Math.min(2, msg.maxWidth / base.width);
        const { canvas, viewport } = await renderPage(page, scale, false);
        const rects = msg.boxes.map((b) => toPixelRect(viewport.transform, b));
        const bitmap = canvas.transferToImageBitmap();
        post({ type: 'rendered', id: msg.id, result: { bitmap, width: canvas.width, height: canvas.height, rects } }, [bitmap]);
      } finally {
        await task.destroy();
      }
      return;
    }
    case 'clean': {
      const current = fileById(msg.fileId);
      const type = await detectType(current.bytes);
      let out: Uint8Array;
      let fileName: string;
      let mime: string;
      if (type === 'pdf') {
        out = await cleanPdf(msg.id, current.bytes);
        fileName = cleanName(current.name, 'pdf');
        mime = 'application/pdf';
      } else if (type === 'docx' || type === 'xlsx' || type === 'pptx') {
        out =
          type === 'docx'
            ? await cleanDocx(current.bytes, { acceptTrackedChanges: msg.acceptTrackedChanges })
            : type === 'xlsx'
              ? await cleanXlsx(current.bytes)
              : await cleanPptx(current.bytes);
        // Keep .docm/.xlsm/.pptm and templates: the file type inside does not change.
        fileName = cleanName(current.name, type, KEEP_EXT[type]);
        mime = MIME[type];
      } else if (type === 'image') {
        out = cleanImage(current.bytes, await readOrientation(current.bytes));
        const kind = imageExtension(current.bytes);
        fileName = cleanName(current.name, kind?.ext ?? 'jpg', /^(jpe?g|png|webp)$/i);
        mime = kind?.mime ?? 'application/octet-stream';
      } else if (type === 'text') {
        out = new TextEncoder().encode(stripInvisible(decodeText(current.bytes) ?? ''));
        fileName = cleanName(current.name, 'txt', /^[A-Za-z0-9]{1,10}$/);
        mime = 'text/plain;charset=utf-8';
      } else {
        throw new Error('We cannot make a clean copy of this kind of file. Remove the items in the report yourself, then check it again.');
      }
      // Check the clean copy with the same rules, so the user sees what was really removed.
      post({ type: 'step', id: msg.id, label: 'Checking the clean copy again…' });
      const after = await analyzeFile(out.slice(), fileName, { pdfjs: lib });
      const check = compareAfterClean(current.base, after, msg.acceptTrackedChanges);
      const buf = toArrayBuffer(out);
      post({ type: 'cleaned', id: msg.id, result: { bytes: buf, fileName, mime, check } }, [buf]);
      return;
    }
    case 'report-pdf': {
      const current = fileById(msg.fileId);
      const buf = toArrayBuffer(await buildReportPdf(current.report));
      post({ type: 'report-pdf', id: msg.id, bytes: buf }, [buf]);
      return;
    }
  }
}

self.addEventListener('message', (e: MessageEvent<WorkerRequest>) => {
  const msg = e.data;
  handle(msg).catch((err: unknown) => {
    const id = 'id' in msg ? msg.id : -1;
    post({ type: 'error', id, message: err instanceof Error ? err.message : 'Something went wrong.' });
  });
});
