# Structured semantic nodes

Call `get_canvas_capabilities` to discover `semanticTypes`, their `schemaVersion` and `dataSchema`. A semantic entity uses `kind: "semantic"`, one `semanticType`, its schema version, a validated `data` object and the canvas's standard position, size, presentation and composition fields.

- Use Epic, Feature, User Story and Task for product intent, scope and checkable criteria. Connect Epic → Feature → User Story with relation type `contains` so the canvas can derive progress.
- Use Document for complete Markdown specifications, Code for source snippets and API Endpoint for method/path, parameters and request or response examples. Store Document references as entity IDs in `data.references`.
- Use ERD Table for database definitions. Give columns stable IDs and reference them using `sourceAnchor` or `targetAnchor` with `{ "mode": "port", "portId": "<column ID>" }`. Put ERD cardinalities in `semantics.cardinality` using `source` and `target` values from `one`, `zero-or-one`, `one-or-many`, and `zero-or-many`.
- For a foreign key, connect from the referencing column to the referenced column and set `semantics.databaseKind` to `foreign-key`. Use `conceptual` for a conceptual association, including many-to-many. A linked column can only be deleted after its incident relationships and table key definitions have been updated.
- Use Custom when the user's domain needs its own fields. Embed the template under `data.template` and store values by field ID in `data.values`. Retain the template ID with its version, and advance the version when changing the definition.
- Use Legend (`semanticType: "legend"`) for architecture, ERD, or flowchart notation keys. Configure `columns` (`1–8`) and visual `items` (`shape`, `container`, `connector`, `badge`) rather than drawing separate dummy nodes or raw symbol text.

Read current revisions, fingerprints, and structured data from the existing canvas tools. Create entities through patch v2 `entity.create`. Update top-level fields with `entity.update` and `changes: { "kind": "semantic", "data": { ... } }`. Use `changes.unset` to clear optional fields. When modifying one row or checklist item, send the updated array and keep IDs, order and sibling fields that the user did not edit. Read context again after an acknowledged change.

Related examples are [Family Device Management](../../../examples/semantic/family-device-management.json) and [Library Study](../../../examples/semantic/library-study.json).
