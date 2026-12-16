# Visual Workspace

A local-first editor for mindmaps, relationships, and freehand sketches on one canvas. The workspace starts with a single board named Product foundations.

## Run locally

Use Node.js 24 and npm.

```sh
npm ci
npm run dev
```

Open the URL printed by Vite. Click a branch counter to collapse or expand it. Ctrl or Command + click a node to focus its immediate neighbors. Click a relationship to edit it, or use its plus button to expand its notes. To create a relationship, choose Connect and click two nodes. Choose Draw and drag on the board for a freehand stroke. Use Select to move nodes and strokes, or Pan to move the canvas. Right-click a node, relationship, or empty canvas for editing actions. Use the Layout toolbar button to choose a scope and direction, and Import / Export in the top bar for JSON document/exchange import, incremental patch review, lossless backup export, and scoped context export.

## Validate

```sh
npm run typecheck
npm run lint
npm run schemas:check
npm test
npm run build
npx playwright install chromium
npm run test:browser
```

Set `PLAYWRIGHT_CHROMIUM_EXECUTABLE` to use a compatible system Chromium. The app stores the board and its persistent document identity in IndexedDB for the current origin and migrates existing POC boards from localStorage. See [Roadmap](docs/ROADMAP.md), [Phase 4](docs/PHASE-4.md), [Phase 7.1](docs/PHASE-7.1.md), and [Phase 7.2](docs/PHASE-7.2.md) for editor controls, command/patch contracts, and limitations.
