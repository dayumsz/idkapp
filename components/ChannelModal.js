'use client'
import { useState } from 'react'
import Modal from './Modal'
import { Icon } from '../lib/icons'

export default function ChannelModal({ channel, categories, defaultCategoryId, onCreate, onRename, onMove, onClose }) {
  const editing = !!channel
  const [name, setName] = useState(channel?.name || '')
  const [type, setType] = useState(channel?.channel_type || 'text')
  const [categoryId, setCategoryId] = useState(editing ? (channel.category_id || '') : (defaultCategoryId || ''))
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)

  async function submit(close) {
    setBusy(true)
    setErr('')
    let e = null
    if (editing) {
      if (name.trim() !== channel.name) e = await onRename(channel.id, name)
      if (!e && categoryId !== (channel.category_id || '')) e = await onMove(channel.id, categoryId || null)
    } else {
      e = await onCreate(name, type, categoryId || null)
    }
    setBusy(false)
    if (e) setErr(e)
    else close()
  }

  return (
    <Modal onClose={onClose}>
      {close => (
        <>
          <h3>{editing ? 'Edit channel' : 'Create channel'}</h3>
          {!editing && (
            <div className="type-choice">
              <button type="button" className={`type-opt ${type === 'text' ? 'on' : ''}`} onClick={() => setType('text')}>
                <Icon n="hash" size={20} />
                <b>Text</b>
                <small>Send messages, images and GIFs</small>
              </button>
              <button type="button" className={`type-opt ${type === 'voice' ? 'on' : ''}`} onClick={() => setType('voice')}>
                <Icon n="speaker" size={20} />
                <b>Voice</b>
                <small>Hang out together with voice</small>
              </button>
            </div>
          )}
          <label className="field">
            Channel name
            <input value={name} maxLength={60} onChange={e => setName(e.target.value)} placeholder="new-channel" autoFocus />
          </label>
          {categories.length > 0 && (
            <label className="field">
              Category
              <select value={categoryId} onChange={e => setCategoryId(e.target.value)}>
                <option value="">No category</option>
                {categories.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </label>
          )}
          {err && <small className="err">{err}</small>}
          <button disabled={busy || !name.trim()} onClick={() => submit(close)}>{busy ? 'Please wait...' : editing ? 'Save' : 'Create channel'}</button>
          <button className="ghost" disabled={busy} onClick={close}>Cancel</button>
        </>
      )}
    </Modal>
  )
}
