'use client'
import { useEffect } from 'react'
import { useParams, useRouter } from 'next/navigation'

export default function InvitePage() {
  const { code } = useParams()
  const router = useRouter()

  useEffect(() => {
    if (code) { try { localStorage.setItem('pending_invite', code) } catch {} }
    router.replace('/')
  }, [code, router])

  return (
    <div style={{
      minHeight: '100dvh', display: 'flex', alignItems: 'center', justifyContent: 'center',
      background: '#000', color: '#fff', fontFamily: 'inherit', padding: 20, textAlign: 'center'
    }}>
      Joining server…
    </div>
  )
}
