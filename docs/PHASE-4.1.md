# Phase 4.1 — Engine stabilization

## Summary

Phase 4.1 starts from GitHub main at `72c2e65`. It keeps the existing React Flow canvas and local-first board format. Projection and routing are substantially cheaper on normal benchmark boards. End-to-end interaction is also faster at 500 and 1,000 nodes, although the headless browser still misses the frame and interaction targets. A stale tab can no longer overwrite the canonical board.

## Audit and changes

| Finding | Change |
| --- | --- |
| Focus, drag, autosave status, and viewport changes could rebuild the full canvas. | Cache the committed route plan, preserve node and edge identities, and skip canvas projection for unrelated UI updates. Focus uses projected incident edges. |
| Every node counted descendants separately and every projected endpoint repeatedly walked ancestors. | Derive parent/child maps, collapsed representatives, descendant totals, and visible adjacency using iterative traversal. Keep indexes in memory and rebuild from document state when necessary. |
| Route candidates repeatedly scanned all nodes and prior labels, and the renderer recomputed the chosen route. | Spatial grid queries check nearby obstacles and preceding labels. Pass computed geometry to the renderer and update only incident routes during a coalesced animation frame while dragging. The full routing pass resumes after the gesture. |
| Manual label movement selected discrete samples. | Project onto continuous segments of the sampled path, leaving saved offsets, waypoints, and notes intact. Proxy paths never write back to the edge. Automatic obstacle avoidance remains best effort. |
| Scoped layout could place a subtree on top of another tree or drawing. | Keep the anchor and outside elements fixed. Try bounded offsets perpendicular to the layout direction and report a blocked layout if none works. Abort stale workers on board edits or interrupted layout. |
| Moves and viewport changes could issue overlapping saves. Tabs used last-writer-wins. | Debounce saves by 120 ms and serialize writes. Compare revisions inside an IndexedDB write transaction. Keep stale-tab drafts in a separate recovery store, available through the recovery download. |
| Interrupted drags could leave geometry or layout work in an ambiguous state. | Clear node drag on Escape, blur, or pointer cancellation. Escape and loss of capture discard route drafts. Temporary pan, shortcut isolation, and drawing remain on the same canvas. |

## Measurement method

Use `benchmarks/fixture.mjs`, `benchmarks/run.mjs`, and `benchmarks/history.mjs`. Seed 410 generates 100/30, 500/150, 1,000/300, and 5,000/1,500 node/relationship boards with 32-node forests, nested collapsed branches, parallel cross-tree links, manual route offsets, saved note state and ink. The direct projection probe requests a relationship note preview. Each end-to-end run uses a fresh context and a board restored at 70% zoom.

The comparable before/after runs use Vite development builds, Playwright with headless Debian Chromium 156, a 1,440 × 900 viewport, software rendering, and a cloud sandbox on AMD EPYC 9V74 with four CPUs of quota. Results are single runs. Browser interaction timings include Playwright input and two animation frames for click actions. They are useful for relative comparison and are not intrinsic event latency. Projection numbers are the mean of three calls following warm-up. Routing probes re-evaluate supplied route inputs to show the cost independent of React. Load is navigation to the first usable root selector and includes dev asset loading. Frame P95 is sampled from rAF intervals during a 24-step drag. Long tasks include startup, probes and user gestures. Heap is the CDP JavaScript heap after explicit GC and excludes raster/GPU/native memory.

The direct storage probe measures a full IndexedDB write. On the revision-aware build the probe uses the separate recovery transaction so it does not invalidate the measurement tab's board revision. It excludes the debounce window. The history benchmark runs with `node --expose-gc benchmarks/history.mjs`. Drive the browser suite from two Vite servers with `BENCH_URL=http://localhost:<port> PLAYWRIGHT_CHROMIUM_EXECUTABLE=/usr/bin/chromium node benchmarks/run.mjs`. Raw measurements are under [benchmarks/results](../benchmarks/results).

## Results

All durations below are milliseconds. Values are before → after. The application still exceeds the approximately 50 ms selection/focus, 100 ms collapse, and 16.7 ms frame targets on denser boards on this machine.

| Metric | 100 nodes | 500 nodes | 1,000 nodes |
| --- | ---: | ---: | ---: |
| First usable root | 1364 → 756 | 3190 → 1625 | 6627 → 2198 |
| Warm canvas projection | 3.1 → 0.1 | 54.9 → 0.3 | 186.7 → 0.8 |
| Focus projection | 3.0 → 0.2 | 45.9 → 0.5 | 208.9 → 1.1 |
| Full routing probe | 2.2 → 1.4 | 45.5 → 3.7 | 184.8 → 6.9 |
| Selection | 335 → 113 | 1002 → 306 | 2334 → 560 |
| Neighborhood focus | 183 → 300 | 925 → 541 | 2288 → 1056 |
| Collapse / expand | 278 / 467 → 167 / 152 | 2111 / 2096 → 642 / 514 | 5363 / 5395 → 926 / 1300 |
| Drag frame P95 | 66.7 → 33.3 | 416.7 → 116.7 | 949.9 → 283.4 |
| Zoom / 12-step pan | 276 / 246 → 70 / 257 | 2892 / 843 → 559 / 304 | 7856 / 1539 → 1107 / 1077 |
| Scoped layout | 623 → 583 | 495 → blocked | 465 → blocked |
| Full layout | 633 → 588 | 856 → 548 | 914 → 687 |
| UI undo / redo | 362 / 203 → 195 / 98 | 1583 / 1700 → 380 / 305 | 10739 / 4329 → 1244 / 896 |
| Storage write probe | 2.2 → 4.9 | 3.1 → 11.6 | 11.7 → 10.1 |
| Initial JS heap, MiB | 27.4 → 21.1 | 69.0 → 55.6 | 119.8 → 91.6 |
| Long tasks / max duration | 33 / 445 → 13 / 303 | 50 / 1288 → 48 / 588 | 86 / 3341 → 66 / 934 |

The optimized layout rejects benchmark subtree positions that hit an outside element even after checking offsets. Those two cells are correctness outcomes rather than timing improvements. Some small-board interaction samples got slower. The single-run results cannot separate variance from regressions. The end-of-session 1,000-node JS heap grew from 97.8 to 110.7 MiB even though initial heap decreased.

History retains 50 previous snapshots, sharing unmodified node objects and connection arrays. After 100 synthetic single-node moves, the incremental V8 heap samples were 61, 170, 208, and 1,569 KiB for the four sizes. Array reference slots scale with board size. Actual application heap includes rendered elements and can be much larger. Undo/redo state swaps were below the probe's 0.1 ms resolution; UI undo/redo latency includes reprojection and paint.

## Stress and viewport rendering experiment

The 5,000-node end-to-end baseline was stopped after the renderer stayed busy beyond two minutes. The optimized run reached board interactions but exceeded the 120-second deadline during the drag scenario. Neither run supplies a complete 5,000-node UI sample. A separate `benchmarks/projection-stress.mjs` run omitted the canvas DOM. It projected the same 4,065 elements and 5,407 edges in 6,577.9 → 263.4 ms on cold projection and 4,333 → 12.7 ms on a subsequent focus projection. This isolates geometry and adapter work from browser rendering.

React Flow's `onlyRenderVisibleElements` was measured on an isolated copy at 1,000 nodes. In a single sample, it lowered drag frame P95 from 283.4 to 33.3 ms and initial JS heap from 91.6 to 26.5 MiB. It also uses endpoint bounding boxes for edge visibility. A manually bent edge with both endpoints outside the viewport enters the viewport but disappears with that option enabled, so the default renderer retains those edges. This experiment is separate from shipped benchmark results.

## Regression results

TypeScript, ESLint, 15 domain/unit tests, 20 Chromium browser tests, and the production build passed. The browser suite covers a stale-tab recovery download, quota failure, blocked and stale layout, Escape-interrupted gestures, undo, collapse and proxy restoration, and label drags at 25%, 50%, 100%, and 200% zoom. A separate production smoke run captured a screenshot and Playwright trace while dragging and undoing on the 1,000-node board. Firefox and touch hardware were outside this run.

## Constraints and next steps

- No new dependency. React 19.1.1, React Flow 12.8.4, and Zustand 5.0.8 report MIT. ELK.js 0.11.0 reports EPL-2.0, Dexie 4.2.1 reports Apache-2.0, and Playwright 1.56.1 reports Apache-2.0. Zod 4.1.12, perfect-freehand 1.2.2, Vite 7.1.12, and Radix Context Menu 2.2.16 and Tooltip 1.2.8 also report MIT. The worker, Markdown trust model, and single unified canvas are retained.
- Board JSON stays version 2 and POC localStorage migration remains supported. The IndexedDB schema adds a recovery store. The browser warns while writes are pending or failed and attempts a flush when the page is hidden. An OS or browser crash can still interrupt pending writes. Cross-tab conflicts are backed up, with no automatic merge. Recovery downloads do not introduce an import workflow.
- The spatial router still uses sampled candidates. Manually placed notes and heavily overlapping nodes can obscure other parts of a board. Layout checks visible outside nodes and drawing bounds, so an expanded descendant may still need adjustment afterward.
- Address rendering/paint cost before adding dense drawing features. Profile production builds on representative hardware and evaluate visibility filtering with actual path geometry. Keep the 5,000-node dataset as a stress fixture.
