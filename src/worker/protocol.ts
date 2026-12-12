import type { Report } from '../engine/types';
import type { CleanCheck } from '../engine/verify';

/** Messages from the page to the worker. Bytes are transferred, never copied to anywhere else. */
export type WorkerRequest =
  | { type: 'warmup' }
  /** Drop every file this worker holds (a new batch is starting). */
  | { type: 'forget' }
  /**
   * fileId: chosen by the page; later requests name the file they are about.
   * The File is passed by reference: videos are read piece by piece, never all at once.
   */
  | { type: 'analyze'; id: number; fileId: number; name: string; file: Blob; profile: string }
  | { type: 'profile'; id: number; fileId: number; profile: string }
  /** Checks text given by an AI agent; does not replace the file the user is checking. */
  | { type: 'scan-text'; id: number; text: string; profile: string }
  | { type: 'render'; id: number; fileId: number; page: number; boxes: [number, number, number, number][]; maxWidth: number }
  /** format: 'same', or one of the formats the report reply listed. */
  | { type: 'clean'; id: number; fileId: number; acceptTrackedChanges: boolean; format: OutputFormat }
  | { type: 'report-pdf'; id: number; fileId: number };

/** Other formats a clean copy can be saved as. */
export type OutputFormat = 'same' | 'docx' | 'txt' | 'jpg' | 'png' | 'webp';

export interface CleanResult {
  blob: Blob;
  fileName: string;
  mime: string;
  /** The clean copy, checked again with the same rules. */
  check: CleanCheck;
}

export interface RenderResult {
  bitmap: ImageBitmap;
  width: number;
  height: number;
  /** Boxes converted to pixel rectangles [x, y, w, h] on the bitmap. */
  rects: [number, number, number, number][];
}

export type WorkerResponse =
  | { type: 'ready' }
  | { type: 'report'; id: number; report: Report; cleanable: boolean; formats: OutputFormat[] }
  | { type: 'rendered'; id: number; result: RenderResult }
  | { type: 'progress'; id: number; done: number; total: number }
  /** A new step started (for example checking the clean copy again). */
  | { type: 'step'; id: number; label: string }
  | { type: 'cleaned'; id: number; result: CleanResult }
  | { type: 'report-pdf'; id: number; bytes: ArrayBuffer }
  | { type: 'error'; id: number; message: string };
