# Design and interaction v0.1
## Visual direction
Muted, readable, crisp borders—with **Light** as the default theme and user-selectable **Light / Dark / System** modes. Light mode uses dimmed cool-slate paper (`#d4dbe6`), soft off-white chrome (`#eef2f7`), tinted object bases (`#dfe7f4`, `#c8daf5`, `#c3e3d3`, `#ddd0f4`, `#f3dda0`), high-contrast ink (`#111827`), and deeper semantic accents for WCAG AA contrast; Dark mode uses charcoal surfaces (`#101216`–`#252a32`) and off-white text (`#e4e4e7`). No neon, glow, glass effects or decorative gradients on canvas objects. Inter or Geist. Use color plus shape/line style to communicate state; verify contrast and keyboard accessibility.

| Token | Light (default) | Dark |
|---|---|---|
| Canvas | #D4DBE6 | #0F1217 |
| Surface | #EEF2F7 | #171B23 |
| Node | #DFE7F4 | #252A32 |
| Border | #8594AB | #414650 |
| Text | #111827 | #E4E4E7 |
| Secondary text | #334054 | #ADB5C4 |
| Blue | #2B5FA3 | #7DA5D4 |
| Green | #246B4E | #86B5A0 |
| Purple | #5D418F | #B4A0CE |
| Amber | #8C5A0F | #D0B078 |
| Red | #9E3333 | #CD8C8C |
| Teal | #195D68 | #8AB8BE |

## Workspace
Canvas dominates viewport. Compact toolbar for select, pan, mindmap, connection, shapes, text and freehand. Board navigation and inspector can be collapsed. Zoom controls and optional minimap. Subtle dot grid. Avoid permanent large panels. Contextual controls should not obscure graph.

## Nodes and relationships
Node title is primary; optional notes are separate from hierarchy collapse. Persistent boxed +/- at outgoing branch side (right for horizontal tree, bottom for vertical). Include direct/total counts, tooltip explaining both. Controls have accessible hit areas; stop propagation to avoid drag or selection side effects. Collapse hides descendants on canvas, never nests a list inside parent. Relationship labels and notes anchored to edge; title-only collapsed state, expanded readable Markdown card, visible boxed +/- toggle. Notes should not move endpoints. Optional pinning requires review.

## Focus
Selected node/edge gets a clear border or thicker stroke. Immediate neighbors retain normal contrast; unrelated objects dim (proposed 20–35% opacity). No glow. Focus does not alter positions, visibility or document history. Relationship click highlights endpoints; modifier-click node highlights direct parent, children and relational neighbors. Escape or blank canvas clears focus. Hidden endpoints use visible ancestor proxy if implemented.

## Keyboard (provisional)
Click selects; Shift+Click multi-selects; modifier+Click focuses neighborhood; Escape clears; Tab creates child and Enter sibling only in appropriate canvas context; Space+Drag pans; F fits selection; Delete removes selection; standard undo/redo. Avoid Alt+Click as fixed default because Linux window managers may intercept it. Provide configurable bindings and a pointer-accessible focus action. Never trigger canvas shortcuts while typing in notes. Preserve browser accessibility and avoid keyboard traps.

## UX validation
Check readable labels at normal zoom, persistent collapse affordance, visible focus without glow, notes expansion without layout jumps, and drawing tools that do not interfere with graph manipulation. Exact dimensions, shortcut choices and responsive behavior remain provisional.
