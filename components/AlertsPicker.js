'use client'
import Modal from './Modal'
import { playTone, unlockAudio } from '../lib/notify'

export default function AlertsPicker({ prefs, onChange, onClose }) {
  return (
    <Modal onClose={onClose}>
      {close => (
        <>
          <h3>Alerts</h3>
          <button className={`opt-toggle ${prefs.sound ? 'on' : ''}`} onClick={() => { unlockAudio(); onChange({ ...prefs, sound: !prefs.sound }) }}>
            <span>Sound for new messages</span>
            <b>{prefs.sound ? 'On' : 'Off'}</b>
          </button>
          <small className="note">
            To avoid constant beeping, the sound plays at most once every few seconds, and a chat you are
            looking at only gets a soft sound.
          </small>
          <div className="row-btns">
            <button className="ghost" onClick={() => { unlockAudio(); playTone('notify') }}>Test sound</button>
            <button className="ghost" onClick={close}>Close</button>
          </div>
        </>
      )}
    </Modal>
  )
}
