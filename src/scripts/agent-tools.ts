// WebMCP tools: let AI agents in the browser (Chrome's built-in agent, extensions)
// use the checker. Registered only when the browser supports WebMCP; other browsers
// never see this code do anything.
//
// Everything still runs on this device. Agents cannot hand us a file: they can
// check text, read the report of a file the user dropped in, and change the
// destination profile. Results contain the same masked snippets as the page.

import { PROFILES, profileById, type ProfileId } from '../engine/profiles';
import { MAX_SCAN_CHARS } from '../engine/text/scan';
import type { Report, Severity } from '../engine/types';
import { whereText } from '../engine/where';

const DESTINATIONS = PROFILES.map((p) => p.id) as [ProfileId, ...ProfileId[]];

const DESTINATION_SCHEMA = {
  type: 'string',
  enum: DESTINATIONS,
  description: `Where the user is sending the content. It changes which findings count as high risk. ${PROFILES.map((p) => `"${p.id}": ${p.label}.`).join(' ')}`,
} as const;

export interface AgentFinding {
  id: string;
  severity: Severity;
  title: string;
  explanation: string;
  where?: string;
  /** Masked: never the full sensitive value. */
  evidence?: string;
}

export interface AgentReport {
  fileType: string;
  checkedFor: string;
  counts: Record<Severity, number>;
  findings: AgentFinding[];
  notChecked: string[];
  reminder: string;
}

const REMINDER = 'This check cannot promise the content is 100% safe. The user should still read it before sending.';

/** Turns a report into the plain, masked shape agents receive. */
export function summarizeReport(report: Report): AgentReport {
  const counts: Record<Severity, number> = { high: 0, medium: 0, info: 0 };
  for (const f of report.findings) counts[f.severity]++;
  return {
    fileType: report.fileType,
    checkedFor: report.profile ?? profileById('general').label,
    counts,
    findings: report.findings.map((f) => {
      const where = f.location ? whereText(f.location) : '';
      return {
        id: f.id,
        severity: f.severity,
        title: f.title,
        explanation: f.explanation,
        ...(where ? { where } : {}),
        ...(f.evidence ? { evidence: f.evidence } : {}),
      };
    }),
    notChecked: report.notChecked,
    reminder: REMINDER,
  };
}

/** Returns the destination id, or null if the value is not one we know. */
export function parseDestination(value: unknown): ProfileId | null {
  if (value === undefined || value === null || value === '') return 'general';
  return typeof value === 'string' && (DESTINATIONS as string[]).includes(value) ? (value as ProfileId) : null;
}

const REPORT_SCHEMA = {
  anyOf: [
    {
      type: 'object',
      properties: {
        fileType: { type: 'string' },
        checkedFor: { type: 'string', description: 'The destination the severities were set for.' },
        counts: {
          type: 'object',
          properties: { high: { type: 'number' }, medium: { type: 'number' }, info: { type: 'number' } },
        },
        findings: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              id: { type: 'string' },
              severity: { type: 'string', enum: ['high', 'medium', 'info'] },
              title: { type: 'string' },
              explanation: { type: 'string' },
              where: { type: 'string' },
              evidence: { type: 'string', description: 'A masked snippet. The full value is never returned.' },
            },
            required: ['id', 'severity', 'title', 'explanation'],
          },
        },
        notChecked: { type: 'array', items: { type: 'string' }, description: 'Kinds of leaks this check does not look for. Tell the user about them.' },
        reminder: { type: 'string' },
      },
      required: ['fileType', 'checkedFor', 'counts', 'findings', 'notChecked', 'reminder'],
    },
    { type: 'object', properties: { error: { type: 'string' } }, required: ['error'] },
  ],
} as const;

export interface AgentToolHost {
  /** Checks text in the worker without replacing the file the user is looking at. */
  scanText(text: string, destination: ProfileId, signal: AbortSignal): Promise<Report>;
  /** The report on screen, or null if the user has not checked a file yet. */
  currentReport(): Report | null;
  /** Sets the destination on the page and re-rates the report on screen, if any. */
  setDestination(destination: ProfileId): Promise<Report | null>;
}

const errorText = (err: unknown) => (err instanceof Error ? err.message : 'Something went wrong.');

/** Registers the tools if the browser supports WebMCP. Returns a function that removes them. */
export function registerAgentTools(host: AgentToolHost): () => void {
  const context = document.modelContext;
  if (!context) return () => {};
  const controller = new AbortController();
  const options = { signal: controller.signal };

  const registered = Promise.allSettled([
    context.registerTool({
      name: 'scan_text_for_secrets',
      title: 'Check text for secrets and personal data',
      description:
        'Checks text for passwords, API keys, private keys, card numbers, national ID numbers, email addresses and phone numbers before the user sends or pastes it somewhere. Runs on this device; nothing is uploaded. Use it on logs, config files, emails or anything about to be shared.',
      inputSchema: {
        type: 'object',
        properties: {
          text: { type: 'string', description: 'The text to check, exactly as the user would send it.' },
          destination: { ...DESTINATION_SCHEMA, default: 'general' },
        },
        required: ['text'],
      },
      outputSchema: REPORT_SCHEMA,
      async execute(input: Record<string, unknown>, { signal }) {
        const text = input.text;
        const destination = parseDestination(input.destination);
        if (typeof text !== 'string' || !text.trim()) return { error: 'Pass the text to check in "text".' };
        if (text.length > MAX_SCAN_CHARS) return { error: `The text is too long. Split it into parts of up to ${MAX_SCAN_CHARS} characters.` };
        if (!destination) return { error: `Unknown destination. Use one of: ${DESTINATIONS.join(', ')}.` };
        try {
          return summarizeReport(await host.scanText(text, destination, signal));
        } catch (err) {
          if (signal.aborted) throw err;
          return { error: errorText(err) };
        }
      },
      annotations: { readOnlyHint: true },
    }, options),

    context.registerTool({
      name: 'get_file_report',
      title: 'Read the report for the checked file',
      description:
        'Returns what the checker found in the file the user dropped into this page: hidden text, tracked changes, hidden sheets, photo location, metadata, secrets. Use it to explain the findings or to help the user fix them. Agents cannot pass files; the user must choose the file on the page.',
      inputSchema: { type: 'object', properties: {} },
      outputSchema: REPORT_SCHEMA,
      execute() {
        const report = host.currentReport();
        if (!report) return { error: 'No file has been checked yet. Ask the user to drop the file into the checker on this page, then call this tool again.' };
        return summarizeReport(report);
      },
      annotations: { readOnlyHint: true },
    }, options),

    context.registerTool({
      name: 'set_destination',
      title: 'Set where the file is going',
      description:
        'Sets where the user is sending the file on this page, which changes which findings count as high risk. If a file was already checked, the report on screen is updated and returned.',
      inputSchema: {
        type: 'object',
        properties: { destination: DESTINATION_SCHEMA },
        required: ['destination'],
      },
      async execute(input: Record<string, unknown>) {
        const destination = input.destination === undefined ? null : parseDestination(input.destination);
        if (!destination) return { error: `Pass a destination. Use one of: ${DESTINATIONS.join(', ')}.` };
        try {
          const report = await host.setDestination(destination);
          return {
            destination: profileById(destination).label,
            ...(report ? { report: summarizeReport(report) } : { note: 'No file has been checked yet. The setting applies to the next file the user checks.' }),
          };
        } catch (err) {
          return { error: errorText(err) };
        }
      },
    }, options),
  ]);
  context.waitForToolsUntil?.(registered);
  return () => controller.abort();
}
