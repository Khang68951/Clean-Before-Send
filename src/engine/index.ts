import JSZip from 'jszip';
import { decodeText, sniffKind } from './detect';
import { analyzeDocx } from './docx/analyze';
import { analyzeImage } from './image/analyze';
import { analyzePdf, type PdfjsLike } from './pdf/analyze';
import { analyzePptx } from './pptx/analyze';
import { analyzeText } from './text/analyze';
import { analyzeXlsx } from './xlsx/analyze';
import { analyzeVideo } from './video/analyze';
import { bytesSource } from './video/source';
import type { Report } from './types';

export type SupportedType = 'pdf' | 'docx' | 'xlsx' | 'pptx' | 'image' | 'video' | 'text';

export interface EngineDeps {
  pdfjs: PdfjsLike;
}

/** Find what kind of file this is from its bytes, looking inside zip containers. */
export async function detectType(bytes: Uint8Array): Promise<SupportedType | null> {
  const kind = sniffKind(bytes);
  if (kind === 'pdf') return 'pdf';
  if (kind === 'video') return 'video';
  if (kind === 'jpeg' || kind === 'png' || kind === 'webp' || kind === 'heic') return 'image';
  if (kind === 'zip') {
    try {
      const zip = await JSZip.loadAsync(bytes);
      if (zip.file('word/document.xml')) return 'docx';
      if (zip.file('xl/workbook.xml')) return 'xlsx';
      if (zip.file('ppt/presentation.xml')) return 'pptx';
    } catch {
      return null;
    }
    return null;
  }
  return decodeText(bytes) !== null ? 'text' : null;
}

export const SUPPORTED_TEXT = 'PDF, Word, Excel, PowerPoint, pictures (JPEG, PNG, WebP, HEIC), videos (MP4, MOV) and text files';

export function unsupportedReport(fileName: string): Report {
  return {
    fileName,
    fileType: 'unknown',
    findings: [
      {
        id: 'file.unsupported',
        severity: 'info',
        title: 'We cannot check this kind of file yet',
        explanation: `Right now we check ${SUPPORTED_TEXT}. Nothing in this file was checked.`,
        fixable: false,
      },
    ],
    checkedAt: new Date().toISOString(),
    notChecked: ['Everything inside the file'],
  };
}

export async function analyzeFile(bytes: Uint8Array, fileName: string, deps: EngineDeps): Promise<Report> {
  switch (await detectType(bytes)) {
    case 'pdf': return analyzePdf(deps.pdfjs, bytes, fileName);
    case 'docx': return analyzeDocx(bytes, fileName);
    case 'xlsx': return analyzeXlsx(bytes, fileName);
    case 'pptx': return analyzePptx(bytes, fileName);
    case 'image': return analyzeImage(bytes, fileName);
    case 'video': return analyzeVideo(bytesSource(bytes), fileName);
    case 'text': return analyzeText(decodeText(bytes) ?? '', fileName);
    default: return unsupportedReport(fileName);
  }
}
