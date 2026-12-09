import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from 'pdf-lib';
import { whereText } from '../where';
import type { Report, Severity } from '../types';

const SEVERITY_LABEL: Record<Severity, string> = { high: 'High risk', medium: 'Check this', info: 'Good to know' };
const SEVERITY_ORDER: Severity[] = ['high', 'medium', 'info'];

const PAGE: [number, number] = [612, 792];
const MARGIN = 56;
const WIDTH = PAGE[0] - MARGIN * 2;

/** Replace characters the standard PDF fonts cannot draw. */
function safeText(font: PDFFont, s: string): string {
  const ok = new Set(font.getCharacterSet());
  return [...s].map((ch) => (ok.has(ch.codePointAt(0) ?? 0) ? ch : '?')).join('');
}

function wrap(font: PDFFont, size: number, text: string, width: number): string[] {
  const lines: string[] = [];
  for (const para of text.split('\n')) {
    let line = '';
    for (const word of para.split(/\s+/)) {
      const next = line ? `${line} ${word}` : word;
      if (font.widthOfTextAtSize(next, size) <= width || !line) {
        line = next;
      } else {
        lines.push(line);
        line = word;
      }
    }
    lines.push(line);
  }
  return lines;
}

/** A plain, printable summary of the report. Contains no full sensitive values (evidence is already masked). */
export async function buildReportPdf(report: Report): Promise<Uint8Array> {
  const doc = await PDFDocument.create({ updateMetadata: false });
  const regular = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);

  let page: PDFPage = doc.addPage(PAGE);
  let y = PAGE[1] - MARGIN;

  const write = (text: string, opts: { font?: PDFFont; size?: number; color?: [number, number, number]; indent?: number; gap?: number } = {}) => {
    const font = opts.font ?? regular;
    const size = opts.size ?? 10;
    const indent = opts.indent ?? 0;
    for (const line of wrap(font, size, safeText(font, text), WIDTH - indent)) {
      if (y < MARGIN + size) {
        page = doc.addPage(PAGE);
        y = PAGE[1] - MARGIN;
      }
      page.drawText(line, { x: MARGIN + indent, y: y - size, size, font, color: rgb(...(opts.color ?? [0.1, 0.1, 0.1])) });
      y -= size * 1.35;
    }
    y -= opts.gap ?? 0;
  };

  write('Clean Before Send report', { font: bold, size: 18, gap: 6 });
  write(`File: ${report.fileName}`);
  write(`Checked: ${new Date(report.checkedAt).toUTCString()}`, { gap: report.profile ? 0 : 10 });
  if (report.profile) write(`Checked for: ${report.profile}`, { gap: 10 });

  const counts = SEVERITY_ORDER.map((s) => `${report.findings.filter((f) => f.severity === s).length} ${SEVERITY_LABEL[s].toLowerCase()}`);
  write(report.findings.length === 0 ? 'We found nothing in the checks listed below.' : `Found: ${counts.join(', ')}.`, { font: bold, size: 11, gap: 10 });

  for (const sev of SEVERITY_ORDER) {
    const list = report.findings.filter((f) => f.severity === sev);
    if (list.length === 0) continue;
    write(SEVERITY_LABEL[sev], { font: bold, size: 13, gap: 4 });
    for (const f of list) {
      write(f.title, { font: bold, size: 11 });
      write(f.explanation, { indent: 10 });
      const where = whereText(f.location);
      if (where) write(`Where: ${where}`, { indent: 10, color: [0.35, 0.35, 0.35] });
      if (f.evidence) write(`Found: ${f.evidence}`, { indent: 10, color: [0.35, 0.35, 0.35] });
      y -= 6;
    }
    y -= 6;
  }

  write('What we did not check', { font: bold, size: 13, gap: 4 });
  for (const item of report.notChecked) write(`- ${item}`, { indent: 10 });
  y -= 10;
  write('This report helps you check a file. It cannot promise that a file is 100% safe. Read the file yourself before you send it.', {
    size: 9,
    color: [0.35, 0.35, 0.35],
  });

  return doc.save();
}
