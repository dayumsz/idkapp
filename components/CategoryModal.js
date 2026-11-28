'use client'
import { useState } from 'react'
import Modal from './Modal'

export default function CategoryModal({ category, onCreate, onRename, onClose }) {
  const editing = !!category
  const [name, setName] = useState(category?.name || '')
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)

  async function submit(close) {
    setBusy(true)
    setErr('')
    const e = editing ? await onRename(category.id, name) : await onCreate(name)
    setBusy(false)
    if (e) setErr(e)
    else close()
  }

  return (
    <Modal onClose={onClose}>
      {close => (
        <>
          <h3>{editing ? 'Rename category' : 'Create category'}</h3>
          <input value={name} maxLength={60} onChange={e => setName(e.target.value)} placeholder="New category" autoFocus />
          {err && <small className="err">{err}</small>}
          <button disabled={busy || !name.trim()} onClick={() => submit(close)}>{busy ? 'Please wait...' : editing ? 'Save' : 'Create category'}</button>
          <button className="ghost" disabled={busy} onClick={close}>Cancel</button>
        </>
      )}
    </Modal>
  )
}
