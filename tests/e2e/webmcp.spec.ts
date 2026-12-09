// WebMCP tools, tested with Chromium's real (experimental) API.
import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from '@playwright/test';

test.use({ launchOptions: { args: ['--enable-blink-features=WebMCP'] } });

const fixture = (name: string) => fileURLToPath(new URL(`../fixtures/${name}`, import.meta.url));

// Built at runtime so no real-looking key is stored in the repo.
const FAKE_KEY = ['AKIA', 'IOSFODNN7', 'EXAMPLE'].join('');

async function open(page: Page, path = '/'): Promise<void> {
  await page.goto(path);
  await expect(page.locator('[data-tool]')).toHaveAttribute('data-ready', 'true', { timeout: 30_000 });
}

/** Calls a registered tool the way an in-page agent would, and parses the result. */
async function callTool(page: Page, name: string, input: object): Promise<Record<string, unknown>> {
  const text = await page.evaluate(async ({ name, input }) => {
    const mc = document.modelContext;
    if (!mc) throw new Error('no modelContext');
    const tool = (await mc.getTools()).find((t) => t.name === name);
    if (!tool) throw new Error(`tool ${name} not registered`);
    return mc.executeTool(tool, input);
  }, { name, input });
  return JSON.parse(text) as Record<string, unknown>;
}

test('the three tools are registered with the right hints', async ({ page }) => {
  await open(page);
  const tools = await page.evaluate(async () => {
    const mc = document.modelContext;
    if (!mc) throw new Error('no modelContext');
    return (await mc.getTools()).map((t) => ({ name: t.name, readOnly: t.annotations?.readOnlyHint ?? false }));
  });
  expect(tools).toEqual(expect.arrayContaining([
    { name: 'scan_text_for_secrets', readOnly: true },
    { name: 'get_file_report', readOnly: true },
    { name: 'set_destination', readOnly: false },
  ]));
  expect(tools).toHaveLength(3);
});

test('scan_text_for_secrets finds a key, masks it, and leaves the page alone', async ({ page, context }) => {
  const external: string[] = [];
  context.on('request', (r) => { if (!new URL(r.url()).hostname.startsWith('localhost')) external.push(r.url()); });
  await open(page);

  const result = await callTool(page, 'scan_text_for_secrets', { text: `aws_access_key_id = ${FAKE_KEY}\n`, destination: 'ai' });
  const findings = result.findings as { id: string; severity: string; evidence?: string }[];
  const key = findings.find((f) => f.id === 'secret.api-key');
  expect(key?.severity).toBe('high');
  expect(key?.evidence).toBeTruthy();
  expect(JSON.stringify(result)).not.toContain(FAKE_KEY);
  expect(result.checkedFor).toBe('Pasting into an AI chatbot');
  expect((result.notChecked as string[]).length).toBeGreaterThan(0);

  // The user's screen did not change.
  await expect(page.locator('[data-report]')).toBeHidden();
  expect(external).toEqual([]);
});

test('scan_text_for_secrets returns readable errors for bad input', async ({ page }) => {
  await open(page);
  expect((await callTool(page, 'scan_text_for_secrets', { text: '  ' })).error).toMatch(/text/);
  expect((await callTool(page, 'scan_text_for_secrets', { text: 'hello', destination: 'moon' })).error).toMatch(/Unknown destination/);
});

test('get_file_report and set_destination work with the file the user dropped', async ({ page }) => {
  await open(page);
  expect((await callTool(page, 'get_file_report', {})).error).toMatch(/No file has been checked/);

  await page.setInputFiles('[data-input]', fixture('docx-tracked-changes.docx'));
  await expect(page.locator('[data-report]')).toBeVisible({ timeout: 60_000 });

  const report = await callTool(page, 'get_file_report', {});
  const ids = (report.findings as { id: string }[]).map((f) => f.id);
  expect(ids).toContain('docx.tracked-changes');

  // A text scan in between must not replace the report of the user's file.
  await callTool(page, 'scan_text_for_secrets', { text: 'nothing here' });
  expect(((await callTool(page, 'get_file_report', {})).findings as { id: string }[]).map((f) => f.id)).toEqual(ids);

  const set = await callTool(page, 'set_destination', { destination: 'legal' });
  expect(set.destination).toBe('Sending to opposing counsel or a court');
  expect(((set.report as { checkedFor: string }).checkedFor)).toBe('Sending to opposing counsel or a court');
  await expect(page.locator('[data-profile]')).toHaveValue('legal');
  await expect(page.locator('[data-profile-note]')).toContainText('opposing counsel');

  expect((await callTool(page, 'set_destination', {})).error).toMatch(/Pass a destination/);
});
