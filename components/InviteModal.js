'use client'
import { useState } from 'react'
import Modal from './Modal'

const DURATIONS = [
  { v: '1h', label: '1 hour' },
  { v: '1d', label: '1 day' },
  { v: '1w', label: '1 week' },
  { v: 'permanent', label: 'Never (permanent)' }
]

const inviteLink = code => (typeof window !== 'undefined' ? `${window.location.origin}/invite/${code}` : `/invite/${code}`)

function expiryText(expiresAt) {
  if (!expiresAt) return 'This link never expires.'
  const ms = new Date(expiresAt).getTime() - Date.now()
  if (ms <= 0) return 'This link has expired.'
  const mins = Math.round(ms / 60000)
  if (mins < 60) return `Expires in ${mins} minute${mins === 1 ? '' : 's'}.`
  const hours = Math.round(mins / 60)
  if (hours < 24) return `Expires in ${hours} hour${hours === 1 ? '' : 's'}.`
  const days = Math.round(hours / 24)
  return `Expires in ${days} day${days === 1 ? '' : 's'}.`
}

export default function InviteModal({ server, canManage, onRegenerate, onClose }) {
  const [copied, setCopied] = useState(false)
  const [duration, setDuration] = useState('permanent')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')

  function copy() {
    navigator.clipboard?.writeText(inviteLink(server.invite_code))
    setCopied(true)
    setTimeout(() => setCopied(false), 1400)
  }

  async function regenerate() {
    setBusy(true)
    setErr('')
    const e = await onRegenerate(server.id, duration)
    setBusy(false)
    if (e) setErr(e)
  }

  return (
    <Modal onClose={onClose}>
      {close => (
        <>
          <h3>Invite people to {server.name}</h3>
          <p className="note">Share this link. Anyone with it can join the server and sees the full channel history, same as Discord.</p>
          <div className="invite-box">
            <code>{inviteLink(server.invite_code)}</code>
            <button onClick={copy}>{copied ? 'Copied' : 'Copy'}</button>
          </div>
          <small className="note">{expiryText(server.invite_expires_at)}</small>
          {err && <small className="err">{err}</small>}
          {canManage && (
            <div className="invite-expiry">
              <label className="field">
                New link expires
                <select value={duration} onChange={e => setDuration(e.target.value)}>
                  {DURATIONS.map(d => <option key={d.v} value={d.v}>{d.label}</option>)}
                </select>
              </label>
              <button className="ghost" disabled={busy} onClick={regenerate}>{busy ? 'Please wait...' : 'Generate new link'}</button>
            </div>
          )}
          <button className="ghost" onClick={close}>Close</button>
        </>
      )}
    </Modal>
  )
}
