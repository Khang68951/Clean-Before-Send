import { PDFDocument } from 'pdf-lib';

export interface RasterPage {
  /** JPEG bytes of the rendered page. */
  jpeg: Uint8Array;
  /** Page size in PDF points. */
  widthPt: number;
  heightPt: number;
}

/**
 * Build a new PDF from page pictures, like printing and scanning.
 * Nothing from the old file survives: no text layer, metadata, comments,
 * attachments, layers, scripts or old versions.
 */
export async function buildImagePdf(pages: RasterPage[]): Promise<Uint8Array> {
  const doc = await PDFDocument.create({ updateMetadata: false });
  for (const p of pages) {
    const img = await doc.embedJpg(p.jpeg);
    const page = doc.addPage([p.widthPt, p.heightPt]);
    page.drawImage(img, { x: 0, y: 0, width: p.widthPt, height: p.heightPt });
  }
  return doc.save({ useObjectStreams: true });
}
