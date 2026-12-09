import type { Report } from '../engine/types';

/** Messages from the page to the worker. Bytes are transferred, never copied to anywhere else. */
export type WorkerRequest =
  | { type: 'warmup' }
  | { type: 'analyze'; id: number; name: string; bytes: ArrayBuffer; profile: string }
  | { type: 'profile'; id: number; profile: string }
  /** Checks text given by an AI agent; does not replace the file the user is checking. */
  | { type: 'scan-text'; id: number; text: string; profile: string }
  | { type: 'render'; id: number; page: number; boxes: [number, number, number, number][]; maxWidth: number }
  | { type: 'clean'; id: number; acceptTrackedChanges: boolean }
  | { type: 'report-pdf'; id: number };

export interface CleanResult {
  bytes: ArrayBuffer;
  fileName: string;
  mime: string;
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
  | { type: 'report'; id: number; report: Report; cleanable: boolean }
  | { type: 'rendered'; id: number; result: RenderResult }
  | { type: 'progress'; id: number; done: number; total: number }
  | { type: 'cleaned'; id: number; result: CleanResult }
  | { type: 'report-pdf'; id: number; bytes: ArrayBuffer }
  | { type: 'error'; id: number; message: string };
