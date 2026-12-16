import { useState } from 'react'
import { Dialog } from './editor-ui'
import { renderNotes } from './renderers'

export function NotesDialog({ title, value, save, close, preview }: {
  title: string; value: string; save: (value: string) => void; close: () => void
  preview?: { shown: boolean; toggle: (value: string) => void }
}) {
  const [draft, setDraft] = useState(value)
  return <Dialog title="Notes" close={close}>
    <form onSubmit={event => { event.preventDefault(); save(draft) }}>
      <p className="notes-subject">{title}</p>
      <label>Note in Markdown<textarea autoFocus rows={6} value={draft} onChange={event => setDraft(event.target.value)} /></label>
      {draft.trim() && <div className="notes-preview" aria-label="Note preview"
        dangerouslySetInnerHTML={{ __html: renderNotes(draft) }} />}
      <div className="dialog-actions">
        <button className="primary" type="submit">Save note</button>
        {preview && <button type="button" onClick={() => preview.toggle(draft)}>
          {preview.shown ? 'Hide note on canvas' : 'Show note on canvas'}
        </button>}
      </div>
    </form>
  </Dialog>
}
