# Clean Before Send

Free browser tool: drop a file, see what it leaks (hidden text, metadata, tracked changes, secrets), and download a clean copy. Everything runs in your browser. Your file never leaves your device.

## Develop

Requires Node ≥ 22.23.4.

```bash
npm install
npm run dev        # http://localhost:4321
npm run lint && npm run typecheck && npm test
npm run build && npm run test:e2e
npm run lhci       # Lighthouse CI on dist/
```

## Layout

- `src/engine/` – rule-based checks. No UI imports.
- `src/worker/` – Web Worker that runs the engine.
- `src/components/`, `src/pages/`, `src/layouts/` – UI.
- `tests/engine/` (Vitest), `tests/e2e/` (Playwright), `tests/fixtures/`.

See `PLAN.md`, `PROGRESS.md`, `DECISIONS.md`.
