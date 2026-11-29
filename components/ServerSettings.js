'use client'
import { useEffect, useMemo, useState } from 'react'
import { supabase } from '../lib/supabase'
import { PERMS, PERM_LIST, ROLE_COLORS, can } from '../lib/permissions'
import Avatar from './Avatar'
import Cropper from './Cropper'
import { Icon } from '../lib/icons'

const INVITE_DURATIONS = [
  { v: '1h', label: '1 hour' },
  { v: '1d', label: '1 day' },
  { v: '1w', label: '1 week' },
  { v: 'permanent', label: 'Never (permanent)' }
]
const inviteLink = code => (typeof window !== 'undefined' ? `${window.location.origin}/invite/${code}` : `/invite/${code}`)
function inviteExpiryText(expiresAt) {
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

function OverviewTab({ server, canManageServer, isOwner, actions, setErr }) {
  const [name, setName] = useState(server.name)
  const [crop, setCrop] = useState(null)
  const [busy, setBusy] = useState(false)
  const [duration, setDuration] = useState('permanent')

  const pickIcon = e => {
    const f = e.target.files[0]
    e.target.value = ''
    if (f && ['image/png', 'image/jpeg'].includes(f.type)) setCrop(f)
  }

  async function saveIcon(icon) {
    setCrop(null)
    setBusy(true)
    const e = await actions.setServerIcon(server.id, icon)
    setBusy(false)
    if (e) setErr(e)
  }

  async function saveName() {
    if (name.trim() === server.name) return
    setBusy(true)
    const e = await actions.renameServer(server.id, name)
    setBusy(false)
    if (e) setErr(e)
  }

  async function regen() {
    setBusy(true)
    const e = await actions.regenerateInvite(server.id, duration)
    setBusy(false)
    if (e) setErr(e)
  }

  async function del() {
    if (!confirm(`Delete "${server.name}" forever? This removes every channel and message in it.`)) return
    setBusy(true)
    const e = await actions.deleteServer(server.id)
    setBusy(false)
    if (e) setErr(e)
  }

  return (
    <>
      <h3>Overview</h3>
      <div className="gicon">
        {canManageServer ? (
          <label className="gpic editable">
            <Avatar url={server.icon_url} name={server.name} size={72} />
            <span className="overlay">Icon</span>
            <input type="file" hidden accept="image/png,image/jpeg" disabled={busy} onChange={pickIcon} />
          </label>
        ) : <div className="gpic"><Avatar url={server.icon_url} name={server.name} size={72} /></div>}
        {canManageServer && server.icon_url && (
          <button className="ghost" disabled={busy} onClick={() => saveIcon(null)}>Remove icon</button>
        )}
      </div>
      <label className="field">
        Server name
        <input value={name} maxLength={60} disabled={!canManageServer} onChange={e => setName(e.target.value)} onBlur={saveName} />
      </label>
      <label className="field">
        Invite link
        <div className="invite-box">
          <code>{inviteLink(server.invite_code)}</code>
          <button className="ghost" onClick={() => navigator.clipboard?.writeText(inviteLink(server.invite_code))}>Copy</button>
        </div>
        <small className="note">{inviteExpiryText(server.invite_expires_at)}</small>
      </label>
      {canManageServer && (
        <div className="invite-expiry">
          <label className="field">
            New link expires
            <select value={duration} onChange={e => setDuration(e.target.value)}>
              {INVITE_DURATIONS.map(d => <option key={d.v} value={d.v}>{d.label}</option>)}
            </select>
          </label>
          <button className="ghost" disabled={busy} onClick={regen}>{busy ? 'Please wait...' : 'Generate new link'}</button>
        </div>
      )}
      {isOwner && (
        <>
          <h5 className="flat">Danger zone</h5>
          <button className="danger ghost" disabled={busy} onClick={del}>Delete server</button>
        </>
      )}
      {crop && <Cropper file={crop} onCancel={() => setCrop(null)} onConfirm={saveIcon} />}
    </>
  )
}

function RolesTab({ server, roles, canManageRoles, actions, setErr }) {
  const everyone = roles.find(r => r.is_default)
  const others = useMemo(() => roles.filter(r => !r.is_default).sort((a, b) => b.position - a.position), [roles])
  const [selectedId, setSelectedId] = useState(everyone?.id || null)
  const selected = roles.find(r => r.id === selectedId) || everyone
  const [name, setName] = useState(selected?.name || '')
  const [color, setColor] = useState(selected?.color || ROLE_COLORS[0])
  const [perms, setPerms] = useState(selected?.permissions || 0)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    setName(selected?.name || '')
    setColor(selected?.color || ROLE_COLORS[0])
    setPerms(selected?.permissions || 0)
  }, [selected?.id, selected?.name, selected?.color, selected?.permissions])

  async function create() {
    setBusy(true)
    const r = await actions.createRole(server.id, 'new role')
    setBusy(false)
    if (r.error) setErr(r.error)
    else setSelectedId(r.data)
  }

  async function save() {
    setBusy(true)
    const e = await actions.updateRole(selected.id, name, color, perms)
    setBusy(false)
    if (e) setErr(e)
  }

  async function del() {
    if (!confirm(`Delete the role "${selected.name}"?`)) return
    setBusy(true)
    const e = await actions.deleteRole(selected.id)
    setBusy(false)
    if (e) setErr(e)
    else setSelectedId(everyone?.id || null)
  }

  async function move(role, dir) {
    const idx = others.findIndex(r => r.id === role.id)
    const other = others[idx + dir]
    if (!other) return
    await actions.reorderRole(role.id, other.position)
    await actions.reorderRole(other.id, role.position)
  }

  const togglePerm = bit => setPerms(p => (p & bit ? p & ~bit : p | bit))

  return (
    <>
      <h3>Roles</h3>
      <p className="note">Roles grant permissions across the whole server. Everyone implicitly has the @everyone role.</p>
      <div className="two-col">
        <div>
          <div className="role-list">
            {others.map((r, i) => (
              <div key={r.id} className={`role-item ${selectedId === r.id ? 'on' : ''}`} onClick={() => setSelectedId(r.id)}>
                <i className="role-dot" style={{ background: r.color }} />
                <span>{r.name}</span>
                {canManageRoles && (
                  <div className="order-btns" onClick={e => e.stopPropagation()}>
                    <button disabled={i === 0} onClick={() => move(r, -1)}><Icon n="chevronUp" size={13} /></button>
                    <button disabled={i === others.length - 1} onClick={() => move(r, 1)}><Icon n="chevronDown" size={13} /></button>
                  </div>
                )}
              </div>
            ))}
            {everyone && (
              <div className={`role-item ${selectedId === everyone.id ? 'on' : ''}`} onClick={() => setSelectedId(everyone.id)}>
                <i className="role-dot" style={{ background: everyone.color }} />
                <span>@everyone</span>
              </div>
            )}
          </div>
          {canManageRoles && <button className="ghost" style={{ width: '100%', marginTop: 8 }} disabled={busy} onClick={create}>+ Create role</button>}
        </div>
        <div>
          {selected && (
            <>
              <label className="field">
                Role name
                <input value={name} disabled={!canManageRoles || selected.is_default} maxLength={40} onChange={e => setName(e.target.value)} />
              </label>
              {!selected.is_default && (
                <label className="field">
                  Color
                  <div className="color-grid">
                    {ROLE_COLORS.map(c => (
                      <button key={c} type="button" className={`color-dot ${color === c ? 'on' : ''}`} style={{ background: c }} disabled={!canManageRoles} onClick={() => setColor(c)} />
                    ))}
                  </div>
                </label>
              )}
              <h5 className="flat">Permissions</h5>
              {PERM_LIST.map(p => (
                <div key={p.bit} className="perm-row">
                  <div className="txt"><b>{p.name}</b><small>{p.hint}</small></div>
                  <button type="button" className={`switch ${perms & p.bit ? 'on' : ''}`} disabled={!canManageRoles} onClick={() => togglePerm(p.bit)} />
                </div>
              ))}
              {canManageRoles && (
                <div className="row-btns">
                  <button disabled={busy} onClick={save}>Save changes</button>
                  {!selected.is_default && <button className="danger ghost" disabled={busy} onClick={del}>Delete role</button>}
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </>
  )
}

function MembersTab({ server, members, roles, memberRoles, canManageRoles, canKick, actions, setErr }) {
  const assignable = roles.filter(r => !r.is_default)
  const [busy, setBusy] = useState(null)

  async function toggleRole(uid, roleId, has) {
    setBusy(`${uid}:${roleId}`)
    const e = has ? await actions.unassignRole(server.id, uid, roleId) : await actions.assignRole(server.id, uid, roleId)
    setBusy(null)
    if (e) setErr(e)
  }

  async function kick(uid) {
    if (!confirm('Remove this member from the server?')) return
    const e = await actions.kickMember(server.id, uid)
    if (e) setErr(e)
  }

  return (
    <>
      <h3>Members ({members.length})</h3>
      {members.map(m => {
        const p = m.profiles
        const mine = memberRoles.filter(mr => mr.user_id === m.user_id).map(mr => mr.role_id)
        const isOwner = m.user_id === server.owner_id
        return (
          <div key={m.user_id} className="member-manage-row">
            <div className="who">
              <Avatar url={p.avatar_url} name={p.display_name} size={28} />
              <span>{p.display_name}{isOwner && ' 👑'}</span>
            </div>
            <div className="chips">
              {assignable.filter(r => mine.includes(r.id)).map(r => (
                <span key={r.id} className="chip-x" style={{ color: r.color, borderColor: r.color }}>
                  {r.name}
                  {canManageRoles && <button disabled={busy === `${m.user_id}:${r.id}`} onClick={() => toggleRole(m.user_id, r.id, true)}>×</button>}
                </span>
              ))}
            </div>
            {canManageRoles && assignable.some(r => !mine.includes(r.id)) && (
              <select value="" disabled={busy?.startsWith(m.user_id)} onChange={e => e.target.value && toggleRole(m.user_id, e.target.value, false)}>
                <option value="">+ Add role</option>
                {assignable.filter(r => !mine.includes(r.id)).map(r => <option key={r.id} value={r.id}>{r.name}</option>)}
              </select>
            )}
            {canKick && !isOwner && <button className="ghost danger" style={{ padding: '5px 10px', fontSize: 12 }} onClick={() => kick(m.user_id)}>Kick</button>}
          </div>
        )
      })}
    </>
  )
}

function WebhooksTab({ channels, canManageWebhooks, uid, setErr }) {
  const [channelId, setChannelId] = useState(channels[0]?.id || '')
  const [hooks, setHooks] = useState([])
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const [origin, setOrigin] = useState('')

  useEffect(() => { setOrigin(window.location.origin) }, [])

  const load = async cid => {
    if (!cid) return setHooks([])
    const { data, error } = await supabase.from('webhooks').select('*').eq('channel_id', cid).order('created_at')
    if (!error) setHooks(data || [])
  }
  useEffect(() => { load(channelId) }, [channelId]) // eslint-disable-line react-hooks/exhaustive-deps

  async function create() {
    if (!name.trim() || !channelId) return
    setBusy(true)
    const { error } = await supabase.from('webhooks').insert({ channel_id: channelId, name: name.trim(), created_by: uid })
    setBusy(false)
    if (error) setErr(error.message)
    else { setName(''); load(channelId) }
  }

  async function del(id) {
    const { error } = await supabase.from('webhooks').delete().eq('id', id)
    if (error) setErr(error.message)
    else load(channelId)
  }

  if (!channels.length) return <><h3>Webhooks</h3><p className="note">Create a text channel first.</p></>

  return (
    <>
      <h3>Webhooks</h3>
      <p className="note">Any external service can POST a message to a webhook URL without logging in - same as Discord.</p>
      <label className="field">
        Channel
        <select value={channelId} onChange={e => setChannelId(e.target.value)}>
          {channels.map(c => <option key={c.id} value={c.id}># {c.name}</option>)}
        </select>
      </label>
      {hooks.map(h => (
        <div key={h.id} className="webhook-item">
          <div className="wh-head">
            <Avatar url={h.avatar_url} name={h.name} size={32} />
            <b>{h.name}</b>
            {canManageWebhooks && <button className="ghost danger" style={{ padding: '5px 10px', fontSize: 12 }} onClick={() => del(h.id)}>Delete</button>}
          </div>
          <div className="webhook-url">
            <code>{origin}/api/webhooks/{h.token}</code>
            <button className="ghost" style={{ padding: '6px 10px', fontSize: 12 }} onClick={() => navigator.clipboard?.writeText(`${origin}/api/webhooks/${h.token}`)}>Copy</button>
          </div>
          <small>POST JSON: {'{ "content": "hello", "username": "optional", "avatar_url": "optional" }'}</small>
        </div>
      ))}
      {canManageWebhooks && (
        <div className="row-btns">
          <input value={name} maxLength={40} onChange={e => setName(e.target.value)} placeholder="New webhook name" />
          <button disabled={busy || !name.trim()} onClick={create}>Create</button>
        </div>
      )}
    </>
  )
}

export default function ServerSettings({ server, uid, isOwner, myPerms, roles, members, memberRoles, channels, actions, initialTab, onClose }) {
  const [tab, setTab] = useState(initialTab || (can(myPerms, PERMS.MANAGE_SERVER) ? 'overview' : 'roles'))
  const [err, setErr] = useState('')
  const canManageServer = isOwner || can(myPerms, PERMS.MANAGE_SERVER)
  const canManageRoles = isOwner || can(myPerms, PERMS.MANAGE_ROLES)
  const canManageWebhooks = isOwner || can(myPerms, PERMS.MANAGE_WEBHOOKS)
  const canKick = isOwner || can(myPerms, PERMS.KICK_MEMBERS)
  const textChannels = channels.filter(c => c.channel_type === 'text')

  const tabs = [
    canManageServer && { id: 'overview', label: 'Overview' },
    { id: 'roles', label: 'Roles' },
    { id: 'members', label: 'Members' },
    canManageWebhooks && { id: 'webhooks', label: 'Webhooks' }
  ].filter(Boolean)

  return (
    <div className="modal settings-overlay" onMouseDown={e => e.target === e.currentTarget && onClose()}>
      <div className="card settings-modal">
        <div className="settings-nav">
          <h4>{server.name}</h4>
          {tabs.map(t => <button key={t.id} className={tab === t.id ? 'on' : ''} onClick={() => setTab(t.id)}>{t.label}</button>)}
        </div>
        <div className="settings-body">
          <button className="settings-close" onClick={onClose}>✕</button>
          {tab === 'overview' && canManageServer && <OverviewTab server={server} canManageServer={canManageServer} isOwner={isOwner} actions={actions} setErr={setErr} />}
          {tab === 'roles' && <RolesTab server={server} roles={roles} canManageRoles={canManageRoles} actions={actions} setErr={setErr} />}
          {tab === 'members' && <MembersTab server={server} members={members} roles={roles} memberRoles={memberRoles} canManageRoles={canManageRoles} canKick={canKick} actions={actions} setErr={setErr} />}
          {tab === 'webhooks' && canManageWebhooks && <WebhooksTab channels={textChannels} canManageWebhooks={canManageWebhooks} uid={uid} setErr={setErr} />}
          {err && <small className="err">{err}</small>}
        </div>
      </div>
    </div>
  )
}
