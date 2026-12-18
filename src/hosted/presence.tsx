import { useSyncExternalStore } from 'react'
import { ViewportPortal, useViewport } from '@xyflow/react'
import type { createCollaboration, Peer } from './collaboration'
import { adaptCanvasColor } from '@visual-workspace/document-engine/render/theme'
import { useResolvedTheme } from '../theme'

type Collaboration = ReturnType<typeof createCollaboration>

export function CollaborationStatus({ collaboration }: { collaboration: Collaboration }) {
  const { status, shared, lastAgentName } = useSyncExternalStore(collaboration.subscribe, collaboration.getSnapshot)
  return <span className="collaboration-status" data-live={status === 'Live'} role="status" title={lastAgentName ? `Last edit by AI agent ${lastAgentName}` : undefined}>
    {status}{shared && ' · Shared'}{lastAgentName && ' · AI edit'}
  </span>
}

export function Collaborators({ collaboration }: { collaboration: Collaboration }) {
  const { peers } = useSyncExternalStore(collaboration.subscribe, collaboration.getSnapshot)
  if (!peers.length) return null
  return <ul className="collaborator-list" aria-label="Active collaborators">
    {peers.map(peer => <li key={peer.connectionId} title={peer.selectedIds?.length ? `${peer.selectedIds.length} selected` : undefined}>
      {peer.displayName}{peer.editing ? ' · editing' : ''}
    </li>)}
  </ul>
}

const colors = ['#86b5a0', '#b4a0ce', '#d0b078', '#7da5d4', '#8ab8be']
const color = (peer: Peer) => colors[Number.parseInt(peer.connectionId[0], 16) % colors.length]

export function RemoteCursors({
  collaboration,
  resolveTarget,
}: {
  collaboration: Collaboration
  resolveTarget?: (id: string) => { x: number; y: number; width: number; height: number } | undefined
}) {
  const theme = useResolvedTheme()
  const { peers, agentActivity } = useSyncExternalStore(collaboration.subscribe, collaboration.getSnapshot)
  const { zoom } = useViewport()
  const agentBoxes = agentActivity && resolveTarget
    ? agentActivity.targetIds.map(id => resolveTarget(id)).filter((box): box is { x: number; y: number; width: number; height: number } => !!box)
    : []
  const agentFocus = agentBoxes[0]
  return <ViewportPortal>
    {agentBoxes.map((box, index) => (
      <div
        key={`agent-box-${index}`}
        className="agent-highlight"
        aria-hidden="true"
        style={{ left: `${box.x}px`, top: `${box.y}px`, width: `${box.width}px`, height: `${box.height}px` }}
      />
    ))}
    {agentActivity && agentFocus && (
      <div
        className="remote-cursor agent-cursor"
        aria-label={`AI agent ${agentActivity.agentName}`}
        style={{
          transform: `translate(${agentFocus.x + agentFocus.width * 0.72}px, ${agentFocus.y + agentFocus.height * 0.35}px) scale(${1 / zoom})`,
          color: adaptCanvasColor('#8ab8be', theme),
        }}
      >
        <svg viewBox="0 0 12 16" width="12" height="16" aria-hidden="true">
          <path d="M1 1L11 9L6.5 9.5L4 14Z" fill="currentColor" stroke="var(--ui-surface-panel)" />
        </svg>
        <span>AI · {agentActivity.agentName}</span>
      </div>
    )}
    {peers.filter(peer => peer.cursor).map(peer => {
      const cursor = peer.cursor!
      return <div key={peer.connectionId} className="remote-cursor" aria-label={`${peer.displayName}'s cursor`}
        style={{ transform: `translate(${cursor.x}px, ${cursor.y}px) scale(${1 / zoom})`, color: adaptCanvasColor(color(peer), theme) }}>
        <svg viewBox="0 0 12 16" width="12" height="16" aria-hidden="true">
          <path d="M1 1L11 9L6.5 9.5L4 14Z" fill="currentColor" stroke="var(--ui-surface-panel)" />
        </svg>
        <span>{peer.displayName}</span>
      </div>
    })}
  </ViewportPortal>
}
