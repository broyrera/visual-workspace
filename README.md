# Visual Workspace

A local-first editor for mindmaps, relationships, and freehand sketches on one canvas. The workspace starts with a single board named Product foundations.

## Run locally

Use Node.js 24 and npm.

```sh
npm ci
npm run dev
```

Open the URL printed by Vite. Click a branch counter to collapse or expand it. Ctrl or Command + click a node to focus its immediate neighbors. Click a relationship to edit it, or use its plus button to expand its notes. To create a relationship, choose Connect and click two nodes. Choose Draw and drag on the board for a freehand stroke. Use Select to move nodes and strokes, or Pan to move the canvas. Right-click a node, relationship, or empty canvas for editing actions. Use the Layout toolbar button to choose a scope and direction.

## Validate

```sh
npm run typecheck
npm run lint
npm test
npm run build
npx playwright install chromium
npm run test:browser
```

Set `PLAYWRIGHT_CHROMIUM_EXECUTABLE` to use a compatible system Chromium. The app stores the board in IndexedDB for the current origin and migrates existing POC boards from localStorage. See [Phase 4](docs/PHASE-4.md) for editor controls, architecture, and limitations.
