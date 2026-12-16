import { defaultStyle, type Board, type Link } from './domain.ts'

const hierarchy = (source: string, target: string): Link => ({
  id: source + '-' + target, source, target, kind: 'hierarchy',
  title: '', notes: '', category: '', style: defaultStyle,
})
export const seed: Board = {
  version: 2,
  nodes: [
    { id: 'workspace', title: 'Visual workspace', tone: 'blue', position: { x: 85, y: 244 } },
    { id: 'canvas', title: 'Canvas engine', tone: 'blue', position: { x: 352, y: 120 } },
    { id: 'model', title: 'Knowledge model', tone: 'blue', position: { x: 352, y: 244 } },
    { id: 'tools', title: 'Drawing tools', tone: 'blue', position: { x: 352, y: 370 } },
    { id: 'coordinates', title: 'Shared coordinates', tone: 'blue', position: { x: 626, y: 72 } },
    { id: 'navigation', title: 'Pan & zoom', tone: 'blue', position: { x: 626, y: 155 } },
    { id: 'storage', title: 'Local data', tone: 'green', position: { x: 85, y: 540 } },
    { id: 'autosave', title: 'Autosave', tone: 'green', position: { x: 352, y: 505 } },
    { id: 'schema', title: 'Board schema', tone: 'green', position: { x: 352, y: 595 } },
  ],
  connections: [
    hierarchy('workspace', 'canvas'), hierarchy('workspace', 'model'), hierarchy('workspace', 'tools'),
    hierarchy('canvas', 'coordinates'), hierarchy('canvas', 'navigation'),
    hierarchy('storage', 'autosave'), hierarchy('storage', 'schema'),
    { id: 'model-schema', source: 'model', target: 'schema', kind: 'relation',
      title: 'Persists to', category: 'depends_on',
      notes: 'The **board schema** stores nodes, relationships, and strokes in shared coordinates.',
      style: defaultStyle },
  ],
  collapsed: [], openNotes: [], strokes: [],
}
