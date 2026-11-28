'use client'
import { useState } from 'react'
import Modal from './Modal'
import Avatar from './Avatar'

export default function ProfileCard({ profile, isMe, roles, onEdit, onClose }) {
  const [copied, setCopied] = useState(false)
  const since = profile.created_at
    ? new Date(profile.created_at).toLocaleDateString('en-US', { day: '2-digit', month: 'long', year: 'numeric' })
    : null

  function copy() {
    navigator.clipboard?.writeText(profile.public_id)
    setCopied(true)
    setTimeout(() => setCopied(false), 1400)
  }

  return (
    <Modal onClose={onClose} className="pcard" style={profile.card_color ? { background: profile.card_color } : undefined}>
      {close => (
        <>
          <div className="banner">
            {profile.banner_url
              ? <img src={profile.banner_url} alt="" />
              : <div className="banner-fallback" style={profile.accent_color ? { background: profile.accent_color } : undefined} />}
            <button className="x" onClick={close}>Close</button>
          </div>
          <div className="pavatar">
            <Avatar url={profile.avatar_url} name={profile.display_name} size={92} />
          </div>
          <div className="pbody">
            <h2>{profile.display_name}</h2>
            <button className="idchip" onClick={copy}>
              {copied ? 'Copied' : `# ${profile.public_id}`}
            </button>
            {roles && roles.length > 0 && (
              <div className="section">
                <h4>ROLES</h4>
                <div className="role-badges">
                  {roles.map(r => (
                    <span key={r.id} className="role-badge" style={{ color: r.color }}><i style={{ background: r.color }} />{r.name}</span>
                  ))}
                </div>
              </div>
            )}
            <div className="section">
              <h4>ABOUT ME</h4>
              <p>{profile.bio || 'No bio yet.'}</p>
            </div>
            {since && (
              <div className="section">
                <h4>MEMBER SINCE</h4>
                <p>{since}</p>
              </div>
            )}
            {isMe && (
              <button onClick={() => { close(); setTimeout(onEdit, 190) }}>
                Edit profile
              </button>
            )}
          </div>
        </>
      )}
    </Modal>
  )
}
