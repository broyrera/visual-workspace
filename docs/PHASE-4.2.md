# Phase 4.2 — Rendering scalability and viewport optimization

Phase 4.2 separates viewport rendering from the complete board projection. React Flow still provides the canvas transform, node interaction, pan, and zoom. A shared SVG in that viewport renders connections from their routed geometry, including connections whose endpoint cards are unmounted. The board’s persisted format and logical visibility rules are retained.

## Visibility and rendering

- **Logical visibility** comes from the hierarchy index. Collapse removes descendants from the drawable projection and produces proxy connections where applicable. Descendant counters still use the complete hierarchy.
- **Geometric visibility** uses separate spatial grids for node and edge bounds. The viewport is converted from CSS pixels to world coordinates. The retained window uses 128 px of overscan and a 56 px movement guard. A further viewport change queries the existing grids. Scene changes update their bounds. Very large entries use a separate candidate list.
- **Interaction visibility** keeps selected cards, active route or note editing, reconnect targets, and held or dragged items mounted. Focus membership and selection remain board state. The projected viewport never writes its membership to IndexedDB.
- **Edge bounds** come from the generated SVG path commands. Line segments use their bounds, while curves use control hulls with bounded subdivision. Bounds include padding for strokes and markers. Separate rectangles cover the label and expanded note. This can keep an extra route around a viewport corner, which is preferable to excluding a visible segment. Tests exercise curves, orthogonal waypoints, self-loops, proxies and detached notes with offscreen endpoints.
- **DOM composition** uses one shared SVG with marker definitions grouped by color. Card handles were removed because endpoint geometry is derived from projected card bounds. Add, sibling and reparent controls mount on interaction. The branch counter remains available. Route grips still appear when editing a connection.
- **Semantic zoom** has overview, navigation and editing levels. The central thresholds are 42% and 80% with a four-percentage-point deadband. Overview simplifies cards and suppresses most labels while keeping focused and active items readable. Small boards keep relationship labels available at low zoom. Geometry does not change with the level of detail.
- **Minimap** encodes the complete logically visible board in two SVG paths and a viewport rectangle. Offscreen cards are represented, and logically collapsed descendants remain hidden. The map follows the viewport without rebuilding the board paths on camera movement or every drag frame. It supports mouse navigation, wheel zoom, arrow keys, and a visibility toggle.
- **Scoped layout** tries the existing sideways offsets first and then bounded forward clearance in the requested direction. The root anchor and external objects keep their positions. Layout reports a collision if all placements are blocked.

## Production benchmark

The comparison uses Phase 4.1 commit `52e6455` and the Phase 4.2 production build. Both use Vite preview, deterministic seed 410, a fresh browser for each trial, and a 1440 × 900 viewport. The host was a Codex Cloud Linux VM with headless Chromium 156 on AMD EPYC 9V45, four CPUs of cgroup quota and software rendering. The runner uses two trials per normal board size and one stress trial, with a 75-second deadline per trial.

Readiness includes navigation and waiting for the root and first edge to mount. Click timings include Playwright input and two animation frames. The input-to-frame measure starts at the browser pointer event and runs through the second animation frame. It includes scheduling and rendering, so it measures a different interval from an isolated handler. Drag frame P95 comes from rAF intervals over a 24-step drag. DOM counts include the full document at the initial viewport. Heap comes from CDP after GC. Minimap comparison uses a second pan with the SVG hidden by CSS. That trial isolates some paint cost and leaves the minimap subscribed to the store. Short runs and camera timing make small differences inconclusive.

Run `npm run build`, start a Vite preview, then use `BENCH_URL=http://localhost:4193 PLAYWRIGHT_CHROMIUM_EXECUTABLE=/usr/bin/chromium BENCH_MINIMAP=1 node benchmarks/production.mjs`. Use `benchmarks/render-profile.mjs` for the separate paint and React probe. Raw per-trial results are in [benchmarks/results/phase-4.2](../benchmarks/results/phase-4.2).

Values are baseline → Phase 4.2. Each cell uses the median across completed measurements for that metric, or the single available stress sample. The 5,000-node baseline completed drag and expired during zoom, so only the measurements already captured for that trial are shown.

| Metric | 100 / 30 | 500 / 150 | 1,000 / 300 | 5,000 / 1,500 |
| --- | ---: | ---: | ---: | ---: |
| Ready, ms | 455.9 → 271.2 | 781.2 → 318.5 | 1,241.4 → 370.2 | 5,353.4 → 644.3 |
| DOM elements | 3,384 → 523 | 16,333 → 745 | 32,438 → 750 | 161,388 → 745 |
| SVG elements | 1,801 → 221 | 8,690 → 305 | 17,257 → 307 | 85,857 → 305 |
| Mounted cards and strokes | 83 → 34 | 409 → 50 | 815 → 50 | 4,065 → 50 |
| Mounted edge paths | 106 → 48 | 542 → 80 | 1,082 → 81 | 5,407 → 80 |
| Mounted minimap elements | 86 → 4 | 412 → 4 | 818 → 4 | 4,068 → 4 |
| JS heap at readiness, MiB | 10.5 → 5.8 | 32.5 → 7.7 | 59.6 → 9.6 | 275.6 → 26.6 |
| Select to frame, ms | 30 → 29.9 | 120.2 → 29.7 | 244.6 → 30.5 | 2,291.6 → 34 |
| Focus to frame, ms | 41.1 → 28.9 | 284.9 → 30.4 | 479.5 → 28.2 | 2,780.1 → 39.6 |
| Collapse to frame, ms | 58.9 → 30.4 | 322 → 45.1 | 454.8 → 57.0 | 2,902.2 → 200.3 |
| Expand to frame, ms | 48.3 → 29.7 | 227.8 → 31.4 | 474.2 → 45.0 | 3,132.8 → 182 |
| Drag frame P95, ms | 16.7 → 16.8 | 66.7 → 16.8 | 158.3 → 16.8 | 1,649.9 → 83.4 |
| Zoom click total, ms | 84 → 72.0 | 327.5 → 66.3 | 753.9 → 65.2 | — → 61.3 |
| 12-step pan total, ms | 276.9 → 287.1 | 765.1 → 293.7 | 1,350.7 → 266.1 | — → 1,452.6 |
| Relationship title edit total, ms | 68.2 → 50.5 | 198.5 → 51.7 | 403 → 57.5 | — → 224.3 |
| Browser layout across scenario, ms | 49.5 → 12.6 | 157.2 → 12.4 | 272.6 → 12.2 | — → 16.2 |
| Style recalculation across scenario, ms | 60.0 → 38.6 | 185.5 → 27.9 | 330.2 → 29.2 | — → 42.5 |
| Long tasks across scenario | 4.5 → 1 | 31 → 1 | 78.5 → 2.5 | — → 44 |

The next table shows nearest-rank P95 across the two normal-board trials. With two trials, this is the larger observation. This table is separate from within-drag frame P95 above.

| Metric | 100 / 30 | 500 / 150 | 1,000 / 300 |
| --- | ---: | ---: | ---: |
| Ready, ms | 545.1 → 290.9 | 816.1 → 322.3 | 1,256.5 → 387 |
| Select to frame, ms | 30 → 30.4 | 138.4 → 30.8 | 251.3 → 30.7 |
| Focus to frame, ms | 41.5 → 29.9 | 304.7 → 30.6 | 505.8 → 30.4 |
| Collapse to frame, ms | 63 → 31.4 | 343.6 → 46.1 | 523.2 → 60.3 |
| Zoom click total, ms | 103.3 → 80.3 | 337.8 → 66.5 | 962.4 → 67 |
| Pan total, ms | 298.2 → 305.4 | 779.6 → 324.2 | 1,413.9 → 279.9 |
| Relationship title edit total, ms | 87.8 → 54.3 | 212.5 → 54.2 | 420.5 → 67.1 |

In the separate 1,000-node select/focus/drag profile, aggregate Paint went from 243.5 to 31.7 ms and Layout from 181.9 to 5 ms. Component fibers flagged as rendering work went from 915,991 to 42,034. Root commits were 67 → 78. Trace sums and fiber counts are from the instrumented run.
The 5,000-node production scenario completed on Phase 4.2. Drag frame P95 was 83.4 ms and collapse reached the second frame in 200.3 ms, so that stress board still exceeds a 60 Hz frame budget and 100 ms collapse objective.
The minimap’s mounted subtree drops to four elements at every sampled size. In the 1,000-node runs, hiding it in CSS did not yield a consistent pan improvement. Because the second pan follows the first and keeps the component subscribed, that comparison is directional.

## Verification and limits

The production build, TypeScript, ESLint, 18 unit tests and 27 Chromium browser tests passed. Production browser coverage includes semantic zoom, remote minimap navigation, an auto-panning drag with a single undo, independently visible notes, and curved, orthogonal, self-loop and proxy connections with both endpoint cards unmounted. The benchmark screenshot and Playwright trace were generated from the final 1,000-node production scene.

- The benchmark draws one default viewport at a time. Zooming out to fit a dense whole board inevitably increases the number of intersecting objects. Selecting the complete board can also retain more nodes. Dense routing and whole-board rendering are still relevant load cases.
- Route visibility uses supported absolute line and Bézier commands. A future router that emits additional SVG command types needs corresponding bounds handling.
- Component work is estimated with the React 19 fiber work flag in the separate profile. It samples flagged component fibers at root commits. Flags may persist on reused fibers, so this is a relative proxy for render work. The uninstrumented benchmark does not use this probe.
- Firefox and mobile hardware were outside this test run. The production build still reports a large-chunk warning. No new dependency or renderer migration was required.
- Before Phase 5, profile overview zoom and bulk selection on representative hardware. The 5,000-node interaction results provide a practical stress reference for future drawing features.
