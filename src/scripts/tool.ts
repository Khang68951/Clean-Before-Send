import type { Finding, Report, Severity } from '../engine/types';
import type { RenderResult, WorkerRequest, WorkerResponse } from '../worker/protocol';

/** Distributive Omit, so each request type keeps its own fields. */
type DistributiveOmit<T, K extends keyof never> = T extends unknown ? Omit<T, K> : never;
type RequestBody = DistributiveOmit<Extract<WorkerRequest, { id: number }>, 'id'>;

const SEVERITY: { key: Severity; heading: string; tag: string }[] = [
  { key: 'high', heading: 'High risk', tag: 'High risk' },
  { key: 'medium', heading: 'Check this', tag: 'Check this' },
  { key: 'info', heading: 'Good to know', tag: 'Good to know' },
];

/** How to fix things the clean copy cannot fix. */
const FIX_HINTS: Record<string, string> = {
  'docx.hidden-text': 'To fix: in Word, turn on "Show/Hide ¶", find the hidden text and delete it.',
  'docx.white-text': 'To fix: select all text (Ctrl+A), set the font color to Automatic, then delete what you do not want.',
  'docx.tiny-text': 'To fix: select all text and look for tiny lines or dots, then delete them.',
  'docx.field-paths': 'To fix: select the field and press Ctrl+Shift+F9 to turn it into plain text.',
  'docx.embedded-files': 'To fix: delete the embedded object, or paste it as a picture instead.',
  'docx.macros': 'To fix: save the file as .docx (not .docm) in Word.',
};

function el<K extends keyof HTMLElementTagNameMap>(tag: K, props: Partial<HTMLElementTagNameMap[K]> = {}, ...children: (Node | string)[]): HTMLElementTagNameMap[K] {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}

function q<T extends HTMLElement>(root: HTMLElement, sel: string): T {
  const node = root.querySelector<T>(sel);
  if (!node) throw new Error(`Missing ${sel}`);
  return node;
}

function download(bytes: ArrayBuffer, fileName: string, mime: string): void {
  const url = URL.createObjectURL(new Blob([bytes], { type: mime }));
  const a = el('a', { href: url, download: fileName });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

function whenIdle(fn: () => void): void {
  const start = () => ('requestIdleCallback' in window ? requestIdleCallback(fn, { timeout: 3000 }) : setTimeout(fn, 500));
  if (document.readyState === 'complete') start();
  else window.addEventListener('load', start, { once: true });
}

export function startTool(root: HTMLElement): void {
  const input = q<HTMLInputElement>(root, '[data-input]');
  const drop = q<HTMLElement>(root, '[data-drop]');
  const busy = q<HTMLElement>(root, '[data-busy]');
  const busyLabel = q<HTMLElement>(root, '[data-busy-label]');
  const progress = q<HTMLProgressElement>(root, '[data-progress]');
  const errorBox = q<HTMLElement>(root, '[data-error]');
  const reportBox = q<HTMLElement>(root, '[data-report]');
  const summary = q<HTMLElement>(root, '[data-summary]');
  const groups = q<HTMLElement>(root, '[data-groups]');
  const notChecked = q<HTMLElement>(root, '[data-not-checked]');
  const changesChoice = q<HTMLFieldSetElement>(root, '[data-changes-choice]');
  const cleanNote = q<HTMLElement>(root, '[data-clean-note]');
  const cleanBtn = q<HTMLButtonElement>(root, '[data-clean]');
  const reportBtn = q<HTMLButtonElement>(root, '[data-report-pdf]');
  const resetBtn = q<HTMLButtonElement>(root, '[data-reset]');
  const done = q<HTMLElement>(root, '[data-done]');
  const live = q<HTMLElement>(root, '[data-live]');

  let worker: Worker | null = null;
  let nextId = 1;
  const pending = new Map<number, { resolve: (m: WorkerResponse) => void; reject: (e: Error) => void; onProgress?: (d: number, t: number) => void }>();
  let report: Report | null = null;

  function getWorker(): Worker {
    if (worker) return worker;
    worker = new Worker(new URL('../worker/engine.worker.ts', import.meta.url), { type: 'module', name: 'pre-send-check' });
    worker.addEventListener('message', (e: MessageEvent<WorkerResponse>) => {
      const msg = e.data;
      if (msg.type === 'ready') {
        root.dataset.ready = 'true';
        return;
      }
      const p = pending.get(msg.id);
      if (!p) return;
      if (msg.type === 'progress') {
        p.onProgress?.(msg.done, msg.total);
        return;
      }
      pending.delete(msg.id);
      if (msg.type === 'error') p.reject(new Error(msg.message));
      else p.resolve(msg);
    });
    worker.addEventListener('error', () => {
      for (const p of pending.values()) p.reject(new Error('The checker stopped working. Reload the page and try again.'));
      pending.clear();
      worker = null;
    });
    return worker;
  }

  function request(msg: RequestBody, transfer: Transferable[] = [], onProgress?: (d: number, t: number) => void): Promise<WorkerResponse> {
    const id = nextId++;
    return new Promise((resolve, reject) => {
      pending.set(id, { resolve, reject, onProgress });
      getWorker().postMessage({ ...msg, id } as WorkerRequest, transfer);
    });
  }

  // Load the checker early, after the page is idle, so it also works if the network drops.
  whenIdle(() => getWorker().postMessage({ type: 'warmup' } satisfies WorkerRequest));

  function setBusy(text: string | null): void {
    busy.hidden = text === null;
    if (text !== null) {
      busyLabel.textContent = text;
      progress.removeAttribute('value');
    }
  }

  function showError(message: string): void {
    errorBox.textContent = message;
    errorBox.hidden = false;
  }

  function resetView(): void {
    report = null;
    reportBox.hidden = true;
    errorBox.hidden = true;
    done.hidden = true;
    groups.replaceChildren();
    notChecked.replaceChildren();
    root.dataset.state = 'idle';
  }

  async function handleFile(file: File): Promise<void> {
    resetView();
    root.dataset.state = 'checking';
    setBusy(`Checking ${file.name}…`);
    try {
      const bytes = await file.arrayBuffer();
      const res = await request({ type: 'analyze', name: file.name, bytes }, [bytes]);
      if (res.type !== 'report') throw new Error('Unexpected reply');
      report = res.report;
      renderReport(res.report);
      root.dataset.state = 'report';
    } catch (err) {
      root.dataset.state = 'idle';
      showError(err instanceof Error ? err.message : 'Something went wrong.');
    } finally {
      setBusy(null);
    }
  }

  function renderReport(r: Report): void {
    const counts = SEVERITY.map((s) => ({ ...s, n: r.findings.filter((f) => f.severity === s.key).length }));
    const total = r.findings.length;
    if (r.fileType === 'unknown') {
      summary.textContent = 'We cannot check this kind of file yet.';
    } else if (total === 0) {
      summary.textContent = 'We found nothing in the checks we ran. See the list below of what we did not check.';
    } else {
      summary.textContent = `We found ${counts.filter((c) => c.n > 0).map((c) => `${c.n} ${c.heading.toLowerCase()}`).join(', ')}.`;
    }

    for (const s of counts) {
      if (s.n === 0) continue;
      const list = el('ul', { className: 'findings' });
      for (const f of r.findings.filter((x) => x.severity === s.key)) list.append(renderFinding(f));
      groups.append(el('div', { className: 'group' }, el('h3', {}, `${s.heading} (${s.n})`), list));
    }

    for (const item of r.notChecked) notChecked.append(el('li', {}, item));

    const canClean = r.fileType === 'pdf' || r.fileType === 'docx';
    cleanBtn.hidden = !canClean;
    reportBtn.hidden = r.fileType === 'unknown';
    changesChoice.hidden = !r.findings.some((f) => f.id === 'docx.tracked-changes');
    cleanNote.hidden = r.fileType !== 'pdf';
    cleanNote.textContent =
      r.fileType === 'pdf'
        ? 'The clean copy is a picture of each page, like a printed and scanned copy. You will not be able to select or search its text.'
        : '';

    reportBox.hidden = false;
    reportBox.focus();
    live.textContent = summary.textContent;
  }

  function renderFinding(f: Finding): HTMLLIElement {
    const tag = SEVERITY.find((s) => s.key === f.severity)?.tag ?? '';
    const item = el(
      'li',
      { className: 'finding' },
      el('span', { className: `tag tag-${f.severity}` }, tag),
      el('h4', { className: 'finding-title' }, f.title),
      el('p', {}, f.explanation),
    );
    item.dataset.severity = f.severity;
    item.dataset.id = f.id;
    const where = [f.location?.page ? `Page ${f.location.page}` : '', f.location?.sheet ? `Sheet ${f.location.sheet}` : ''].filter(Boolean).join(' · ');
    if (where) item.append(el('p', { className: 'meta' }, `Where: ${where}`));
    if (f.evidence) item.append(el('p', { className: 'meta' }, 'Found: ', el('span', { className: 'evidence' }, f.evidence)));
    if (f.id === 'docx.tracked-changes') item.append(el('p', { className: 'meta fix' }, 'The clean copy removes these only if you choose "Accept all and clean" below.'));
    else if (f.fixable) item.append(el('p', { className: 'meta fix' }, 'The clean copy fixes this.'));
    else if (FIX_HINTS[f.id]) item.append(el('p', { className: 'fix' }, FIX_HINTS[f.id] ?? ''));

    const page = f.location?.page;
    const bbox = f.location?.bbox;
    if (report?.fileType === 'pdf' && page && bbox) {
      const details = el('details', {}, el('summary', {}, `Show where on page ${page}`));
      details.addEventListener('toggle', () => {
        if (!details.open || details.dataset.loaded) return;
        details.dataset.loaded = 'true';
        void showOnPage(details, page, bbox);
      });
      item.append(details);
    }
    return item;
  }

  async function showOnPage(container: HTMLElement, page: number, bbox: [number, number, number, number]): Promise<void> {
    const status = el('p', { className: 'meta' }, 'Drawing the page…');
    container.append(status);
    try {
      const maxWidth = Math.min(900, Math.max(320, container.clientWidth)) * Math.min(2, devicePixelRatio || 1);
      const res = await request({ type: 'render', page, boxes: [bbox], maxWidth });
      if (res.type !== 'rendered') throw new Error('Unexpected reply');
      const { bitmap, width, height, rects }: RenderResult = res.result;
      const canvas = el('canvas', { className: 'page-view', width, height });
      canvas.setAttribute('role', 'img');
      canvas.setAttribute('aria-label', `Page ${page}. The problem area is outlined in red.`);
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.drawImage(bitmap, 0, 0);
        ctx.lineWidth = Math.max(3, width / 200);
        ctx.strokeStyle = '#d00000';
        for (const [x, y, w, h] of rects) ctx.strokeRect(x - 4, y - 4, w + 8, h + 8);
      }
      bitmap.close();
      status.replaceWith(canvas);
    } catch (err) {
      status.textContent = err instanceof Error ? `Could not draw the page: ${err.message}` : 'Could not draw the page.';
    }
  }

  cleanBtn.addEventListener('click', async () => {
    if (!report) return;
    const accept = (root.querySelector<HTMLInputElement>('input[name="changes"]:checked')?.value ?? 'keep') === 'accept';
    cleanBtn.disabled = true;
    done.hidden = true;
    setBusy('Making a clean copy…');
    try {
      const res = await request({ type: 'clean', acceptTrackedChanges: accept }, [], (d, t) => {
        progress.max = t;
        progress.value = d;
        busyLabel.textContent = `Making a clean copy: page ${d} of ${t}`;
      });
      if (res.type !== 'cleaned') throw new Error('Unexpected reply');
      download(res.result.bytes, res.result.fileName, res.result.mime);
      done.textContent = `Saved ${res.result.fileName}. Check it again before you send it.`;
      done.hidden = false;
      live.textContent = done.textContent;
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Could not make a clean copy.');
    } finally {
      setBusy(null);
      cleanBtn.disabled = false;
    }
  });

  reportBtn.addEventListener('click', async () => {
    if (!report) return;
    reportBtn.disabled = true;
    try {
      const res = await request({ type: 'report-pdf' });
      if (res.type !== 'report-pdf') throw new Error('Unexpected reply');
      const base = report.fileName.replace(/\.[^.]+$/, '') || 'file';
      download(res.bytes, `${base}-report.pdf`, 'application/pdf');
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Could not make the report.');
    } finally {
      reportBtn.disabled = false;
    }
  });

  resetBtn.addEventListener('click', () => {
    resetView();
    input.value = '';
    input.focus();
  });

  input.addEventListener('change', () => {
    const file = input.files?.[0];
    if (file) void handleFile(file);
  });

  // Drag and drop. Also stop the browser from opening a file dropped anywhere else on the page.
  const hasFiles = (e: DragEvent) => !!e.dataTransfer && [...e.dataTransfer.types].includes('Files');
  window.addEventListener('dragover', (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    drop.toggleAttribute('data-over', drop.contains(e.target as Node));
  });
  window.addEventListener('dragleave', (e) => {
    if (e.relatedTarget === null) drop.removeAttribute('data-over');
  });
  window.addEventListener('drop', (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    drop.removeAttribute('data-over');
    const file = e.dataTransfer?.files[0];
    if (file) void handleFile(file);
  });
}
