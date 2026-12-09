import JSZip from 'jszip';
import { sniffKind } from './detect';
import { analyzeDocx } from './docx/analyze';
import { analyzePdf, type PdfjsLike } from './pdf/analyze';
import type { Report } from './types';

export type SupportedType = 'pdf' | 'docx';

export interface EngineDeps {
  pdfjs: PdfjsLike;
}

/** Find what kind of file this is, looking inside zip containers. */
export async function detectType(bytes: Uint8Array): Promise<SupportedType | null> {
  const kind = sniffKind(bytes);
  if (kind === 'pdf') return 'pdf';
  if (kind === 'zip') {
    try {
      const zip = await JSZip.loadAsync(bytes);
      if (zip.file('word/document.xml')) return 'docx';
    } catch {
      return null;
    }
  }
  return null;
}

export function unsupportedReport(fileName: string): Report {
  return {
    fileName,
    fileType: 'unknown',
    findings: [
      {
        id: 'file.unsupported',
        severity: 'info',
        title: 'We cannot check this kind of file yet',
        explanation: 'Right now we check PDF and Word (.docx) files. Nothing in this file was checked.',
        fixable: false,
      },
    ],
    checkedAt: new Date().toISOString(),
    notChecked: ['Everything inside the file'],
  };
}

export async function analyzeFile(bytes: Uint8Array, fileName: string, deps: EngineDeps): Promise<Report> {
  const type = await detectType(bytes);
  if (type === 'pdf') return analyzePdf(deps.pdfjs, bytes, fileName);
  if (type === 'docx') return analyzeDocx(bytes, fileName);
  return unsupportedReport(fileName);
}
