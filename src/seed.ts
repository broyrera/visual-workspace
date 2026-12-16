import {
  defaultHierarchySemantics,
  defaultHierarchyStyle,
  defaultRelationStyle,
  type Board,
  type Link,
} from './domain.ts'

const hierarchy = (source: string, target: string): Link => ({
  id: source + '-' + target,
  source,
  target,
  kind: 'hierarchy',
  title: '',
  notes: '',
  category: '',
  semantics: { ...defaultHierarchySemantics },
  style: { ...defaultHierarchyStyle },
})

export const seed: Board = {
  version: 4,
  entities: [
    { id: 'workspace', kind: 'mindmap', title: 'Visual workspace', tone: 'blue', position: { x: 85, y: 244 } },
    { id: 'canvas', kind: 'mindmap', title: 'Canvas engine', tone: 'blue', position: { x: 352, y: 120 } },
    { id: 'model', kind: 'mindmap', title: 'Knowledge model', tone: 'blue', position: { x: 352, y: 244 } },
    { id: 'tools', kind: 'mindmap', title: 'Drawing tools', tone: 'blue', position: { x: 352, y: 370 } },
    { id: 'coordinates', kind: 'mindmap', title: 'Shared coordinates', tone: 'blue', position: { x: 626, y: 72 } },
    { id: 'navigation', kind: 'mindmap', title: 'Pan & zoom', tone: 'blue', position: { x: 626, y: 155 } },
    { id: 'storage', kind: 'mindmap', title: 'Local data', tone: 'green', position: { x: 85, y: 540 } },
    { id: 'autosave', kind: 'mindmap', title: 'Autosave', tone: 'green', position: { x: 352, y: 505 } },
    { id: 'schema', kind: 'mindmap', title: 'Board schema', tone: 'green', position: { x: 352, y: 595 } },
  ],
  connections: [
    hierarchy('workspace', 'canvas'),
    hierarchy('workspace', 'model'),
    hierarchy('workspace', 'tools'),
    hierarchy('canvas', 'coordinates'),
    hierarchy('canvas', 'navigation'),
    hierarchy('storage', 'autosave'),
    hierarchy('storage', 'schema'),
    {
      id: 'model-schema',
      source: 'model',
      target: 'schema',
      kind: 'relation',
      title: 'Persists to',
      category: 'depends_on',
      notes: 'The **board schema** stores entities, relationships, and freehand strokes in shared coordinates.',
      semantics: { type: 'depends_on', direction: 'forward' },
      style: { ...defaultRelationStyle },
    },
  ],
  collapsed: [],
  openNotes: [],
}
