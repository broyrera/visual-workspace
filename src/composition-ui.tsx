import { useState } from 'react'
import { AlertTriangle, ArrowDown, ArrowUp, Eye, EyeOff, FolderOpen, Layers, Lock, Unlock, X } from 'lucide-react'
import { getEntityText, hierarchy, type Board } from './domain'
import { isEffectiveHidden, isEffectiveLocked } from './connector'
import { indexComposition } from './composition'
import { analyzeBoardVisualQuality } from './diagnostics'

export function LayersPanel({
  board,
  selected,
  activeEdgeId,
  activeGroupId,
  onSelectEntity,
  onSelectEdge,
  onEnterGroup,
  onToggleFlags,
  onReorder,
  onClose,
}: {
  board: Board
  selected: string[]
  activeEdgeId?: string
  activeGroupId: string | null
  onSelectEntity: (id: string, additive?: boolean) => void
  onSelectEdge: (id: string) => void
  onEnterGroup: (id: string | null) => void
  onToggleFlags: (ids: string[], patch: { locked?: boolean; hidden?: boolean }) => void
  onReorder: (ids: string[], action: 'bring-forward' | 'send-backward') => void
  onClose: () => void
}) {
  const [tab, setTab] = useState<'layers' | 'diagnostics'>('layers')
  const compIndex = indexComposition(board)
  const graph = hierarchy(board)
  const selectedSet = new Set(selected)
  const report = tab === 'diagnostics' ? analyzeBoardVisualQuality(board) : null

  return (
    <aside className="layers-panel nodrag nopan nowheel" aria-label="Layers and composition">
      <header className="layers-header">
        <div className="layers-tabs" role="tablist" aria-label="Composition views">
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'layers'}
            className={tab === 'layers' ? 'active' : ''}
            onClick={() => setTab('layers')}
          >
            <Layers size={13} /> Layers
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'diagnostics'}
            className={tab === 'diagnostics' ? 'active' : ''}
            onClick={() => setTab('diagnostics')}
          >
            <AlertTriangle size={13} /> Check
          </button>
        </div>
        <button type="button" className="icon" aria-label="Close layers panel" onClick={onClose}>
          <X size={15} />
        </button>
      </header>

      {tab === 'layers' && (
        <div className="layers-list" role="tree" aria-label="Composition hierarchy">
          {compIndex.preorder.length === 0 && (
            <p className="layers-empty">Canvas is empty.</p>
          )}
          {compIndex.preorder.map(id => {
            const entity = compIndex.entityMap.get(id)
            if (!entity) return null
            const depth = compIndex.depthById.get(id) ?? 0
            const locked = isEffectiveLocked(id, compIndex.entityMap)
            const hidden = isEffectiveHidden(id, compIndex.entityMap)
            const label = getEntityText(entity) || entity.kind
            const isActiveGroup = activeGroupId === id
            const isSelected = selectedSet.has(id)
            const canReorder = !locked && entity.kind !== 'line'

            return (
              <div
                key={id}
                role="treeitem"
                aria-selected={isSelected}
                aria-level={depth + 1}
                className={`layer-row ${isSelected ? 'is-selected' : ''} ${hidden ? 'is-hidden' : ''} ${isActiveGroup ? 'is-active-group' : ''}`}
                style={{ paddingLeft: `${8 + depth * 14}px` }}
              >
                <button
                  type="button"
                  className="layer-main"
                  onClick={event => onSelectEntity(id, event.shiftKey)}
                  onDoubleClick={() => {
                    if (entity.kind === 'group') onEnterGroup(isActiveGroup ? null : entity.id)
                  }}
                  title={`${entity.kind}${entity.parentId ? '' : ' (top-level)'}`}
                >
                  <span className="layer-kind">{entity.kind === 'container' ? 'box' : entity.kind}</span>
                  <span className="layer-name">{label}</span>
                </button>
                <div className="layer-actions">
                  {entity.kind === 'group' && (
                    <button
                      type="button"
                      className={`layer-btn ${isActiveGroup ? 'chosen' : ''}`}
                      aria-label={isActiveGroup ? `Exit group ${label}` : `Enter group ${label}`}
                      title={isActiveGroup ? 'Exit group' : 'Enter group'}
                      onClick={() => onEnterGroup(isActiveGroup ? null : entity.id)}
                    >
                      <FolderOpen size={12} />
                    </button>
                  )}
                  {canReorder && (
                    <>
                      <button
                        type="button"
                        className="layer-btn"
                        aria-label={`Bring ${label} forward`}
                        title="Bring forward within band"
                        onClick={() => onReorder([id], 'bring-forward')}
                      >
                        <ArrowUp size={12} />
                      </button>
                      <button
                        type="button"
                        className="layer-btn"
                        aria-label={`Send ${label} backward`}
                        title="Send backward within band"
                        onClick={() => onReorder([id], 'send-backward')}
                      >
                        <ArrowDown size={12} />
                      </button>
                    </>
                  )}
                  <button
                    type="button"
                    className={`layer-btn ${entity.locked ? 'chosen' : ''}`}
                    aria-label={entity.locked ? `Unlock ${label}` : `Lock ${label}`}
                    title={locked && !entity.locked ? 'Locked by ancestor' : entity.locked ? 'Unlock' : 'Lock'}
                    onClick={() => onToggleFlags([id], { locked: !entity.locked })}
                  >
                    {locked ? <Lock size={12} /> : <Unlock size={12} />}
                  </button>
                  <button
                    type="button"
                    className={`layer-btn ${entity.hidden ? 'chosen' : ''}`}
                    aria-label={entity.hidden ? `Show ${label}` : `Hide ${label}`}
                    title={hidden && !entity.hidden ? 'Hidden by ancestor' : entity.hidden ? 'Show' : 'Hide'}
                    onClick={() => onToggleFlags([id], { hidden: !entity.hidden })}
                  >
                    {hidden ? <EyeOff size={12} /> : <Eye size={12} />}
                  </button>
                </div>
              </div>
            )
          })}

          {board.connections.filter(edge => edge.kind === 'relation').map(edge => {
            const locked = isEffectiveLocked(edge.id, compIndex.entityMap, compIndex.connectionMap)
            const hidden = isEffectiveHidden(edge.id, compIndex.entityMap, compIndex.connectionMap)
            const title = edge.title || `${getEntityText(graph.entities.get(edge.source)!) || edge.source} → ${getEntityText(graph.entities.get(edge.target)!) || edge.target}`
            return (
              <div
                key={edge.id}
                role="treeitem"
                aria-selected={activeEdgeId === edge.id}
                aria-level={1}
                className={`layer-row ${activeEdgeId === edge.id ? 'is-selected' : ''} ${hidden ? 'is-hidden' : ''}`}
                style={{ paddingLeft: '8px' }}
              >
                <button type="button" className="layer-main" onClick={() => onSelectEdge(edge.id)}>
                  <span className="layer-kind">link</span>
                  <span className="layer-name">{title}</span>
                </button>
                <div className="layer-actions">
                  <button
                    type="button"
                    className={`layer-btn ${edge.locked ? 'chosen' : ''}`}
                    aria-label={edge.locked ? `Unlock ${title}` : `Lock ${title}`}
                    onClick={() => onToggleFlags([edge.id], { locked: !edge.locked })}
                  >
                    {locked ? <Lock size={12} /> : <Unlock size={12} />}
                  </button>
                  <button
                    type="button"
                    className={`layer-btn ${edge.hidden ? 'chosen' : ''}`}
                    aria-label={edge.hidden ? `Show ${title}` : `Hide ${title}`}
                    onClick={() => onToggleFlags([edge.id], { hidden: !edge.hidden })}
                  >
                    {hidden ? <EyeOff size={12} /> : <Eye size={12} />}
                  </button>
                </div>
              </div>
            )
          })}
        </div>
      )}

      {tab === 'diagnostics' && report && (
        <div className="diagnostics-list" aria-label="Visual readability diagnostics">
          <div className="diagnostics-summary">
            <span>{report.totalDetected === 0 ? 'No readability issues found.' : `${report.totalDetected} finding(s)`}</span>
            {report.truncated && <span className="diag-cap">Showing first {report.findings.length}</span>}
          </div>
          {report.findings.map((finding, index) => (
            <button
              key={`${finding.code}-${index}`}
              type="button"
              className={`diag-item diag-${finding.severity}`}
              onClick={() => {
                if (finding.entityIds.length) onSelectEntity(finding.entityIds[0])
              }}
            >
              <strong>{finding.code.replace('_', ' ')}</strong>
              <span>{finding.message}</span>
            </button>
          ))}
        </div>
      )}
    </aside>
  )
}
