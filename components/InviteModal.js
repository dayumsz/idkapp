'use client'
import { useState } from 'react'
import Modal from './Modal'

export default function InviteModal({ server, canManage, onRegenerate, onClose }) {
  const [copied, setCopied] = useState(false)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')

  function copy() {
    navigator.clipboard?.writeText(server.invite_code)
    setCopied(true)
    setTimeout(() => setCopied(false), 1400)
  }

  async function regenerate() {
    setBusy(true)
    setErr('')
    const e = await onRegenerate(server.id)
    setBusy(false)
    if (e) setErr(e)
  }

  return (
    <Modal onClose={onClose}>
      {close => (
        <>
          <h3>Invite people to {server.name}</h3>
          <p className="note">Share this code. Anyone with it can join the server and sees the full channel history, same as Discord.</p>
          <div className="invite-box">
            <code>{server.invite_code}</code>
            <button onClick={copy}>{copied ? 'Copied' : 'Copy'}</button>
          </div>
          {err && <small className="err">{err}</small>}
          {canManage && <button className="ghost" disabled={busy} onClick={regenerate}>{busy ? 'Please wait...' : 'Generate new code'}</button>}
          <button className="ghost" onClick={close}>Close</button>
        </>
      )}
    </Modal>
  )
}
