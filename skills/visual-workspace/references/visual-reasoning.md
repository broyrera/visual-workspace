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

Use muted, purposeful fills to distinguish **category or state**, never random decoration:

| Role | Suggested Fill | Suggested Stroke |
| --- | --- | --- |
| Neutral / Core component | `#1e2430` | `#5f6f85` |
| Active flow / Primary path | `#1d2b3a` | `#6f9fd8` |
| Positive / Valid / Committed | `#1c2d25` | `#5fa882` |
| Warning / Decision / Trade-off | `#2e261a` | `#c79c52` |
| Error / Risk / Rejection | `#331e22` | `#c86b72` |
| Container boundary | `#151922` | `#3c4758` |

## 4. Incremental Conversation Moves

| User Follow-up | Best Canvas Action |
| --- | --- |
| "Explain step 3 in more detail" | `apply_canvas_patch` updating `body` + `sizing` of step 3, or adding a child/adjacent explanatory card |
| "What happens if the token expires?" | `apply_canvas_patch` adding a branch node + dashed `relation` edge from the validation node |
| "Compare this with session cookies" | `import_diagram` (`mode: "append"`) creating an adjacent comparison container without touching the existing diagram |
| "Move risks into a separate section" | `apply_canvas_patch` creating a `container`, setting `parentId` on risk nodes, then `layout_canvas` (`scope: "container"`) |
| "Focus on the refresh flow" | `get_canvas_context` and `get_canvas_render` with the relevant `entityIds` |
