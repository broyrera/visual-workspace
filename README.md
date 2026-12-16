# Visual Workspace

A local-first visual thinking canvas for mindmaps, general diagram shapes, text, sticky notes, lines, icons, visual containers, semantic relationships, and freehand sketches. The workspace starts with a single board named Product foundations.

## Run locally

Use Node.js 24 and npm.

```sh
npm ci
npm run dev
```

Open the URL printed by Vite. Click a branch counter to collapse or expand it. Ctrl or Command + click an entity to focus its immediate neighbors. Use the left vertical creation rail to select, pan, add categorized shapes and annotations (`Rectangle`, `Rounded rectangle`, `Ellipse`, `Diamond`, `Cylinder`, `Text`, `Sticky`, `Frame`, `Icon`), add mindmap nodes, draw freehand ink (`Draw`), or connect primitives (`Connect`). Selecting an entity or connection opens a compact contextual toolbar for quick actions without auto-opening the full inspector; press `I`, click `Inspect properties`, or double-click text/inspector triggers to open or pin the progressive right inspector (with visual connection preset picker, independent markers/patterns/opacity, geometry, and notes). Use the bottom-left navigation dock for undo/redo, zoom controls, safe-inset fit-to-view, and minimap visibility, or use `Import / Export` in the top bar for JSON document/exchange import, incremental patch review, lossless backup export, and scoped context export.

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

Set `PLAYWRIGHT_CHROMIUM_EXECUTABLE` to use a compatible system Chromium. The app stores the board and its persistent document identity in IndexedDB (`Board` v4 with automatic v1/v2/v3 migration) and migrates legacy POC boards from `localStorage`. See [Roadmap](docs/ROADMAP.md), [Phase 4](docs/PHASE-4.md), [Phase 7.1](docs/PHASE-7.1.md), [Phase 7.2](docs/PHASE-7.2.md), [Phase 5.1](docs/PHASE-5.1.md), [Phase 5.1-R](docs/PHASE-5.1-R.md), and [Phase 5.2](docs/PHASE-5.2.md) for editor controls, command/patch contracts, composition capabilities, and limitations.
