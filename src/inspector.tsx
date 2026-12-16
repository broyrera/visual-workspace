import { ArrowUpRight, ChevronDown, X } from 'lucide-react'
import type { Link } from './domain'

export function Inspector({ link, update, text, close, routing }: {
  link: Link; update: (patch: Partial<Link>) => void; text: (patch: Partial<Link>, finish?: boolean) => void; close: () => void
  routing?: { active: boolean; toggle: () => void; add: () => void; reset: () => void }
}) {
  const style = (patch: Partial<Link['style']>) => update({ style: { ...link.style, ...patch } })
  return <aside className="inspector" aria-label="Relationship inspector">
    <header><strong><ArrowUpRight size={16} /> Relationship</strong><button className="icon" aria-label="Close inspector" onClick={close}><X size={17} /></button></header>
    <label>Title<input value={link.title} onChange={event => text({ title: event.target.value })} onBlur={() => text({}, true)} /></label>
    <label>Category<input value={link.category} onChange={event => text({ category: event.target.value })} onBlur={() => text({}, true)} /></label>
    <details open><summary>Line style <ChevronDown size={14} /></summary>
      <div className="fields">
        <label>Pattern<select value={link.style.pattern} onChange={event => style({ pattern: event.target.value as Link['style']['pattern'] })}>
          <option value="solid">Solid</option><option value="dashed">Dashed</option><option value="dotted">Dotted</option></select></label>
        <label>Routing<select value={link.style.routing} onChange={event => style({ routing: event.target.value as Link['style']['routing'] })}>
          <option value="curve">Curved</option><option value="straight">Straight</option><option value="elbow">Elbow</option></select></label>
        <label>Arrows<select value={link.style.arrows} onChange={event => style({ arrows: event.target.value as Link['style']['arrows'] })}>
          <option value="none">None</option><option value="end">End</option><option value="both">Both</option></select></label>
        <label>Thickness<input type="number" min="1" max="5" value={link.style.width} onChange={event => style({ width: Math.max(1, Math.min(5, Number(event.target.value))) })} /></label>
        <label>Color<input type="color" value={link.style.color} onChange={event => style({ color: event.target.value })} /></label>
      </div>
    </details>
    {routing && <div className="inspector-actions">
      <button aria-pressed={routing.active} onClick={routing.toggle}>Edit path</button>
      <button onClick={routing.add}>Add waypoint</button>
      {link.geometry && <button onClick={routing.reset}>Reset routing</button>}
    </div>}
  </aside>
}
