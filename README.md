# Visual Workspace

A local-first visual thinking canvas for mindmaps, general diagram shapes, text, sticky notes, lines, icons, visual containers, semantic relationships, and freehand sketches. The workspace starts with a single board named Product foundations.

## Run locally

Use Node.js 24 and npm.

```sh
npm ci
npm run dev
```

Open the URL printed by Vite. Click a branch counter to collapse or expand it. Ctrl or Command + click an entity to focus its immediate neighbors. Use the bottom toolbar to add shapes (rectangle, rounded rectangle, ellipse, diamond, cylinder), standalone text, sticky notes, lines/arrows, icons, visual containers (`Frame`), mindmap nodes, freehand ink (`Draw`), or semantic relationships (`Connect`). Select a primitive or relationship to customize properties, presets, start/end markers, stroke patterns, and multi-role labels in the inspector, or use corner and endpoint handles to resize directly on the canvas. Right-click items or empty canvas for context actions. Use `Layout` for scoped hierarchy layout and `Import / Export` for JSON document/exchange import, incremental patch review, lossless backup export, and scoped context export.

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

Set `PLAYWRIGHT_CHROMIUM_EXECUTABLE` to use a compatible system Chromium. The app stores the board and its persistent document identity in IndexedDB (`Board` v3 with automatic v1/v2 migration) and migrates legacy POC boards from `localStorage`. See [Roadmap](docs/ROADMAP.md), [Phase 4](docs/PHASE-4.md), [Phase 7.1](docs/PHASE-7.1.md), [Phase 7.2](docs/PHASE-7.2.md), and [Phase 5.1](docs/PHASE-5.1.md) for editor controls, command/patch contracts, and limitations.
