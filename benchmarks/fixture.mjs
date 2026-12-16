export function benchmarkBoard(count, relations, seed = 410) {
  let state = seed >>> 0
  const random = () => ((state = (Math.imul(state, 1664525) + 1013904223) >>> 0) / 2 ** 32)
  const style = { pattern: 'dashed', routing: 'curve', color: '#b4a0ce', width: 2, arrows: 'end' }
  const nodes = [], connections = [], collapsed = [], openNotes = []
  const link = (id, kind, source, target) => ({ id, kind, source, target, title: kind === 'relation' ? 'Reference ' + id : '', notes: 'A **shared** reference.', category: '', style })
  const id = index => 'node-' + index
  for (let i = 0; i < count; i++) {
    const tree = Math.floor(i / 32), within = i % 32
    const level = Math.floor(Math.log2(within + 1))
    const offset = within - (2 ** level - 1)
    nodes.push({ id: id(i), title: 'Topic ' + i, tone: 'blue',
      position: { x: (tree % 4) * 1580 + level * 245, y: Math.floor(tree / 4) * 1240 + (offset + 0.5) * (1080 / 2 ** level) },
      ...(i % 17 === 0 ? { notes: 'Local **working notes**.' } : {}) })
    if (within) connections.push(link('tree-' + i, 'hierarchy', id(tree * 32 + Math.floor((within - 1) / 2)), id(i)))
    if (within === 5 || within === 12) collapsed.push(id(i))
  }
  let source, target
  for (let i = 0; i < relations; i++) {
    if (i % 11 !== 1) {
      source = Math.floor(random() * count)
      target = (source + 32 + Math.floor(random() * (count - 32))) % count
    }
    const edge = link('link-' + i, 'relation', id(source), id(target))
    if (i % 9 === 0) edge.geometry = { control: { x: 35, y: -70 }, label: { x: 8, y: 13 }, note: { x: 16, y: 20 } }
    if (i % 27 === 0) openNotes.push(edge.id)
    connections.push(edge)
  }
  return { version: 2, nodes, connections, collapsed, openNotes, strokes: [
    { id: 'ink', position: { x: 95, y: 390 }, width: 125, height: 48, points: [{ x: 4, y: 4 }, { x: 44, y: 29 }, { x: 118, y: 42 }] },
  ] }
}
