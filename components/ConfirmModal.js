'use client'
import Modal from './Modal'

export default function ConfirmModal({ title, message, confirmLabel = 'Confirm', danger = true, onConfirm, onClose }) {
  return (
    <Modal onClose={onClose}>
      {close => (
        <>
          <h3>{title}</h3>
          {message && <small>{message}</small>}
          <button className={danger ? 'danger' : ''} onClick={() => { close(); onConfirm() }}>{confirmLabel}</button>
          <button className="ghost" onClick={close}>Cancel</button>
        </>
      )}
    </Modal>
  )
}
