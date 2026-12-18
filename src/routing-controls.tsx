import type { ConnectorRoutingMode } from './command-types'
import type { LinkStyle, RoutingKind } from './domain'

export const routingLabels: Record<RoutingKind, string> = {
  straight: 'Straight',
  curve: 'Curved',
  orthogonal: 'Automatic orthogonal',
  'manual-orthogonal': 'Manual orthogonal',
  polyline: 'Freeform polyline',
  elbow: 'Legacy elbow',
  manual: 'Legacy manual',
}

export function RoutingFields({ style, onMode, onRadius }: {
  style: LinkStyle
  onMode?: (mode: ConnectorRoutingMode) => void
  onRadius: (radius: number) => void
}) {
  const radius = style.cornerRadius ?? (['elbow', 'orthogonal', 'manual-orthogonal'].includes(style.routing) ? 8 : 0)
  return <>
    <label>Routing
      <select value={style.routing} disabled={!onMode} onChange={event => onMode?.(event.target.value as ConnectorRoutingMode)}>
        {Object.entries(routingLabels).map(([mode, label]) => {
          const legacy = mode === 'elbow' || mode === 'manual'
          return (!legacy || mode === style.routing) && <option key={mode} disabled={legacy} value={mode}>{label}</option>
        })}
      </select>
    </label>
    {style.routing !== 'curve' && style.routing !== 'manual' && <>
      <label>Corners
        <select value={radius > 0 ? 'rounded' : 'sharp'} disabled={!onMode}
          onChange={event => onRadius(event.target.value === 'rounded' ? 8 : 0)}>
          <option value="sharp">Sharp</option>
          <option value="rounded">Rounded</option>
        </select>
      </label>
      {radius > 0 && <label>Corner radius
        <input type="number" min={0} max={64} value={radius} disabled={!onMode}
          onChange={event => onRadius(Math.min(64, Math.max(0, Number(event.target.value))))} />
      </label>}
    </>}
  </>
}
