export function benchmarkBoard(count, relations, seed = 410) {
  let state = seed >>> 0
  const random = () => ((state = (Math.imul(state, 1664525) + 1013904223) >>> 0) / 2 ** 32)
  const hierStyle = { pattern: 'solid', routing: 'curve', color: '#535b68', width: 1.5, opacity: 1, startMarker: 'none', endMarker: 'none' }
  const relStyle = { pattern: 'dashed', routing: 'curve', color: '#b4a0ce', width: 2, opacity: 1, startMarker: 'none', endMarker: 'filled-arrow' }
  const entities = [], connections = [], collapsed = [], openNotes = []
  const link = (id, kind, source, target) => ({
    id,
    kind,
    source,
    target,
    title: kind === 'relation' ? 'Reference ' + id : '',
    notes: 'A **shared** reference.',
    category: '',
    semantics: { ...(kind === 'hierarchy' ? { type: 'hierarchy' } : {}), direction: 'forward' },
    style: kind === 'hierarchy' ? hierStyle : relStyle,
  })
  const id = index => 'node-' + index
  for (let i = 0; i < count; i++) {
    const tree = Math.floor(i / 32), within = i % 32
    const level = Math.floor(Math.log2(within + 1))
    const offset = within - (2 ** level - 1)
    entities.push({
      id: id(i),
      kind: 'mindmap',
      title: 'Topic ' + i,
      tone: 'blue',
      position: { x: (tree % 4) * 1580 + level * 245, y: Math.floor(tree / 4) * 1240 + (offset + 0.5) * (1080 / 2 ** level) },
      ...(i % 17 === 0 ? { notes: 'Local **working notes**.' } : {}),
    })
    if (within) connections.push(link('tree-' + i, 'hierarchy', id(tree * 32 + Math.floor((within - 1) / 2)), id(i)))
    if (within === 5 || within === 12) collapsed.push(id(i))
  }
  let source = 0, target = 1
  for (let i = 0; i < relations; i++) {
    if (i % 11 !== 1) {
      source = Math.floor(random() * count)
      target = (source + 32 + Math.floor(random() * Math.max(1, count - 32))) % count
    }
    const edge = link('link-' + i, 'relation', id(source), id(target))
    if (i % 9 === 0) edge.geometry = { control: { x: 35, y: -70 }, label: { x: 8, y: 13 }, note: { x: 16, y: 20 } }
    if (i % 27 === 0) openNotes.push(edge.id)
    connections.push(edge)
  }
  entities.push({
    id: 'ink',
    kind: 'freehand',
    position: { x: 95, y: 390 },
    size: { width: 125, height: 48 },
    points: [{ x: 4, y: 4 }, { x: 44, y: 29 }, { x: 118, y: 42 }],
  })
  return { version: 3, entities, connections, collapsed, openNotes }
}

const MIXED_SHAPES = ['rectangle', 'rounded-rectangle', 'ellipse', 'diamond', 'cylinder']

export function mixedBenchmarkBoard(count, relations, seed = 510) {
  let state = seed >>> 0
  const random = () => ((state = (Math.imul(state, 1664525) + 1013904223) >>> 0) / 2 ** 32)
  const entities = []
  const connections = []
  for (let i = 0; i < count; i++) {
    const col = i % 25
    const row = Math.floor(i / 25)
    const position = { x: col * 280, y: 540 + row * 190 }
    const id = `entity-${i}`
    const mod = i % 6
    if (mod === 0) {
      entities.push({ id, kind: 'mindmap', title: i === 0 ? 'Topic 0' : `Topic ${i}`, tone: 'blue', position })
    } else if (mod === 1) {
      entities.push({
        id,
        kind: 'shape',
        shape: MIXED_SHAPES[i % MIXED_SHAPES.length],
        text: `Shape ${i}`,
        position,
        size: { width: 164, height: 92 },
        style: { fill: '#252a32', borderColor: '#7da5d4', borderWidth: 1.5, borderPattern: 'solid', textColor: '#e4e4e7', fontSize: 13, fontFamily: 'sans', fontWeight: 'medium', textAlign: 'center' },
      })
    } else if (mod === 2) {
      entities.push({
        id,
        kind: 'sticky',
        content: `Sticky ${i}`,
        position,
        size: { width: 190, height: 110 },
        style: { backgroundColor: '#2d281f', textColor: '#ede4d2', fontSize: 13, fontFamily: 'sans', fontWeight: 'normal', textAlign: 'left' },
      })
    } else if (mod === 3) {
      entities.push({
        id,
        kind: 'text',
        content: `Heading ${i}`,
        position,
        size: { width: 180, height: 48 },
        style: { textColor: '#e4e4e7', fontSize: 15, fontFamily: 'sans', fontWeight: 'medium', textAlign: 'left' },
      })
    } else if (mod === 4) {
      entities.push({
        id,
        kind: 'icon',
        icon: 'box',
        color: '#86b5a0',
        label: `Icon ${i}`,
        position,
        size: { width: 72, height: 72 },
      })
    } else {
      entities.push({
        id,
        kind: 'container',
        title: `Group ${i}`,
        position,
        size: { width: 240, height: 150 },
        style: { fill: '#161a20', borderColor: '#414650', borderWidth: 1.5, borderPattern: 'dashed', cornerRadius: 12, titleColor: '#a1a1aa' },
      })
    }
  }
  for (let i = 0; i < relations; i++) {
    const s = Math.floor(random() * count)
    const t = (s + 1 + Math.floor(random() * Math.max(1, count - 1))) % count
    connections.push({
      id: `rel-${i}`,
      kind: 'relation',
      source: `entity-${s}`,
      target: `entity-${t}`,
      title: `Link ${i}`,
      notes: '',
      category: '',
      semantics: { type: 'flow', direction: 'forward' },
      style: { pattern: i % 3 === 0 ? 'dash-dot' : 'solid', routing: 'curve', color: '#8ab8be', width: 2, opacity: 1, startMarker: 'none', endMarker: 'filled-arrow' },
      labels: [],
    })
  }
  return { version: 3, entities, connections, collapsed: [], openNotes: [] }
}
