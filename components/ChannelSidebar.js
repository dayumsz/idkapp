'use client'
import { useState } from 'react'
import Avatar from './Avatar'
import { Icon } from '../lib/icons'

function ChannelRow({ ch, active, connected, count, participants, canManage, onSelect, onRename, onDelete }) {
  const [menu, setMenu] = useState(false)
  const voice = ch.channel_type === 'voice'
  return (
    <div>
      <div className={`ch-row ${active ? 'on' : ''} ${voice && connected ? 'voice-on' : ''}`} onClick={onSelect}>
        <Icon n={voice ? 'speaker' : 'hash'} size={18} />
        <span title={ch.name}>{ch.name}</span>
        {voice && count > 0 && <small className="count">{count}</small>}
        {canManage && (
          <div className="ch-more" onClick={e => e.stopPropagation()}>
            <button title="Edit channel" onClick={() => setMenu(v => !v)}><Icon n="dots" size={14} /></button>
          </div>
        )}
      </div>
      {voice && count > 0 && (
        <div className="ch-voice-users">
          {participants.map(p => (
            <div key={p.id} className="ch-voice-user">
              <Avatar url={p.avatar_url} name={p.display_name} size={18} />
              <span>{p.display_name}</span>
            </div>
          ))}
        </div>
      )}
      {menu && (
        <>
          <div className="menu-dismiss" onClick={() => setMenu(false)} />
          <div className="message-menu" style={{ position: 'relative', zIndex: 1000, margin: '2px 10px' }}>
            <button onClick={() => { setMenu(false); onRename() }}>Rename channel</button>
            <button className="danger" onClick={() => { setMenu(false); onDelete() }}>Delete channel</button>
          </div>
        </>
      )}
    </div>
  )
}

function CategoryBlock({ cat, channels, collapsed, onToggle, canManage, activeId, call, rooms, onSelectChannel, onJoinVoice, onCreateChannel, onRenameChannel, onDeleteChannel, onRenameCategory, onDeleteCategory }) {
  const [menu, setMenu] = useState(false)
  return (
    <div className="cat">
      {cat && (
        <div className={`cat-head ${collapsed ? 'collapsed' : ''}`} onClick={onToggle}>
          <Icon n="chevronDown" size={12} />
          <span>{cat.name}</span>
          {canManage && (
            <div className="cat-add" onClick={e => e.stopPropagation()}>
              <button className="iconbtn" style={{ width: 20, height: 20 }} title="Create channel" onClick={() => onCreateChannel(cat.id)}><Icon n="plus" size={13} /></button>
              <button className="iconbtn" style={{ width: 20, height: 20 }} title="Category options" onClick={() => setMenu(v => !v)}><Icon n="dots" size={13} /></button>
            </div>
          )}
        </div>
      )}
      {menu && (
        <>
          <div className="menu-dismiss" onClick={() => setMenu(false)} />
          <div className="message-menu" style={{ position: 'relative', zIndex: 1000, margin: '2px 10px' }}>
            <button onClick={() => { setMenu(false); onRenameCategory() }}>Rename category</button>
            <button className="danger" onClick={() => { setMenu(false); onDeleteCategory() }}>Delete category</button>
          </div>
        </>
      )}
      {!collapsed && channels.map(ch => (
        <ChannelRow
          key={ch.id}
          ch={ch}
          active={ch.channel_type === 'text' && ch.id === activeId}
          connected={ch.id === call}
          count={(rooms[ch.id] || []).length}
          participants={(rooms[ch.id] || []).map(id => (ch.members || []).find(m => m.profiles.id === id)?.profiles).filter(Boolean)}
          canManage={canManage}
          onSelect={() => (ch.channel_type === 'voice' ? onJoinVoice(ch.id) : onSelectChannel(ch.id))}
          onRename={() => onRenameChannel(ch)}
          onDelete={() => onDeleteChannel(ch)}
        />
      ))}
    </div>
  )
}

export default function ChannelSidebar({ server, channels, categories, activeId, call, rooms, canManageChannels, onSelectChannel, onJoinVoice, onCreateChannel, onRenameChannel, onDeleteChannel, onCreateCategory, onRenameCategory, onDeleteCategory }) {
  const [collapsed, setCollapsed] = useState(() => new Set())
  const toggle = id => setCollapsed(s => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n })
  const byCat = id => channels.filter(c => (c.category_id || null) === id).sort((a, b) => a.position - b.position)
  const uncategorized = byCat(null)
  const cats = [...categories].sort((a, b) => a.position - b.position)

  return (
    <div className="pane">
      {uncategorized.length > 0 && (
        <CategoryBlock
          cat={null}
          channels={uncategorized}
          collapsed={false}
          canManage={canManageChannels}
          activeId={activeId}
          call={call}
          rooms={rooms}
          onSelectChannel={onSelectChannel}
          onJoinVoice={onJoinVoice}
          onRenameChannel={onRenameChannel}
          onDeleteChannel={onDeleteChannel}
        />
      )}
      {cats.map(cat => (
        <CategoryBlock
          key={cat.id}
          cat={cat}
          channels={byCat(cat.id)}
          collapsed={collapsed.has(cat.id)}
          onToggle={() => toggle(cat.id)}
          canManage={canManageChannels}
          activeId={activeId}
          call={call}
          rooms={rooms}
          onSelectChannel={onSelectChannel}
          onJoinVoice={onJoinVoice}
          onCreateChannel={onCreateChannel}
          onRenameChannel={onRenameChannel}
          onDeleteChannel={onDeleteChannel}
          onRenameCategory={() => onRenameCategory(cat)}
          onDeleteCategory={() => onDeleteCategory(cat)}
        />
      ))}
      {channels.length === 0 && <p className="empty-channels">No channels yet.</p>}
      {canManageChannels && (
        <div style={{ display: 'flex', gap: 6, padding: '10px 10px 0' }}>
          <button className="ghost" style={{ flex: 1, fontSize: 12, padding: '8px' }} onClick={() => onCreateChannel(null)}>+ Channel</button>
          <button className="ghost" style={{ flex: 1, fontSize: 12, padding: '8px' }} onClick={onCreateCategory}>+ Category</button>
        </div>
      )}
    </div>
  )
}
