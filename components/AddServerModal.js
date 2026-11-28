'use client'
import { useMemo, useState } from 'react'
import Modal from './Modal'
import Avatar from './Avatar'
import Cropper from './Cropper'

const ICON_TYPES = ['image/png', 'image/jpeg']

export default function AddServerModal({ onCreate, onJoin, onClose }) {
  const [mode, setMode] = useState('create')
  const [name, setName] = useState('')
  const [code, setCode] = useState('')
  const [icon, setIcon] = useState(null)
  const [crop, setCrop] = useState(null)
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const preview = useMemo(() => (icon ? URL.createObjectURL(icon.m) : null), [icon])

  const pickIcon = e => {
    const f = e.target.files[0]
    e.target.value = ''
    if (f && ICON_TYPES.includes(f.type)) setCrop(f)
    else if (f) setErr('Only PNG or JPEG images')
  }

  async function submit() {
    setBusy(true)
    setErr('')
    const e = mode === 'create' ? await onCreate(name, icon) : await onJoin(code)
    setBusy(false)
    if (e) setErr(e)
  }

  return (
    <>
      <Modal onClose={onClose}>
        {close => (
          <>
            <h3>{mode === 'create' ? 'Create a server' : 'Join a server'}</h3>
            <div className="type-choice">
              <button type="button" className={`type-opt ${mode === 'create' ? 'on' : ''}`} onClick={() => { setMode('create'); setErr('') }}>
                <b>Create</b>
                <small>Start a brand new server</small>
              </button>
              <button type="button" className={`type-opt ${mode === 'join' ? 'on' : ''}`} onClick={() => { setMode('join'); setErr('') }}>
                <b>Join</b>
                <small>Use an invite code</small>
              </button>
            </div>
            {mode === 'create' ? (
              <>
                <div className="gicon">
                  <label className="gpic editable">
                    <Avatar url={preview} name={name || 'S'} size={72} />
                    <span className="overlay">Icon</span>
                    <input type="file" hidden accept="image/png,image/jpeg" onChange={pickIcon} />
                  </label>
                  <div className="gside">
                    <label className="attach">
                      {icon ? 'Change icon' : 'Add icon'}
                      <input type="file" hidden accept="image/png,image/jpeg" onChange={pickIcon} />
                    </label>
                    {icon && <button className="ghost" onClick={() => setIcon(null)}>Remove</button>}
                  </div>
                </div>
                <input value={name} maxLength={60} onChange={e => setName(e.target.value)} placeholder="Server name" />
              </>
            ) : (
              <input value={code} maxLength={8} onChange={e => setCode(e.target.value.toUpperCase())} placeholder="Invite code" />
            )}
            {err && <small className="err">{err}</small>}
            <button disabled={busy || (mode === 'create' ? !name.trim() : !code.trim())} onClick={submit}>
              {busy ? 'Please wait...' : mode === 'create' ? 'Create server' : 'Join server'}
            </button>
            <button className="ghost" disabled={busy} onClick={close}>Cancel</button>
          </>
        )}
      </Modal>
      {crop && <Cropper file={crop} onCancel={() => setCrop(null)} onConfirm={f => { setIcon(f); setCrop(null) }} />}
    </>
  )
}
