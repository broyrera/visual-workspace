import { useEffect, useRef, useState } from 'react'
import type { DocumentSnapshot } from '../domain.ts'
import { computeCompositionLayout } from '../composition-layout.ts'
import { browserElkLayoutProvider, layoutBoard } from '../layout.ts'
import {
  CanvasActionAdapter,
  type EditorStore,
  type CanvasRenderAction,
  type ViewportController,
} from './canvas-actions.ts'
import {
  CanvasBridgeClient,
  loadSavedBridgeConfig,
  type BridgeClientSnapshot,
} from './bridge-client.ts'

export function useCanvasBridge(deps: {
  enabled: boolean
  editor: EditorStore
  backupBeforeReplace: (snapshot: DocumentSnapshot) => Promise<void>
  viewportController: ViewportController
  renderCanvas: CanvasRenderAction
  onNotice?: (message: string) => void
}) {
  const depsRef = useRef(deps)
  depsRef.current = deps

  const clientRef = useRef<CanvasBridgeClient | null>(null)
  if (deps.enabled && !clientRef.current) {
    const saved = loadSavedBridgeConfig()
    const adapter = new CanvasActionAdapter({
      editor: deps.editor,
      backupBeforeReplace: snapshot => depsRef.current.backupBeforeReplace(snapshot),
      layoutProvider: browserElkLayoutProvider,
      runHierarchyLayout: (board, scope, ids, direction, spacing, levels) =>
        layoutBoard(board, scope, ids, new Map(), direction, spacing, levels),
      runCompositionLayout: (board, request) => computeCompositionLayout(board, request),
      viewportController: {
        fitBoard: () => depsRef.current.viewportController.fitBoard(),
        fitEntities: ids => depsRef.current.viewportController.fitEntities(ids),
        focusEntity: id => depsRef.current.viewportController.focusEntity(id),
        selectEntities: ids => depsRef.current.viewportController.selectEntities(ids),
      },
      renderCanvas: (request, state) => depsRef.current.renderCanvas(request, state),
      onNotice: message => depsRef.current.onNotice?.(message),
    })
    clientRef.current = new CanvasBridgeClient(adapter, deps.editor, {
      token: saved.token,
      port: saved.port,
    })
  }

  const [snapshot, setSnapshot] = useState<BridgeClientSnapshot | null>(() => clientRef.current?.getSnapshot() ?? null)

  useEffect(() => {
    const client = clientRef.current
    if (!client) return
    const unsubscribe = client.subscribe(setSnapshot)
    const saved = loadSavedBridgeConfig()
    if (saved.autoConnect && saved.token) {
      client.connect(saved.token, saved.port)
    }
    return () => {
      unsubscribe()
      client.dispose()
    }
  }, [])

  return {
    snapshot,
    connect: (token: string, port: number) => clientRef.current?.connect(token, port),
    disconnect: () => clientRef.current?.disconnect(),
  }
}
