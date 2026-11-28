'use client'
import Avatar from './Avatar'
import { Icon } from '../lib/icons'

export default function ServerRail({ servers, activeServerId, homeUnread, onSelect, onAddServer }) {
  return (
    <div className="rail">
      <div className={`rail-item ${activeServerId === null ? 'on' : ''}`} title="Direct Messages" onClick={() => onSelect(null)}>
        <Icon n="message" size={22} />
        {homeUnread > 0 && <i className="rail-badge">{homeUnread > 99 ? '99+' : homeUnread}</i>}
      </div>
      <div className="rail-sep" />
      {servers.map(s => (
        <div key={s.id} className={`rail-item ${activeServerId === s.id ? 'on' : ''}`} title={s.name} onClick={() => onSelect(s.id)}>
          {s.icon_url ? <img src={s.icon_url} alt="" /> : (s.name || '?').slice(0, 2).toUpperCase()}
        </div>
      ))}
      <div className={`rail-item add`} title="Add a server" onClick={onAddServer}>
        <Icon n="plus" size={22} />
      </div>
    </div>
  )
}
