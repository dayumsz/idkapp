'use client'
import Avatar from './Avatar'
import { Icon } from '../lib/icons'
import { topRole } from '../lib/permissions'

export default function MemberList({ members, roles, memberRoles, onlineIds, ownerId, onProfile }) {
  const rolesOf = uid => memberRoles.filter(mr => mr.user_id === uid).map(mr => mr.role_id)
  const online = members.filter(m => onlineIds.has(m.user_id))
  const offline = members.filter(m => !onlineIds.has(m.user_id))

  const groups = new Map()
  for (const m of online) {
    const top = topRole(roles, rolesOf(m.user_id))
    const key = top ? top.id : '__online'
    if (!groups.has(key)) groups.set(key, { label: top ? top.name : 'Online', color: top?.color, position: top?.position ?? -1, items: [] })
    groups.get(key).items.push(m)
  }
  const sorted = [...groups.values()].sort((a, b) => b.position - a.position)

  const Row = m => {
    const p = m.profiles
    const top = topRole(roles, rolesOf(m.user_id))
    const isOffline = !onlineIds.has(m.user_id)
    return (
      <div key={m.user_id} className={`member-row ${isOffline ? 'offline' : ''}`} onClick={() => onProfile(p, roles.filter(r => !r.is_default && rolesOf(m.user_id).includes(r.id)))}>
        <Avatar url={p.avatar_url} name={p.display_name} size={32} />
        {!isOffline && <i className="online-dot" />}
        <b style={top ? { color: top.color } : undefined}>{p.display_name}</b>
        {m.user_id === ownerId && <span className="owner-badge" title="Server owner"><Icon n="crown" size={12} /></span>}
      </div>
    )
  }

  return (
    <div className="members">
      {sorted.map(g => (
        <div key={g.label}>
          <h5 style={g.color ? { color: g.color } : undefined}>{g.label} — {g.items.length}</h5>
          {g.items.map(Row)}
        </div>
      ))}
      {offline.length > 0 && (
        <div>
          <h5>Offline — {offline.length}</h5>
          {offline.map(Row)}
        </div>
      )}
    </div>
  )
}
