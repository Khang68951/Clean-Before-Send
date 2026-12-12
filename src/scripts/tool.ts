import type { Finding, Report, Severity } from '../engine/types';
import { whereText } from '../engine/where';
import { profileById } from '../engine/profiles';
import { registerAgentTools } from './agent-tools';
import type { CleanResult, OutputFormat, RenderResult, WorkerRequest, WorkerResponse } from '../worker/protocol';

/** Distributive Omit, so each request type keeps its own fields. */
type DistributiveOmit<T, K extends keyof never> = T extends unknown ? Omit<T, K> : never;
type RequestBody = DistributiveOmit<Extract<WorkerRequest, { id: number }>, 'id'>;

/** Most files checked in one go. Each one stays in memory until the next batch. */
const MAX_FILES = 20;

/** One file in the current batch. report is null if the file could not be read. */
interface Checked {
  fileId: number;
  name: string;
  report: Report | null;
  cleanable: boolean;
  /** Other formats the clean copy can be saved as. */
  formats: OutputFormat[];
  error?: string;
}

function errorText(err: unknown, fallback = 'Something went wrong.'): string {
  return err instanceof Error ? err.message : fallback;
}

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
  'docx.macros': 'To fix: save the file as .docx (not .docm) in Word.',
  'xlsx.hidden-sheets': 'To fix: right-click any sheet tab, choose Unhide, and delete the sheets you do not want to send.',
  'xlsx.very-hidden-sheets': 'To fix: copy only the sheets you need into a new workbook (right-click a tab > Move or Copy > (new book)).',
  'xlsx.hidden-rows-cols': 'To fix: select all (Ctrl+A), right-click a row number and choose Unhide, do the same for columns, then delete what you do not want to send.',
  'xlsx.external-links': 'To fix: in Excel, go to Data > Edit Links and choose Break Link.',
  'xlsx.hidden-names': 'To fix: hidden names do not show in Name Manager. Copy your data and paste it as values (Paste Special > Values) into a new workbook.',
  'xlsx.named-ranges': 'To check: open Formulas > Name Manager and delete names you do not need.',
  'xlsx.pivot-cache': 'To fix: copy the pivot table, paste it as values on a new sheet, then delete the pivot table.',
  'xlsx.data-connections': 'To fix: go to Data > Queries & Connections and delete the connections.',
  'xlsx.macros': 'To fix: save the file as .xlsx (not .xlsm) in Excel.',
  'pptx.hidden-slides': 'To fix: in the slide list, right-click each hidden slide and delete it.',
  'pptx.off-slide': 'To fix: zoom out in Normal view, find the items outside the slide edges and delete them.',
  'pptx.macros': 'To fix: save the file as .pptx (not .pptm) in PowerPoint.',
};

/** Hints shared by many finding types, matched by id. */
function hintFor(id: string): string | undefined {
  if (FIX_HINTS[id]) return FIX_HINTS[id];
  if (id.endsWith('.embedded-files')) return 'To fix: delete the embedded object, or paste it as a picture instead.';
  if (id.startsWith('secret.')) return 'To fix: delete it from the file. If it is real, change it or turn it off now, because it may already be copied.';
  if (id.startsWith('text.hidden-')) return 'To fix: retype the text around it by hand. Copy and paste keeps these characters.';
  if (id === 'pii.email' || id === 'pii.phone') return 'To fix: delete the details of anyone who did not agree to share them.';
  if (id.startsWith('pii.')) return 'To fix: delete the number, or keep only the last few digits.';
  return undefined;
}

const CLEAN_NOTES: Record<string, string> = {
  pdf: 'The clean copy is a picture of each page, like a printed and scanned copy. You will not be able to select or search its text.',
  xlsx: 'The clean copy removes comments, notes and personal details. It does not unhide or delete sheets, rows or columns, so fix those yourself first.',
  pptx: 'The clean copy removes speaker notes, comments and personal details. It does not delete hidden slides.',
  image: 'The clean copy removes location, camera and other hidden details. The picture itself does not change.',
  text: 'The clean copy only removes invisible characters. Delete passwords, keys and ID numbers yourself.',
  video: 'The clean copy removes location, camera and other hidden details. The picture and sound do not change.',
};

const FORMAT_LABELS: Record<Exclude<OutputFormat, 'same'>, string> = {
  docx: 'Word (.docx), text you can edit',
  txt: 'Plain text (.txt)',
  jpg: 'JPEG picture (.jpg)',
  png: 'PNG picture (.png)',
  webp: 'WebP picture (.webp)',
};

const FORMAT_NOTES: Record<Exclude<OutputFormat, 'same'>, string> = {
  docx: 'The Word copy has only the text you can see on each page. Pictures, tables and layout are not kept. Hidden text is left out.',
  txt: 'The text copy has only the text you can see on each page. Hidden text is left out.',
  jpg: 'The new picture is drawn from what you see, so no hidden details come with it. Colors may change slightly.',
  png: 'The new picture is drawn from what you see, so no hidden details come with it. The file may be much bigger.',
  webp: 'The new picture is drawn from what you see, so no hidden details come with it. Colors may change slightly.',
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

function download(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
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
  const reportHeading = q<HTMLElement>(root, '[data-report-heading]');
  const filesBox = q<HTMLElement>(root, '[data-files]');
  const filesNote = q<HTMLElement>(root, '[data-files-note]');
  const fileList = q<HTMLElement>(root, '[data-file-list]');
  const summary = q<HTMLElement>(root, '[data-summary]');
  const groups = q<HTMLElement>(root, '[data-groups]');
  const notChecked = q<HTMLElement>(root, '[data-not-checked]');
  const changesChoice = q<HTMLFieldSetElement>(root, '[data-changes-choice]');
  const cleanNote = q<HTMLElement>(root, '[data-clean-note]');
  const formatChoice = q<HTMLElement>(root, '[data-format-choice]');
  const formatSelect = q<HTMLSelectElement>(root, '[data-format]');
  const cleanBtn = q<HTMLButtonElement>(root, '[data-clean]');
  const reportBtn = q<HTMLButtonElement>(root, '[data-report-pdf]');
  const resetBtn = q<HTMLButtonElement>(root, '[data-reset]');
  const done = q<HTMLElement>(root, '[data-done]');
  const live = q<HTMLElement>(root, '[data-live]');
  const profileSelect = q<HTMLSelectElement>(root, '[data-profile]');
  const profileHelp = q<HTMLElement>(root, '[data-profile-help]');
  const profileNote = q<HTMLElement>(root, '[data-profile-note]');

  let worker: Worker | null = null;
  let nextId = 1;
  type Update = Extract<WorkerResponse, { type: 'progress' | 'step' }>;
  const pending = new Map<number, { resolve: (m: WorkerResponse) => void; reject: (e: Error) => void; onUpdate?: (m: Update) => void }>();
  let nextFileId = 1;
  let batch: Checked[] = [];
  /** The file whose report is shown. report and cleanable mirror it. */
  let selected: Checked | null = null;
  let report: Report | null = null;
  let cleanable = false;

  function getWorker(): Worker {
    if (worker) return worker;
    worker = new Worker(new URL('../worker/engine.worker.ts', import.meta.url), { type: 'module', name: 'clean-before-send' });
    worker.addEventListener('message', (e: MessageEvent<WorkerResponse>) => {
      const msg = e.data;
      if (msg.type === 'ready') {
        root.dataset.ready = 'true';
        return;
      }
      const p = pending.get(msg.id);
      if (!p) return;
      if (msg.type === 'progress' || msg.type === 'step') {
        p.onUpdate?.(msg);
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

  function request(msg: RequestBody, transfer: Transferable[] = [], onUpdate?: (m: Update) => void): Promise<WorkerResponse> {
    const id = nextId++;
    return new Promise((resolve, reject) => {
      pending.set(id, { resolve, reject, onUpdate });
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
    batch = [];
    selected = null;
    report = null;
    filesBox.hidden = true;
    fileList.replaceChildren();
    reportBox.hidden = true;
    errorBox.hidden = true;
    done.hidden = true;
    groups.replaceChildren();
    notChecked.replaceChildren();
    root.dataset.state = 'idle';
  }

  /** Check every file, one after another, in the worker. Files beyond MAX_FILES are left out (and we say so). */
  async function handleFiles(list: File[]): Promise<void> {
    if (list.length === 0) return;
    resetView();
    getWorker().postMessage({ type: 'forget' } satisfies WorkerRequest);
    const chosen = list.slice(0, MAX_FILES);
    root.dataset.state = 'checking';
    try {
      for (const [i, file] of chosen.entries()) {
        setBusy(chosen.length > 1 ? `Checking file ${i + 1} of ${chosen.length}: ${file.name}…` : `Checking ${file.name}…`);
        const fileId = nextFileId++;
        try {
          // The File itself goes to the worker (no copy); big videos are read there piece by piece.
          const res = await request({ type: 'analyze', fileId, name: file.name, file, profile: profileSelect.value });
          if (res.type !== 'report') throw new Error('Unexpected reply');
          batch.push({ fileId, name: file.name, report: res.report, cleanable: res.cleanable, formats: res.formats });
        } catch (err) {
          batch.push({ fileId, name: file.name, report: null, cleanable: false, formats: [], error: errorText(err) });
        }
      }
    } finally {
      setBusy(null);
    }

    const first = batch[0];
    if (batch.length === 1 && first?.error) {
      root.dataset.state = 'idle';
      showError(first.error);
      return;
    }
    root.dataset.state = 'report';
    if (batch.length > 1) {
      filesNote.textContent = list.length > MAX_FILES ? `We checked the first ${MAX_FILES} files. Drop the other ${list.length - MAX_FILES} in a second batch.` : '';
      filesNote.hidden = !filesNote.textContent;
      filesBox.hidden = false;
      renderFileList();
    }
    if (first) select(first, batch.length === 1);
    if (batch.length > 1) {
      filesBox.focus();
      live.textContent = `Checked ${batch.length} files. ${batch.filter((c) => c.report && c.report.findings.length > 0).length} have findings.`;
    }
  }

  /** Show one file's report (or its error) below the file list. */
  function select(c: Checked, moveFocus: boolean): void {
    selected = c;
    report = c.report;
    cleanable = c.cleanable;
    errorBox.hidden = true;
    done.hidden = true;
    for (const b of fileList.querySelectorAll<HTMLElement>('[data-file-id]')) b.setAttribute('aria-current', String(b.dataset.fileId === String(c.fileId)));
    reportHeading.textContent = batch.length > 1 ? `Report: ${c.name}` : 'Report';
    if (!c.report) {
      reportBox.hidden = true;
      showError(`${c.name}: ${c.error ?? 'Could not check this file.'}`);
      return;
    }
    renderFormats(c);
    renderReport(c.report, moveFocus);
  }

  function summaryOf(r: Report): string {
    if (r.fileType === 'unknown') return 'We cannot check this kind of file yet.';
    const counts = SEVERITY.map((s) => ({ ...s, n: r.findings.filter((f) => f.severity === s.key).length })).filter((c) => c.n > 0);
    if (counts.length === 0) return 'We found nothing in the checks we ran. See the list below of what we did not check.';
    return `We found ${counts.map((c) => `${c.n} ${c.heading.toLowerCase()}`).join(', ')}.`;
  }

  function renderFileList(): void {
    fileList.replaceChildren(
      ...batch.map((c) => {
        const r = c.report;
        const n = r?.findings.length ?? 0;
        const short = !r ? 'Could not check' : r.fileType === 'unknown' ? 'Cannot check this type' : n === 0 ? 'Nothing found' : `${n} ${n === 1 ? 'finding' : 'findings'}`;
        const sum = el('span', { className: 'file-sum' }, short);
        sum.dataset.level = !r ? 'high' : r.findings.some((f) => f.severity === 'high') ? 'high' : 'other';
        const button = el('button', { type: 'button', className: 'file-pick' }, el('span', { className: 'file-name' }, c.name), sum);
        button.dataset.fileId = String(c.fileId);
        button.setAttribute('aria-current', String(c === selected));
        button.addEventListener('click', () => select(c, true));
        return el('li', {}, button);
      }),
    );
  }

  function renderReport(r: Report, moveFocus: boolean): void {
    groups.replaceChildren();
    notChecked.replaceChildren();
    const counts = SEVERITY.map((s) => ({ ...s, n: r.findings.filter((f) => f.severity === s.key).length }));
    summary.textContent = summaryOf(r);

    for (const s of counts) {
      if (s.n === 0) continue;
      const list = el('ul', { className: 'findings' });
      for (const f of r.findings.filter((x) => x.severity === s.key)) list.append(renderFinding(f));
      groups.append(el('div', { className: 'group' }, el('h3', {}, `${s.heading} (${s.n})`), list));
    }

    for (const item of r.notChecked) notChecked.append(el('li', {}, item));

    profileNote.hidden = !r.profile;
    profileNote.textContent = r.profile ? `Checked for: ${r.profile}. ${profileById(profileSelect.value).focus}` : '';

    cleanBtn.hidden = !cleanable;
    reportBtn.hidden = r.fileType === 'unknown';
    showCleanNote();

    reportBox.hidden = false;
    if (moveFocus) reportBox.focus();
    live.textContent = summary.textContent;
  }

  /** "Save the clean copy as": the file's own format first, then the others it can become. */
  function renderFormats(c: Checked): void {
    const ext = /\.([^.]+)$/.exec(c.name)?.[1]?.toLowerCase();
    formatSelect.replaceChildren(
      el('option', { value: 'same' }, ext ? `Same as your file (.${ext})` : 'Same as your file'),
      ...c.formats.map((f) => el('option', { value: f }, FORMAT_LABELS[f as Exclude<OutputFormat, 'same'>])),
    );
    formatChoice.hidden = !c.cleanable || c.formats.length === 0;
  }

  function chosenFormat(): OutputFormat {
    return formatChoice.hidden ? 'same' : (formatSelect.value as OutputFormat);
  }

  function showCleanNote(): void {
    const format = chosenFormat();
    cleanNote.textContent = !cleanable || !report ? '' : format === 'same' ? (CLEAN_NOTES[report.fileType] ?? '') : FORMAT_NOTES[format];
    cleanNote.hidden = !cleanNote.textContent;
    // Tracked changes only matter when the Word file stays a Word file.
    changesChoice.hidden = !report?.findings.some((f) => f.id === 'docx.tracked-changes');
  }

  formatSelect.addEventListener('change', () => {
    showCleanNote();
    done.hidden = true;
  });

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
    const where = whereText(f.location);
    if (where) item.append(el('p', { className: 'meta' }, `Where: ${where}`));
    if (f.evidence) item.append(el('p', { className: 'meta' }, 'Found: ', el('span', { className: 'evidence' }, f.evidence)));
    if (f.id === 'docx.tracked-changes') item.append(el('p', { className: 'meta fix' }, 'The clean copy removes these only if you choose "Accept all and clean" below.'));
    else if (f.fixable) item.append(el('p', { className: 'meta fix' }, 'The clean copy fixes this.'));
    else {
      const hint = hintFor(f.id);
      if (hint) item.append(el('p', { className: 'fix' }, hint));
    }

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
      if (!selected) throw new Error('No file loaded');
      const res = await request({ type: 'render', fileId: selected.fileId, page, boxes: [bbox], maxWidth });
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
    if (!report || !selected) return;
    const accept = (root.querySelector<HTMLInputElement>('input[name="changes"]:checked')?.value ?? 'keep') === 'accept';
    cleanBtn.disabled = true;
    done.hidden = true;
    setBusy('Making a clean copy…');
    try {
      const res = await request({ type: 'clean', fileId: selected.fileId, acceptTrackedChanges: accept, format: chosenFormat() }, [], (m) => {
        if (m.type === 'step') {
          setBusy(m.label);
          return;
        }
        progress.max = m.total;
        progress.value = m.done;
        busyLabel.textContent = `Making a clean copy: page ${m.done} of ${m.total}`;
      });
      if (res.type !== 'cleaned') throw new Error('Unexpected reply');
      download(res.result.blob, res.result.fileName);
      showCleanResult(res.result);
    } catch (err) {
      showError(errorText(err, 'Could not make a clean copy.'));
    } finally {
      setBusy(null);
      cleanBtn.disabled = false;
    }
  });

  /** What the second check of the clean copy found. */
  function showCleanResult({ fileName, check }: CleanResult): void {
    done.replaceChildren(el('p', { className: 'saved' }, `Saved ${fileName}.`));
    if (check.removed.length || check.stillThere.length) {
      const list = el('ul', { className: 'verify' });
      for (const t of check.removed) list.append(el('li', { className: 'ok' }, `Removed: ${t}`));
      for (const t of check.stillThere) list.append(el('li', { className: 'bad' }, `Still found: ${t}`));
      done.append(el('p', {}, 'We checked the clean copy again with the same rules:'), list);
    }
    done.append(
      el(
        'p',
        {},
        check.leftForYou > 0
          ? `${check.leftForYou} other ${check.leftForYou === 1 ? 'item is' : 'items are'} still in the copy. Fix ${check.leftForYou === 1 ? 'it' : 'them'} yourself (see the report above), then check the file again.`
          : 'The new check found nothing else. Read the file before you send it.',
      ),
    );
    done.hidden = false;
    const problems = check.stillThere.length ? ` ${check.stillThere.length} could not be removed.` : '';
    live.textContent = `Saved ${fileName}. ${check.removed.length} removed and confirmed.${problems}`;
  }

  reportBtn.addEventListener('click', async () => {
    if (!report || !selected) return;
    reportBtn.disabled = true;
    try {
      const res = await request({ type: 'report-pdf', fileId: selected.fileId });
      if (res.type !== 'report-pdf') throw new Error('Unexpected reply');
      const base = report.fileName.replace(/\.[^.]+$/, '') || 'file';
      download(new Blob([res.bytes], { type: 'application/pdf' }), `${base}-report.pdf`);
    } catch (err) {
      showError(errorText(err, 'Could not make the report.'));
    } finally {
      reportBtn.disabled = false;
    }
  });

  resetBtn.addEventListener('click', () => {
    resetView();
    input.value = '';
    input.focus();
  });

  // Pasted text is checked the same way as a text file. It stays in this page and the worker.
  const pasteInput = root.querySelector<HTMLTextAreaElement>('[data-paste-input]');
  root.querySelector<HTMLButtonElement>('[data-paste-check]')?.addEventListener('click', () => {
    const text = pasteInput?.value ?? '';
    if (!text.trim()) {
      showError('Paste some text into the box first.');
      pasteInput?.focus();
      return;
    }
    void handleFiles([new File([text], 'pasted-text.txt', { type: 'text/plain' })]);
  });

  // Changing where the file is going re-rates the findings. The file is not checked again.
  async function applyDestination(): Promise<Report | null> {
    profileHelp.textContent = profileById(profileSelect.value).focus;
    const checked = batch.filter((c) => c.report);
    if (checked.length === 0) return null;
    const replies = await Promise.all(checked.map((c) => request({ type: 'profile', fileId: c.fileId, profile: profileSelect.value })));
    replies.forEach((res, i) => {
      const c = checked[i];
      if (res.type !== 'report' || !c) throw new Error('Unexpected reply');
      c.report = res.report;
    });
    if (batch.length > 1) renderFileList();
    if (selected?.report) {
      report = selected.report;
      renderReport(selected.report, false);
    }
    return report;
  }

  profileSelect.addEventListener('change', () => {
    applyDestination().catch((err: unknown) => showError(errorText(err)));
  });

  // Tools for AI agents in the browser (WebMCP). Does nothing where it is not supported.
  registerAgentTools({
    async scanText(text, destination, signal) {
      signal.throwIfAborted();
      const res = await request({ type: 'scan-text', text, profile: destination });
      signal.throwIfAborted();
      if (res.type !== 'report') throw new Error('Unexpected reply');
      return res.report;
    },
    currentReport: () => report,
    async setDestination(destination) {
      profileSelect.value = destination;
      return applyDestination();
    },
  });

  input.addEventListener('change', () => {
    void handleFiles([...(input.files ?? [])]);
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
    void handleFiles([...(e.dataTransfer?.files ?? [])]);
  });
}
