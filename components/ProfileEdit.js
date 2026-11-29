'use client'
import { useMemo, useState } from 'react'
import { supabase } from '../lib/supabase'
import Modal from './Modal'
import Avatar from './Avatar'
import Cropper from './Cropper'
import { shrinkBanner } from '../lib/image'
import { upload, uploadAvatar } from '../lib/upload'
import { cardTextVars } from '../lib/color'

const AVATAR_TYPES = ['image/png', 'image/jpeg', 'image/gif']
const MAX_GIF = 5 * 1024 * 1024
const BANNER_TYPES = ['image/png', 'image/jpeg', 'image/gif']
// a||b -> solid color, a&&b -> gradient along deg, neither -> '' (caller falls back to the default look)
const twoStop = (a, b, deg) => (a && b ? `linear-gradient(${deg}deg,${a},${b})` : a || b || '')

// Discord-style picker: a box previewing the gradient, plus two small swatch buttons that
// each open the native color picker and take on whatever color gets chosen there.
function GradientPicker({ a, b, onA, onB, deg, shape }) {
  const bg = twoStop(a, b, deg)
  return (
    <div className="grad-picker">
      <div className={`grad-preview ${shape}`} style={bg ? { background: bg } : undefined} />
      <div className="grad-dots">
        <label className="grad-dot" style={{ background: a || 'var(--panel)' }}>
          <input type="color" value={a || '#5865f2'} onChange={e => onA(e.target.value)} />
        </label>
        <label className="grad-dot" style={{ background: b || 'var(--panel)' }}>
          <input type="color" value={b || '#5865f2'} onChange={e => onB(e.target.value)} />
        </label>
        {(a || b) && <button type="button" className="ghost grad-reset" onClick={() => { onA(''); onB('') }}>Reset</button>}
      </div>
    </div>
  )
}

export default function ProfileEdit({ me, onClose }) {
  const [name, setName] = useState(me.display_name)
  const [bio, setBio] = useState(me.bio || '')
  // profile color (banner fallback): left -> right gradient
  const [accentA, setAccentA] = useState(me.accent_color || '')
  const [accentB, setAccentB] = useState(me.accent_color2 || '')
  // card color: top -> bottom gradient
  const [cardTop, setCardTop] = useState(me.card_color || '')
  const [cardBottom, setCardBottom] = useState(me.card_color2 || '')
  const [avatar, setAvatar] = useState(null)
  const [banner, setBanner] = useState(null)
  const [crop, setCrop] = useState(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const avatarSrc = useMemo(() => (avatar ? URL.createObjectURL(avatar.gif || avatar.m) : me.avatar_url), [avatar, me.avatar_url])
  const bannerSrc = useMemo(() => (banner ? URL.createObjectURL(banner) : me.banner_url), [banner, me.banner_url])
  const accentBg = twoStop(accentA, accentB, 90)
  const cardBg = twoStop(cardTop, cardBottom, 180)
  const textVars = cardTextVars(cardTop, cardBottom) // keeps the name/bio readable on a light or dark custom card color

  const pick = (types, set) => e => {
    const f = e.target.files[0]
    e.target.value = ''
    if (f && types.includes(f.type)) set(f)
  }

  const pickAvatar = e => {
    const f = e.target.files[0]
    e.target.value = ''
    if (!f || !AVATAR_TYPES.includes(f.type)) return
    if (f.type === 'image/gif') {
      // gifs skip the cropper (it would flatten the animation), the round avatar crops them to the center
      if (f.size > MAX_GIF) return setErr('GIF too large (max 5 MB)')
      setErr('')
      return setAvatar({ gif: f })
    }
    setCrop(f)
  }

  async function save(close) {
    setBusy(true)
    setErr('')
    const [a, b] = await Promise.all([
      avatar ? uploadAvatar(me.id, avatar) : null,
      banner ? shrinkBanner(banner).then(f => upload('banners', me.id, f)) : null
    ])
    if ((avatar && !a) || (banner && !b)) {
      setBusy(false)
      return setErr('Image upload failed')
    }
    const patch = {
      display_name: name.trim() || me.display_name,
      bio: bio.trim() || null,
      accent_color: accentA || null,
      accent_color2: accentB || null,
      card_color: cardTop || null,
      card_color2: cardBottom || null
    }
    if (a) patch.avatar_url = a
    if (b) patch.banner_url = b
    const { error } = await supabase.from('profiles').update(patch).eq('id', me.id)
    setBusy(false)
    if (error) return setErr(error.message)
    close()
  }

  return (
    <>
    <Modal onClose={onClose} className="profile-edit">
      {close => (
        <>
          <aside className="pe-side">
            <div className="pe-group">
              <h4>Card color</h4>
              <small>Background of the card itself, top → bottom.</small>
              <GradientPicker a={cardTop} b={cardBottom} onA={setCardTop} onB={setCardBottom} deg={180} shape="tall" />
            </div>
            <div className="pe-group">
              <h4>Profile color</h4>
              <small>Shown behind your avatar when you have no banner image, left → right.</small>
              <GradientPicker a={accentA} b={accentB} onA={setAccentA} onB={setAccentB} deg={90} shape="wide" />
            </div>
            <div className="pe-side-foot">
              {err && <small className="err">{err}</small>}
              <div className="row-btns">
                <button disabled={busy} onClick={() => save(close)}>{busy ? 'Saving...' : 'Save'}</button>
                <button className="ghost" onClick={close}>Cancel</button>
              </div>
              <button className="ghost danger" onClick={() => supabase.auth.signOut()}>Sign out</button>
            </div>
          </aside>
          <div className="pe-preview" style={{ ...(cardBg ? { background: cardBg } : {}), ...(textVars || {}) }}>
            <label className="banner editable">
              {bannerSrc ? <img src={bannerSrc} alt="" /> : <div className="banner-fallback" style={accentBg ? { background: accentBg } : undefined} />}
              <span className="overlay">Change banner (PNG, JPEG or GIF)</span>
              <input type="file" hidden accept="image/png,image/jpeg,image/gif" onChange={pick(BANNER_TYPES, setBanner)} />
            </label>
            <label className="pavatar editable" style={{ borderColor: cardTop || cardBottom || undefined }}>
              <Avatar url={avatarSrc} name={name} size={92} />
              <span className="overlay">Edit</span>
              <input type="file" hidden accept="image/png,image/jpeg,image/gif" onChange={pickAvatar} />
            </label>
            <div className="pbody">
              <label className="field">
                Display name
                <input value={name} maxLength={40} onChange={e => setName(e.target.value)} />
              </label>
              <label className="field">
                Bio
                <textarea rows={3} maxLength={190} value={bio} onChange={e => setBio(e.target.value)} placeholder="Tell something about yourself" />
                <small>{bio.length}/190</small>
              </label>
              <div className="idchip static"># {me.public_id}</div>
            </div>
          </div>
        </>
      )}
    </Modal>
    {crop && <Cropper file={crop} onCancel={() => setCrop(null)} onConfirm={f => { setAvatar(f); setCrop(null) }} />}
    </>
  )
}
