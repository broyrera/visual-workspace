# Visual Reasoning Patterns

## 1. Choosing Structure Before Primitives

Before writing JSON, answer three questions:
1. **What is the reader's primary question?** ("How does X work?", "Which option should we pick?", "What happens when Y fails?", "What are the moving parts?")
2. **What is the natural reading direction?**
   - Cause → Effect, Request → Response, Timeline: **Left-to-right** (`RIGHT`)
   - Decision trees, layered stacks, org/system tiers: **Top-to-bottom** (`DOWN`)
   - Comparisons: **Parallel columns** inside side-by-side containers
3. **Where does detail belong?**
   - Put core mechanisms, invariants, and trade-offs directly in visible `body` Markdown.
   - Keep decision diamonds (`shape: "diamond"`) concise—put detailed branch explanations in the downstream outcome cards.

## 2. Mixed-Density Design

Effective explanatory canvases combine three visual weights:

- **Anchors / Labels (160–220 px)**: Actors, entry points, short states (`Client`, `Valid?`, `Retry`).
- **Explanatory Nodes (280–400 px)**: Concepts with a crisp `title` and a 2–4 line Markdown `body` (short sentences or 2–4 bullet points).
- **Technical / Contract Nodes (380–520 px)**: Payloads, SQL/HTTP snippets, or compact comparison tables using fenced code blocks inside `body`.

## 3. Semantic Color Discipline

Use muted, purposeful fills from the theme-adaptive palette below so diagrams automatically switch cleanly between Dark Mode and Light Mode (or omit `style` to inherit default theme colors):

| Role | Adaptive Fill (Dark → Light) | Adaptive Stroke (Dark → Light) |
| --- | --- | --- |
| Neutral / Core component | `#1e2430` (`#dfe7f4`) | `#414650` (`#63738a`) |
| Active flow / Primary path | `#1e2633` (`#c8daf5`) | `#7da5d4` (`#2b5fa3`) |
| Service / Protocol / Edge | `#1a232e` (`#c6e2ea`) | `#8ab8be` (`#195d68`) |
| Positive / Valid / Committed | `#1b2822` (`#c4e4d4`) | `#86b5a0` (`#246b4e`) |
| External / Agent / Async | `#271f2d` (`#ddd0f4`) | `#b4a0ce` (`#5d418f`) |
| Warning / Decision / Trade-off | `#2d281f` (`#f3dda0`) | `#d0b078` (`#8c5a0f`) |
| Error / Risk / Rejection | `#2d1f22` (`#f2caca`) | `#cd8c8c` (`#9e3333`) |
| Container boundary | `#151922` (`#cad3e0`) | `#3c4758` (`#7d8ca3`) |
| Outer frame / Section | `#14171f` (`#eef2f7`) | `#3b4554` (`#7d8ca3`) |

## 4. Incremental Conversation Moves

| User Follow-up | Best Canvas Action |
| --- | --- |
| "Explain step 3 in more detail" | `apply_canvas_patch` updating `body` + `sizing` of step 3, or adding a child/adjacent explanatory card |
| "What happens if the token expires?" | `apply_canvas_patch` adding a branch node + dashed `relation` edge from the validation node |
| "Compare this with session cookies" | `import_diagram` (`mode: "append"`) creating an adjacent comparison container without touching the existing diagram |
| "Move risks into a separate section" | `apply_canvas_patch` creating a `container`, setting `parentId` on risk nodes, then `layout_canvas` (`scope: "container"`) |
| "Focus on the refresh flow" | `get_canvas_context` and `get_canvas_render` with the relevant `entityIds` |
