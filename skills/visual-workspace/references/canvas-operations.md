# Canvas Operations Reference

Always inspect `get_canvas_capabilities` or the MCP schema resources (`visual-workspace://schemas/compact-exchange`, `visual-workspace://schemas/patch`) if unsure about a field name.

## 1. Reading State & Context

1. Call `get_canvas_state` first to confirm `connected: true` and obtain:
   - `documentId`
   - `editorRevision` (pass as `expectedRevision` on writes)
   - `contentFingerprint` (required as `baseFingerprint` in `DocumentPatch` v2)
2. Call `get_canvas_context` with `scope: "board"` (or `"selection"`, `"subtree"`, `"neighborhood"`) to inspect existing entity IDs, titles, bodies, and connections before patching.

## 2. Creating Diagrams (`import_diagram`)

Use **Compact Exchange v3** (`format: "visual-workspace"`, `version: 3`):

```json
{
  "format": "visual-workspace",
  "version": 3,
  "title": "Optional board title",
  "direction": "RIGHT",
  "entities": [
    {
      "id": "zone-api",
      "kind": "container",
      "title": "API Layer",
      "body": "Handles TLS termination and token verification.",
      "position": { "x": 60, "y": 60 },
      "size": { "width": 520, "height": 280 }
    },
    {
      "id": "gateway",
      "kind": "shape",
      "shape": "rounded-rectangle",
      "parentId": "zone-api",
      "text": "API Gateway",
      "body": "- Verifies JWT signature\n- Enforces rate limits",
      "sizing": { "mode": "auto", "minWidth": 220, "maxWidth": 300 },
      "position": { "x": 100, "y": 150 },
      "style": { "fill": "#1d2b3a", "borderColor": "#6f9fd8" }
    }
  ],
  "relations": [
    {
      "id": "rel-1",
      "source": "client",
      "target": "gateway",
      "title": "HTTPS + Bearer",
      "semantics": { "type": "request", "direction": "forward" },
      "style": { "pattern": "solid", "routing": "elbow", "endMarker": "filled-arrow" }
    }
  ]
}
```

- On a non-empty board, `import_diagram` defaults to `mode: "append"`, placing the new diagram in non-overlapping free space.
- `mode: "replace"` on a non-empty board requires `confirmReplace: true` and automatically saves a recovery backup.

## 3. Incremental Updates (`apply_canvas_patch`)

Use **DocumentPatch v2** (`format: "visual-workspace-patch"`, `version: 2`):

```json
{
  "format": "visual-workspace-patch",
  "version": 2,
  "documentId": "<from get_canvas_state>",
  "baseFingerprint": "<contentFingerprint from get_canvas_state>",
  "operations": [
    {
      "op": "entity.update",
      "id": "gateway",
      "changes": {
        "kind": "shape",
        "body": "- Verifies RS256 signature\n- Rejects expired `exp` claims with `401`"
      }
    },
    {
      "op": "entity.create",
      "entity": {
        "id": "revocation-cache",
        "kind": "shape",
        "shape": "cylinder",
        "text": "Revocation Store",
        "body": "Redis set of revoked `jti` IDs.",
        "position": { "x": 420, "y": 320 },
        "size": { "width": 220, "height": 110 },
        "sizing": { "mode": "fixed-width", "maxWidth": 220 },
        "style": { "fill": "#1e2430", "stroke": "#8ab8be", "strokeWidth": 1.5, "opacity": 1, "fontSize": 13, "textAlign": "left", "color": "#dce3ec" }
      }
    },
    {
      "op": "connection.create",
      "connection": {
        "id": "rel-revocation",
        "kind": "relation",
        "source": "gateway",
        "target": "revocation-cache",
        "title": "Check jti",
        "notes": "",
        "semantics": { "type": "dependency", "direction": "forward" },
        "style": { "color": "#8ab8be", "width": 1.75, "opacity": 1, "pattern": "dashed", "routing": "curved", "startMarker": "none", "endMarker": "arrow" }
      }
    }
  ]
}
```

Key patch operations available:
- `entity.create`, `entity.update`, `entity.move`, `entity.resize`, `entity.delete`
- `node.create`, `node.update`, `node.delete`, `node.reparent`
- `connection.create`, `connection.update`, `connection.delete`, `connection.reconnect`, `connection.reverse`
- `composition.group`, `composition.ungroup`, `composition.setParent`, `composition.setFlags`, `composition.align`, `composition.distribute`, `composition.fitContainer`
- `document.rename`
