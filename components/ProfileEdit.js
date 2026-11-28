'use client'
import { useMemo, useState } from 'react'
import { supabase } from '../lib/supabase'
import Modal from './Modal'
import Avatar from './Avatar'
import Cropper from './Cropper'
import { shrinkBanner } from '../lib/image'
import { upload, uploadAvatar } from '../lib/upload'

const AVATAR_TYPES = ['image/png', 'image/jpeg', 'image/gif']
const MAX_GIF = 5 * 1024 * 1024
const BANNER_TYPES = ['image/png', 'image/jpeg', 'image/gif']
// profile color swatches, shown behind the avatar whenever there is no banner image
const ACCENT_COLORS = ['#5865f2', '#eb459e', '#ed4245', '#fee75c', '#57f287', '#1abc9c', '#3498db', '#9b59b6']

export default function ProfileEdit({ me, onClose }) {
  const [name, setName] = useState(me.display_name)
  const [bio, setBio] = useState(me.bio || '')
  const [accent, setAccent] = useState(me.accent_color || '')
  const [cardColor, setCardColor] = useState(me.card_color || '')
  const [avatar, setAvatar] = useState(null)
  const [banner, setBanner] = useState(null)
  const [crop, setCrop] = useState(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const avatarSrc = useMemo(() => (avatar ? URL.createObjectURL(avatar.gif || avatar.m) : me.avatar_url), [avatar, me.avatar_url])
  const bannerSrc = useMemo(() => (banner ? URL.createObjectURL(banner) : me.banner_url), [banner, me.banner_url])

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
    const patch = { display_name: name.trim() || me.display_name, bio: bio.trim() || null, accent_color: accent || null, card_color: cardColor || null }
    if (a) patch.avatar_url = a
    if (b) patch.banner_url = b
    const { error } = await supabase.from('profiles').update(patch).eq('id', me.id)
    setBusy(false)
    if (error) return setErr(error.message)
    close()
  }

  return (
    <>
    <Modal onClose={onClose} className="pcard" style={cardColor ? { background: cardColor } : undefined}>
      {close => (
        <>
          <label className="banner editable">
            {bannerSrc ? <img src={bannerSrc} alt="" /> : <div className="banner-fallback" style={accent ? { background: accent } : undefined} />}
            <span className="overlay">Change banner (PNG, JPEG or GIF)</span>
            <input type="file" hidden accept="image/png,image/jpeg,image/gif" onChange={pick(BANNER_TYPES, setBanner)} />
          </label>
          <label className="pavatar editable">
            <Avatar url={avatarSrc} name={name} size={94} />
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
            <label className="field">
              Profile color
              <small>Shown behind your avatar when you have no banner image.</small>
              <div className="accent-swatches">
                {ACCENT_COLORS.map(c => (
                  <button
                    key={c}
                    type="button"
                    className={`swatch ${accent === c ? 'on' : ''}`}
                    style={{ background: c }}
                    aria-label={c}
                    onClick={() => setAccent(c)}
                  />
                ))}
                <input type="color" value={accent || '#5865f2'} onChange={e => setAccent(e.target.value)} title="Custom color" />
                {accent && <button type="button" className="ghost" onClick={() => setAccent('')}>Reset</button>}
              </div>
            </label>
            <label className="field">
              Card color
              <small>Background of this whole profile card.</small>
              <div className="accent-swatches">
                {ACCENT_COLORS.map(c => (
                  <button
                    key={c}
                    type="button"
                    className={`swatch ${cardColor === c ? 'on' : ''}`}
                    style={{ background: c }}
                    aria-label={c}
                    onClick={() => setCardColor(c)}
                  />
                ))}
                <input type="color" value={cardColor || '#313338'} onChange={e => setCardColor(e.target.value)} title="Custom color" />
                {cardColor && <button type="button" className="ghost" onClick={() => setCardColor('')}>Reset</button>}
              </div>
            </label>
            <div className="idchip static"># {me.public_id}</div>
            {err && <small className="err">{err}</small>}
            <div className="row-btns">
              <button disabled={busy} onClick={() => save(close)}>{busy ? 'Saving...' : 'Save'}</button>
              <button className="ghost" onClick={close}>Cancel</button>
            </div>
            <button className="ghost danger" onClick={() => supabase.auth.signOut()}>Sign out</button>
          </div>
        </>
      )}
    </Modal>
    {crop && <Cropper file={crop} onCancel={() => setCrop(null)} onConfirm={f => { setAvatar(f); setCrop(null) }} />}
    </>
  )
}
