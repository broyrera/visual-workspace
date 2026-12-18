---
name: visual-workspace
description: Use Visual Workspace as a live, persistent visual reasoning medium through MCP tools. Activate when explaining concepts, architecture, processes, decisions, learning topics, or brainstorming visually on a paired local canvas or an authorized hosted document, or when incrementally refining an existing diagram.
---

# Visual Workspace — Visual Reasoning Skill

Visual Workspace is a **general-purpose, AI-editable visual thinking canvas** for continuous human–AI reasoning. Treat the live canvas as a shared medium for thinking and explaining—not merely a final diagram generator or a mindmap-only tool.

## Core Reasoning Workflow

Choose the target before editing. Use the paired local canvas for local work. For a hosted workspace or document, read the [hosted operations reference](references/hosted-operations.md) and discover the credential’s scope. If local and hosted tools are both connected and the target is ambiguous, ask which document the user means.

Follow this loop on a paired local canvas:

```text
Understand the user's objective
  → Check live canvas state (get_canvas_state)
  → Identify the explanatory structure
  → Select a visual representation
  → Decide appropriate information density
  → Construct or incrementally update the canvas (import_diagram / apply_canvas_patch)
  → Inspect diagnostics (check_canvas)
  → Make targeted improvements & focus relevant region (focus_canvas)
```

## Conversation Behavior

1. **Use the live canvas directly when connected.** Do not reply only with Markdown, Mermaid, ASCII art, or raw JSON when the user asks for a visual explanation and a canvas is paired.
2. **Explain alongside the visual.** Continue conversing naturally—summarize what you placed or changed on the canvas and highlight key insights.
3. **Never recreate the whole board on follow-ups.** When the user asks to go deeper, compare alternatives, or fix a detail:
   - Read the relevant scope with `get_canvas_context`.
   - Identify stable entity and connection IDs.
   - Apply the minimum meaningful atomic `apply_canvas_patch` (or `import_diagram` in `append` mode for a new adjacent region).
   - Preserve unrelated user work and stable IDs.
4. **Respect user ownership and revisions.**
   - Pass `expectedRevision` from `get_canvas_state` on mutations.
   - If you receive `interaction_active` or `revision_conflict`, re-read `get_canvas_state` / `get_canvas_context` and retry cleanly.
   - Never pass `confirmReplace: true` or `confirmDestructive: true` without explicit user approval.

## Selecting the Right Visual Representation

Do **not** force every topic into a mind map. Compose existing primitives to match the subject:

| Explanatory Goal | Preferred Composition |
| --- | --- |
| Hierarchical breakdown / taxonomy | Mindmap hierarchy (`kind: "mindmap"` + `hierarchy` edges) |
| Process, workflow, or branching logic | Flowchart (`shape`: `rounded-rectangle`, `diamond`, `cylinder` + directed `relation` edges) |
| Dependencies, protocols, or causality | Directed graph (`shape` / `mindmap` + semantic `relation` edges with labels) |
| System boundaries, layers, or phases | Containers (`kind: "container"`) grouping contained members (`parentId`) |
| Comparing options or trade-offs | Side-by-side containers or aligned columns with contrast connections |
| Chronological sequence or roadmap | Linear horizontal/vertical stages with sequence labels |
| Brainstorming or open exploration | Mixed sticky notes (`kind: "sticky"`), text callouts, and freeform clusters |
| Complex technical explanation | Mixed composition: containers + detailed explanatory cards + compact labels |

## Frame Grouping & Visual Feedback

- **Always wrap each new diagram or drawing inside an outer Frame (`kind: "container"`, e.g. `frame-<topic>`)** with generous padding (`>= 48 px` outer sides/bottom, `>= 80 px` top header reserve, and `>= 160 px` gaps between internal stage containers). Grouping the diagram inside a single root frame makes it easy to move, export, and capture cleanly as a bounded PNG.
- After any substantial edit (on **both** paired local canvas and hosted MCP), call `get_canvas_render` with `scope: "selection"` and `entityIds: ["frame-<topic>"]` (or `scope: "board"` for an unframed board) to capture a PNG of the frame.
- Inspect the rendered PNG visually alongside `get_canvas_context` and `check_canvas` before finishing:
  - Check for cramped gaps between boxes or containers, edge labels overlapping node borders, text touching cylinder caps or diamond edges, or feedback connectors slicing across sibling containers/nodes.
  - Route return/feedback loops cleanly outside containers in open channels (e.g. below or above all stage containers) using explicit custom ports or `manual-orthogonal` routes, never across intermediate containers.
  - Refine with targeted `apply_canvas_patch` and re-capture the frame PNG to confirm everything is clean. Use the [visual inspection reference](references/visual-inspection.md) for scopes and quality checks.

## Structured Objects

Use semantic definitions for information users and agents need to edit field by field. The supported objects include product work, documents, code, API endpoints, database tables, and reusable custom templates. Read the live schemas through `get_canvas_capabilities` before authoring them. See [Structured semantic nodes](references/semantic-nodes.md) for patch and ERD conventions.

## Information Density Rules

A node represents a **coherent idea**, not necessarily a single keyword.

- **Use visible `body` (Markdown) for essential explanations.** Do not hide core reasoning inside `notes`. Reserve `notes` for optional deeper references or caveats.
- **Mix compact and detailed nodes intentionally:**
  - Compact keyword/actor nodes (`sizing: { mode: "fixed-width", maxWidth: 200 }`) when the label is self-explanatory.
  - Explanatory cards (`sizing: { mode: "fixed-width", maxWidth: 360 }` or `440`) with `title` + `body` (multi-sentence prose, bullet lists, or short fenced code blocks) when understanding requires context.
- **Do not over-fragment** a coherent concept into five tiny one-word boxes just to keep boxes small.
- **Do not wall-of-text** the entire canvas when structured bullets and meaningful connections communicate faster.

## Connection Reasoning

Every connector must communicate real meaning:

- Set explicit `semantics.type` (e.g., `request`, `response`, `event`, `dependency`, `causation`, `comparison`, `branch`, `association`) and `semantics.direction` (`forward`, `reverse`, `bidirectional`, `undirected`).
- Match visual markers and stroke patterns to meaning (e.g., solid + `filled-arrow` for synchronous flow, dashed + `arrow` for async events/dependencies, dotted for responses).
- Add concise edge `title` labels whenever the relationship would otherwise be ambiguous, and leave enough gap between nodes so labels do not collide with borders.

## Post-Edit Diagnostic Loop

After constructing or modifying a diagram:
1. Call `check_canvas` to detect `overlapping_entities`, `clipped_child`, `content_overflow`, or `unlabeled_connector`.
2. Call `get_canvas_render` (`scope: "selection"`, `entityIds: [frameId]`) to visually inspect the rendered PNG of the diagram frame.
3. Fix confirmed layout, spacing, or routing issues with targeted `apply_canvas_patch` or scoped `layout_canvas` (avoid moving unrelated content), then re-verify with `get_canvas_render`.
4. On a paired local canvas, use `focus_canvas` sparingly when directing attention to a new section or updated region.

## Reference Guides

Read these targeted references as needed:
- [references/visual-reasoning.md](references/visual-reasoning.md) — Representation patterns and density heuristics.
- [references/canvas-operations.md](references/canvas-operations.md) — Local MCP and pairing contracts, compact exchange v3, and patch v2 templates.
- [references/hosted-operations.md](references/hosted-operations.md) — Scoped discovery, revision-checked patches, and headless inspection.
- [references/composition-guide.md](references/composition-guide.md) — Spacing, container headers, colors, and diagnostic remediation.
- [references/examples.md](references/examples.md) — End-to-end creation and incremental follow-up walkthroughs.

## Route engineering connectors

Use straight links for simple direct relationships and automatic orthogonal routing for structured diagrams with nearby nodes. Use manual orthogonal routes for deliberate lanes, keeping turns few and leaving clearance around nodes, labels, and ERD column ports. Use freeform polylines when diagonal legs communicate the intended path more clearly. Keep relationship labels, types, directions, markers, and cardinalities consistent when editing the route.

Read connector geometry and anchors in `get_canvas_context` before moving attached nodes or editing routes. Preserve deliberately arranged bends during incremental revisions. For a bend edit, use the v2 `connector.routing` patch operation with `manual-orthogonal` or `polyline` and a complete route frame containing the endpoint reference centers and ordered world-coordinate vertices. Keep the first and last vertices as the endpoint references. Inspect the resulting geometry and use visual inspection when available. Reset to `orthogonal` only when automatic positioning serves the user's requested edit.

## Model explicit interfaces with ports

Use named ports when a connection must reach a specific software interface, process input/output, or system integration endpoint. Use an automatic shape anchor for relationships that target the object as a whole. Keep ports sparse and place them where the direction of flow is clear. Preserve port IDs when renaming, resizing, moving, or rearranging connected objects, and preserve ERD column IDs for database relationships.

Read `ports` and `columnPortIds` in context. Use `port.upsert` for a new port or a metadata or position edit, and `connector.setEndpoint` with a `port` anchor to attach it. Use `port.delete` with an explicit replacement when a port has attached connectors. For a crowded manual orthogonal path, preview a `connector.editRoute` edit to remove a bend or clear the manual geometry. Inspect the path afterward and preserve deliberate routing.
