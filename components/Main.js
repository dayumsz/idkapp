'use client'
import { useEffect, useState, useCallback, useMemo, useRef } from 'react'
import { supabase } from '../lib/supabase'
import { info, PROFILE_COLS } from '../lib/info'
import { PERMS, can, memberBits } from '../lib/permissions'
import Call from './Call'
import Chat from './Chat'
import Avatar from './Avatar'
import { Icon } from '../lib/icons'
import Friends from './Friends'
import ServerRail from './ServerRail'
import ChannelSidebar from './ChannelSidebar'
import MemberList from './MemberList'
import AddServerModal from './AddServerModal'
import ChannelModal from './ChannelModal'
import CategoryModal from './CategoryModal'
import InviteModal from './InviteModal'
import ServerSettings from './ServerSettings'
import ProfileCard from './ProfileCard'
import ProfileEdit from './ProfileEdit'
import ConfirmModal from './ConfirmModal'
import ThemePicker from './ThemePicker'
import AlertsPicker from './AlertsPicker'
import { uploadAvatar } from '../lib/upload'
import { playTone, previewOf, readNotifyPrefs, writeNotifyPrefs } from '../lib/notify'

const rid = () => Math.random().toString(36).slice(2, 10)
// the open chat and the call survive a page reload (sessionStorage is per tab and kept on reload)
const readStore = k => { try { return JSON.parse(sessionStorage.getItem(k)) } catch { return null } }
const writeStore = (k, v) => { try { v ? sessionStorage.setItem(k, JSON.stringify(v)) : sessionStorage.removeItem(k) } catch {} }
// minimum time between two sounds, so a burst of messages does not keep beeping
const GAP_BACKGROUND = 7000 // message in another chat, or while the tab is hidden
const GAP_ACTIVE = 2500 // message in the chat you are looking at (soft sound)
const GAP_RING = 15000
const POLL_MS = 10000 // safety net: asks for missed messages even if the realtime socket went quiet

const rpc = async (fn, args) => {
  const { data, error } = await supabase.rpc(fn, args)
  return { data, error: error ? error.message : null }
}
// accepts either a bare code or a pasted "https://.../invite/<code>" link
const extractInviteCode = raw => {
  const v = (raw || '').trim()
  const m = v.match(/\/invite\/([^/?#\s]+)/i)
  return (m ? m[1] : v).trim()
}

export default function Main({ session }) {
  const uid = session.user.id
  const [me, setMe] = useState(null)
  const [chats, setChats] = useState([])
  const [rels, setRels] = useState([])
  const [servers, setServers] = useState([])
  const [categories, setCategories] = useState([])
  const [roles, setRoles] = useState([])
  const [memberRoles, setMemberRoles] = useState([])
  const [serverMembers, setServerMembers] = useState([])
  const [activeServerId, setActiveServerId] = useState(() => readStore(`server-active:${session.user.id}`))
  const [activeId, setActiveId] = useState(() => readStore(`chat-active:${session.user.id}`))
  const [tab, setTab] = useState('chats')
  const [panel, setPanel] = useState(null)
  const [panelData, setPanelData] = useState(null)
  const [viewing, setViewing] = useState(null)
  const [viewingRoles, setViewingRoles] = useState(null)
  const [serverMenu, setServerMenu] = useState(false)
  const [confirming, setConfirming] = useState(null) // { title, message, confirmLabel, onConfirm }
  const [onlineIds, setOnlineIds] = useState(() => new Set())
  // the call lives here (not inside Chat) so it keeps running while you browse other chats
  const [call, setCall] = useState(() => readStore(`chat-call:${session.user.id}`)?.cid || null) // conversation id of the call you are in
  const [expanded, setExpanded] = useState(() => readStore(`chat-call:${session.user.id}`)?.expanded !== false)
  const [rooms, setRooms] = useState({}) // conversation id -> user ids currently in its call
  const [notice, setNotice] = useState('')
  const [pinned, setPinned] = useState([])
  const [favoriteChat, setFavoriteChat] = useState(null)
  const [favoriteMessages, setFavoriteMessages] = useState([])
  const roomsRef = useRef({})
  const [unread, setUnread] = useState({}) // conversation id -> messages you have not seen
  const [alertMsg, setAlertMsg] = useState(null)
  const [nprefs, setNprefs] = useState(() => readNotifyPrefs())
  const chatsRef = useRef([])
  const activeRef = useRef(null)
  const nprefsRef = useRef(nprefs)
  const notifyRef = useRef(() => {})
  const busRef = useRef(new Set())
  const gapRef = useRef({ last: 0, ring: 0, per: {} })
  nprefsRef.current = nprefs
  activeRef.current = activeId
  const active = chats.find(c => c.id === activeId) || null
  useEffect(() => { try { setPinned(JSON.parse(localStorage.getItem(`pinned-chats:${uid}`) || '[]')) } catch { setPinned([]) } }, [uid])
  const togglePin = cid => setPinned(current => { const next = current.includes(cid) ? current.filter(id => id !== cid) : [...current, cid]; try { localStorage.setItem(`pinned-chats:${uid}`, JSON.stringify(next)) } catch {} return next })
  const showFavorites = async cid => { const { data: fav } = await supabase.from('message_favorites').select('message_id').eq('user_id', uid); const ids = (fav || []).map(x => x.message_id); if (!ids.length) { setFavoriteMessages([]); setFavoriteChat(cid); return } const { data } = await supabase.from('messages').select('*').in('id', ids).eq('conversation_id', cid).order('created_at'); setFavoriteMessages(data || []); setFavoriteChat(cid) }
  const callChat = call ? chats.find(c => c.id === call) || null : null

  const loadMe = useCallback(async () => {
    const { data, error } = await supabase.from('profiles').select('*').eq('id', uid).single()
    if (data) return setMe(data)
    // no row yet for this user (trigger on_auth_user_created never fired, or ran before the profiles
    // table existed) - self-heal by creating it instead of leaving "me" stuck at null forever.
    if (error) console.warn('loadMe: profiles select failed, creating a row instead', error)
    const { data: created, error: insErr } = await supabase.from('profiles').insert({ id: uid }).select('*').single()
    if (insErr) return console.error('loadMe: could not create a profile row', insErr)
    setMe(created)
  }, [uid])

  const loadChats = useCallback(async () => {
    const { data } = await supabase
      .from('members')
      .select(`conversations(id,name,is_group,owner_id,icon_url,server_id,channel_type,category_id,position,created_at,members(profiles(${PROFILE_COLS})))`)
      .eq('user_id', uid)
    const list = (data || []).map(r => r.conversations).filter(Boolean)
    chatsRef.current = list
    setChats(list)
    return list
  }, [uid])

  const loadRels = useCallback(async () => {
    const { data } = await supabase
      .from('friendships')
      .select(`id,status,requester_id,addressee_id,requester:profiles!friendships_requester_id_fkey(${PROFILE_COLS}),addressee:profiles!friendships_addressee_id_fkey(${PROFILE_COLS})`)
    setRels(data || [])
  }, [])

  const loadServers = useCallback(async () => {
    const { data } = await supabase.from('server_members').select('joined_at,servers(id,name,icon_url,owner_id,invite_code,invite_expires_at,created_at)').eq('user_id', uid).order('joined_at')
    setServers((data || []).map(r => r.servers).filter(Boolean))
  }, [uid])

  const loadCategories = useCallback(async () => {
    const { data } = await supabase.from('categories').select('*').order('position')
    setCategories(data || [])
  }, [])

  const loadRoles = useCallback(async () => {
    const { data } = await supabase.from('roles').select('*').order('position', { ascending: false })
    setRoles(data || [])
  }, [])

  const loadMemberRoles = useCallback(async () => {
    const { data } = await supabase.from('member_roles').select('*')
    setMemberRoles(data || [])
  }, [])

  const loadServerMembers = useCallback(async () => {
    const { data } = await supabase.from('server_members').select(`server_id,user_id,joined_at,profiles(${PROFILE_COLS})`)
    setServerMembers(data || [])
  }, [])

  useEffect(() => {
    loadMe()
    loadChats()
    loadRels()
    loadServers()
    loadCategories()
    loadRoles()
    loadMemberRoles()
    loadServerMembers()
    const ch = supabase
      .channel(`sync:${uid}:${rid()}`) // unique name: supabase hands back a channel that is still closing when the name repeats
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'members', filter: `user_id=eq.${uid}` }, loadChats)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'friendships' }, loadRels)
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'conversations' }, loadChats)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'servers' }, loadServers)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'server_members' }, () => { loadServers(); loadServerMembers() })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'categories' }, loadCategories)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'roles' }, loadRoles)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'member_roles' }, loadMemberRoles)
      .subscribe()
    return () => { supabase.removeChannel(ch) }
  }, [uid, loadMe, loadChats, loadRels, loadServers, loadCategories, loadRoles, loadMemberRoles, loadServerMembers])

  // an /invite/<code> link stashes its code here before redirecting here, logged in or not
  useEffect(() => {
    let code = null
    try { code = localStorage.getItem('pending_invite') } catch {}
    if (!code) return
    try { localStorage.removeItem('pending_invite') } catch {}
    ;(async () => {
      const r = await rpc('join_server', { invite: code })
      if (r.error) { setNotice(r.error); return }
      await Promise.all([loadServers(), loadChats(), loadCategories(), loadRoles(), loadMemberRoles(), loadServerMembers()])
      selectServer(r.data)
      setNotice('Joined the server')
    })()
  }, [uid, loadServers, loadChats, loadCategories, loadRoles, loadMemberRoles, loadServerMembers])

  // ---- messages: ONE realtime connection for the whole app ----
  // It feeds the open chat (through the bus), the unread badges and the notifications of every chat.
  // Besides realtime, missed messages are asked for again when the socket reconnects, when you come
  // back to the tab, when the network returns, and every few seconds as a last safety net.
  const subscribe = useCallback(fn => { busRef.current.add(fn); return () => busRef.current.delete(fn) }, [])
  useEffect(() => {
    let dead = false
    let cursor = 0 // newest message time (ms) seen so far
    let busy = false
    let first = true
    const seen = new Set()
    const emit = ev => busRef.current.forEach(fn => { try { fn(ev) } catch {} })
    const note = row => { const t = new Date(row.created_at).getTime(); if (t > cursor) cursor = t }

    const incoming = row => {
      if (!row?.id || seen.has(row.id)) return
      seen.add(row.id)
      if (seen.size > 600) seen.delete(seen.values().next().value)
      note(row)
      emit({ type: 'insert', row })
      if (row.sender_id !== uid) notifyRef.current(row)
    }

    const catchUp = async () => {
      if (dead || busy) return
      busy = true
      try {
        if (!cursor) {
          const { data } = await supabase.from('messages').select('id,created_at').order('created_at', { ascending: false }).limit(1)
          // mark it seen too, or the very next catchUp refetches this same (already read) message and treats it as brand new
          if (data?.[0]) { seen.add(data[0].id); note(data[0]) }
          else cursor = 1
          return
        }
        const { data, error } = await supabase.from('messages').select('*').gt('created_at', new Date(cursor - 1).toISOString()).order('created_at').limit(100)
        if (!error && !dead) (data || []).forEach(incoming)
      } finally { busy = false }
    }

    const nonce = rid()
    const ch = supabase
      .channel(`inbox:${uid}:${nonce}`)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'messages' }, p => incoming(p.new))
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'messages' }, p => emit({ type: 'update', row: p.new }))
      .on('postgres_changes', { event: 'DELETE', schema: 'public', table: 'messages' }, p => emit({ type: 'delete', id: p.old?.id }))
      .subscribe(st => {
        if (dead || st !== 'SUBSCRIBED') return
        // every SUBSCRIBED after the first one is a reconnection: whatever happened meanwhile was missed
        if (!first) emit({ type: 'resync' })
        first = false
        catchUp()
      })
    // read receipts and "view once" openings, separate so one cannot break the other
    const meta = supabase
      .channel(`meta:${uid}:${nonce}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'message_receipts' }, p => { if (p.new?.message_id && p.new.user_id !== uid) emit({ type: 'receipt', row: p.new }) })
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'message_views' }, p => emit({ type: 'view', row: p.new }))
      .subscribe()

    let lastWake = 0
    const wake = () => {
      const now = Date.now()
      if (now - lastWake < 1500) return
      lastWake = now
      emit({ type: 'resync' })
      catchUp()
    }
    const onVis = () => { if (document.visibilityState === 'visible') wake() }
    document.addEventListener('visibilitychange', onVis)
    window.addEventListener('focus', wake)
    window.addEventListener('online', wake)
    const poll = setInterval(catchUp, POLL_MS)
    catchUp()

    return () => {
      dead = true
      clearInterval(poll)
      document.removeEventListener('visibilitychange', onVis)
      window.removeEventListener('focus', wake)
      window.removeEventListener('online', wake)
      supabase.removeChannel(ch)
      supabase.removeChannel(meta)
    }
  }, [uid])

  // new message from someone else: unread badge, in-app toast and sound (all rate limited)
  notifyRef.current = async row => {
    let chat = chatsRef.current.find(c => c.id === row.conversation_id)
    if (!chat) chat = (await loadChats()).find(c => c.id === row.conversation_id) // a brand new chat
    if (!chat) return
    const prefs = nprefsRef.current
    const g = gapRef.current
    const now = Date.now()
    const i = info(chat, uid)
    const who = chat.members.map(m => m.profiles).find(p => p.id === row.sender_id)?.display_name || 'Someone'
    const isCall = !!row.kind && row.kind !== 'text'
    const tabOn = document.visibilityState === 'visible' && document.hasFocus()
    const looking = tabOn && activeRef.current === chat.id

    if (!looking) setUnread(u => ({ ...u, [chat.id]: (u[chat.id] || 0) + 1 }))

    if (prefs.sound) {
      if (isCall) {
        if (now - g.ring > GAP_RING) { g.ring = now; playTone('ring') }
      } else if (now - g.last > (looking ? GAP_ACTIVE : GAP_BACKGROUND)) {
        g.last = now
        playTone(looking ? 'receive' : 'notify')
      }
    }
    if (looking) return

    const title = chat.is_group ? i.name : who
    const preview = isCall ? 'Started a call' : previewOf(row)
    const body = chat.is_group && !isCall ? `${who}: ${preview}` : chat.is_group ? `${who} started a call` : preview
    setAlertMsg({ id: now, cid: chat.id, title, body })
  }

  useEffect(() => {
    if (!alertMsg) return
    const t = setTimeout(() => setAlertMsg(null), 5000)
    return () => clearTimeout(t)
  }, [alertMsg])

  // opening a chat (or coming back to the tab while it is open) clears its unread count
  useEffect(() => {
    const clear = () => {
      const cid = activeRef.current
      if (cid && document.visibilityState === 'visible' && document.hasFocus()) setUnread(u => (u[cid] ? (({ [cid]: _, ...rest }) => rest)(u) : u))
    }
    clear()
    window.addEventListener('focus', clear)
    document.addEventListener('visibilitychange', clear)
    return () => { window.removeEventListener('focus', clear); document.removeEventListener('visibilitychange', clear) }
  }, [activeId])

  const totalUnread = Object.values(unread).reduce((a, b) => a + b, 0)
  useEffect(() => { document.title = totalUnread > 0 ? `(${totalUnread}) Chat` : 'Chat' }, [totalUnread])
  useEffect(() => () => { document.title = 'Chat' }, [])

  // remember the open chat, server and the call across page reloads
  useEffect(() => { writeStore(`chat-active:${uid}`, activeId) }, [activeId, uid])
  useEffect(() => { writeStore(`server-active:${uid}`, activeServerId) }, [activeServerId, uid])
  useEffect(() => { writeStore(`chat-call:${uid}`, call ? { cid: call, expanded } : null) }, [call, expanded, uid])

  const setAlertPrefs = p => { setNprefs(p); writeNotifyPrefs(p) }

  // which voice channels of the server you are currently looking at should show a live participant count
  const voiceChannelIds = useMemo(() => chats.filter(c => c.server_id === activeServerId && c.channel_type === 'voice').map(c => c.id), [chats, activeServerId])

  // Realtime presence tells who is in each call, so a call really ends when the last person leaves.
  // One presence channel per room that matters right now (the open chat, the call you are in, and every
  // voice channel of the server you are viewing), closed again once it stops mattering.
  useEffect(() => {
    const open = e => {
      const cid = e.cid
      const topic = `realtime:room:${cid}`
      ;(async () => {
        // a channel with this topic may still be closing (React dev double mount), wait for it
        for (let i = 0; i < 25 && supabase.getChannels().some(c => c.topic === topic); i++) await new Promise(r => setTimeout(r, 80))
        if (e.dead) return
        const ch = supabase.channel(`room:${cid}`, { config: { presence: { key: uid } } })
        e.ch = ch
        ch.on('presence', { event: 'sync' }, () => {
          if (!e.dead) setRooms(r => ({ ...r, [cid]: Object.keys(ch.presenceState()) }))
        })
        ch.subscribe(st => {
          if (st !== 'SUBSCRIBED' || e.dead) return
          e.ready = true
          if (callRef.current === cid && !e.tracked) { e.tracked = true; ch.track({ at: Date.now() }) }
          setTimeout(() => { if (!e.dead) setRooms(r => (r[cid] ? r : { ...r, [cid]: Object.keys(ch.presenceState()) })) }, 1500)
        })
      })()
    }
    const needed = new Set([activeId, call, ...voiceChannelIds].filter(Boolean))
    const rs = roomsRef.current
    for (const cid of needed) {
      if (!rs[cid]) { rs[cid] = { cid, ch: null, ready: false, tracked: false, dead: false }; open(rs[cid]) }
    }
    for (const cid of Object.keys(rs)) {
      if (!needed.has(cid) && cid !== call) {
        rs[cid].dead = true
        if (rs[cid].ch) supabase.removeChannel(rs[cid].ch)
        delete rs[cid]
        setRooms(r => { const { [cid]: _, ...rest } = r; return rest })
      }
    }
  }, [activeId, call, uid, voiceChannelIds.join('|')]) // eslint-disable-line react-hooks/exhaustive-deps

  const callRef = useRef(null)
  callRef.current = call

  // announce / withdraw my presence in the room of the call I am in
  useEffect(() => {
    for (const e of Object.values(roomsRef.current)) {
      if (!e.ready || !e.ch) continue
      if (e.cid === call && !e.tracked) { e.tracked = true; e.ch.track({ at: Date.now() }) }
      if (e.cid !== call && e.tracked) { e.tracked = false; e.ch.untrack() }
    }
  }, [call])

  useEffect(() => () => {
    for (const e of Object.values(roomsRef.current)) {
      e.dead = true
      if (e.ch) supabase.removeChannel(e.ch)
    }
    roomsRef.current = {}
  }, [uid])

  // left the group while in its call
  useEffect(() => { if (call && chats.length && !callChat) setCall(null) }, [call, chats, callChat])

  useEffect(() => {
    if (!notice) return
    const t = setTimeout(() => setNotice(''), 4500)
    return () => clearTimeout(t)
  }, [notice])

  const joinCall = useCallback(cid => { setCall(cid); setExpanded(true) }, [])
  const endCall = useCallback(err => {
    setCall(null)
    if (err && err.name) {
      setNotice(
        err.name === 'NotAllowedError' ? 'Microphone blocked. Allow it in the browser settings and try again.'
          : err.name === 'NotFoundError' ? 'No microphone found.'
          : 'Could not start the call.'
      )
    }
  }, [])

  const friends = useMemo(() => rels.filter(r => r.status === 'accepted').map(r => (r.requester_id === uid ? r.addressee : r.requester)), [rels, uid])
  const incoming = useMemo(() => rels.filter(r => r.status === 'pending' && r.addressee_id === uid).map(r => r.requester), [rels, uid])
  const outgoing = useMemo(() => rels.filter(r => r.status === 'pending' && r.requester_id === uid).map(r => r.addressee), [rels, uid])

  // ---- servers / channels / roles derived state ----
  const dmChats = useMemo(() => chats.filter(c => !c.server_id), [chats])
  const activeServer = servers.find(s => s.id === activeServerId) || null
  const serverChannels = useMemo(() => chats.filter(c => c.server_id === activeServerId), [chats, activeServerId])
  const serverCategories = useMemo(() => categories.filter(c => c.server_id === activeServerId), [categories, activeServerId])
  const serverRoles = useMemo(() => roles.filter(r => r.server_id === activeServerId), [roles, activeServerId])
  const serverMembersForActive = useMemo(() => serverMembers.filter(m => m.server_id === activeServerId), [serverMembers, activeServerId])
  const myRoleIdsForActive = useMemo(() => memberRoles.filter(mr => mr.server_id === activeServerId && mr.user_id === uid).map(mr => mr.role_id), [memberRoles, activeServerId, uid])
  const isOwner = !!activeServer && activeServer.owner_id === uid
  const myPerms = useMemo(() => memberBits({ isOwner, roles: serverRoles, roleIds: myRoleIdsForActive }), [isOwner, serverRoles, myRoleIdsForActive])
  const canManageChannels = isOwner || can(myPerms, PERMS.MANAGE_CHANNELS)
  const canManageRoles = isOwner || can(myPerms, PERMS.MANAGE_ROLES)
  const canManageServer = isOwner || can(myPerms, PERMS.MANAGE_SERVER)
  const canManageWebhooks = isOwner || can(myPerms, PERMS.MANAGE_WEBHOOKS)
  const canKick = isOwner || can(myPerms, PERMS.KICK_MEMBERS)
  const hasAnySettingsTab = canManageServer || canManageRoles || canManageWebhooks

  // "online in this server" presence, separate from the per-call presence above
  useEffect(() => {
    if (!activeServerId) { setOnlineIds(new Set()); return }
    let dead = false
    const ch = supabase.channel(`srv-presence:${activeServerId}`, { config: { presence: { key: uid } } })
    ch.on('presence', { event: 'sync' }, () => { if (!dead) setOnlineIds(new Set(Object.keys(ch.presenceState()))) })
    ch.subscribe(st => { if (st === 'SUBSCRIBED' && !dead) ch.track({ at: Date.now() }) })
    return () => { dead = true; supabase.removeChannel(ch) }
  }, [activeServerId, uid])

  function openChat(chat) {
    if (chat.server_id) { setActiveServerId(chat.server_id); setActiveId(chat.id) }
    else { setActiveServerId(null); setTab('chats'); setActiveId(chat.id) }
  }

  function selectServer(sid) {
    setActiveServerId(sid)
    setServerMenu(false)
    if (sid === null) return
    const textChannels = chats.filter(c => c.server_id === sid && c.channel_type !== 'voice').sort((a, b) => a.position - b.position)
    setActiveId(cur => (cur && textChannels.some(c => c.id === cur) ? cur : (textChannels[0]?.id || null)))
  }

  const homeUnread = useMemo(() => dmChats.reduce((sum, c) => sum + (unread[c.id] || 0), 0), [dmChats, unread])

  const actions = {
    async request(publicId) {
      const r = await rpc('send_friend_request', { target_public_id: publicId })
      await loadRels()
      return r.error
    },
    async accept(id) {
      await rpc('accept_friend', { other: id })
      await loadRels()
    },
    async remove(id) {
      await rpc('remove_friend', { other: id })
      await loadRels()
    },
    async message(id) {
      const r = await rpc('open_dm', { friend: id })
      if (r.error) return
      await loadChats()
      setActiveServerId(null)
      setActiveId(r.data)
      setTab('chats')
    },
    // ---- servers ----
    async createServer(name, icon) {
      const r = await rpc('create_server', { server_name: name, icon_url: null })
      if (r.error) return r.error
      if (icon) {
        const url = await uploadAvatar(uid, icon, 'server_')
        if (url) await rpc('set_server_icon', { sid: r.data, url })
      }
      await Promise.all([loadServers(), loadChats(), loadCategories(), loadRoles(), loadMemberRoles(), loadServerMembers()])
      selectServer(r.data)
      setPanel(null)
      return null
    },
    async joinServer(code) {
      const r = await rpc('join_server', { invite: extractInviteCode(code) })
      if (r.error) return r.error
      await Promise.all([loadServers(), loadChats(), loadCategories(), loadRoles(), loadMemberRoles(), loadServerMembers()])
      selectServer(r.data)
      setPanel(null)
      return null
    },
    async leaveServer(sid) {
      await rpc('leave_server', { sid })
      if (activeServerId === sid) { setActiveServerId(null); setActiveId(null) }
      await Promise.all([loadServers(), loadChats(), loadServerMembers()])
    },
    async deleteServer(sid) {
      const r = await rpc('delete_server', { sid })
      if (r.error) return r.error
      if (activeServerId === sid) { setActiveServerId(null); setActiveId(null) }
      await Promise.all([loadServers(), loadChats()])
      return null
    },
    async renameServer(sid, name) { const r = await rpc('rename_server', { sid, new_name: name }); if (!r.error) await loadServers(); return r.error },
    async setServerIcon(sid, icon) {
      let url = null
      if (icon) { url = await uploadAvatar(uid, icon, 'server_'); if (!url) return 'Icon upload failed' }
      const r = await rpc('set_server_icon', { sid, url })
      if (!r.error) await loadServers()
      return r.error
    },
    async regenerateInvite(sid, duration = 'permanent') { const r = await rpc('regenerate_invite', { sid, duration }); if (!r.error) await loadServers(); return r.error },
    // ---- channels / categories ----
    async createChannel(sid, name, ctype, categoryId) {
      const r = await rpc('create_channel', { sid, channel_name: name, ctype, cat_id: categoryId })
      if (r.error) return r.error
      await loadChats()
      if (ctype === 'text') setActiveId(r.data)
      setPanel(null)
      setPanelData(null)
      return null
    },
    async renameChannel(cid, name) { const r = await rpc('rename_channel', { cid, new_name: name }); if (!r.error) await loadChats(); return r.error },
    async deleteChannel(cid) {
      const r = await rpc('delete_channel', { cid })
      if (!r.error) { if (activeId === cid) setActiveId(null); await loadChats() }
      return r.error
    },
    async setChannelCategory(cid, catId) { const r = await rpc('set_channel_category', { cid, cat_id: catId }); if (!r.error) await loadChats(); return r.error },
    async createCategory(sid, name) {
      const r = await rpc('create_category', { sid, cat_name: name })
      if (!r.error) { await loadCategories(); setPanel(null); setPanelData(null) }
      return r.error
    },
    async renameCategory(catId, name) { const r = await rpc('rename_category', { cat_id: catId, new_name: name }); if (!r.error) { await loadCategories(); setPanel(null); setPanelData(null) } return r.error },
    async deleteCategory(catId) { const r = await rpc('delete_category', { cat_id: catId }); if (!r.error) await Promise.all([loadCategories(), loadChats()]); return r.error },
    // ---- roles / members ----
    async kickMember(sid, userId) { const r = await rpc('kick_member', { sid, target_user: userId }); if (!r.error) await loadServerMembers(); return r.error },
    async createRole(sid, name) { const r = await rpc('create_role', { sid, role_name: name }); if (!r.error) await loadRoles(); return r },
    async updateRole(rid2, name, color, perms) { const r = await rpc('update_role', { rid: rid2, new_name: name, new_color: color, new_permissions: perms }); if (!r.error) await loadRoles(); return r.error },
    async deleteRole(rid2) { const r = await rpc('delete_role', { rid: rid2 }); if (!r.error) await Promise.all([loadRoles(), loadMemberRoles()]); return r.error },
    async reorderRole(rid2, pos) { const r = await rpc('reorder_role', { rid: rid2, new_position: pos }); if (!r.error) await loadRoles(); return r.error },
    async assignRole(sid, userId, rid2) { const r = await rpc('assign_role', { sid, target_user: userId, rid: rid2 }); if (!r.error) await loadMemberRoles(); return r.error },
    async unassignRole(sid, userId, rid2) { const r = await rpc('unassign_role', { sid, target_user: userId, rid: rid2 }); if (!r.error) await loadMemberRoles(); return r.error }
  }

  function openProfile(p, rolesForProfile) { setViewing(p); setViewingRoles(rolesForProfile || null) }
  function closeProfile() { setViewing(null); setViewingRoles(null) }

  const callInfo = callChat ? info(callChat, uid) : null
  const callServer = callChat?.server_id ? servers.find(s => s.id === callChat.server_id) : null
  const callTitle = callServer ? `${callServer.name} — ${callChat.channel_type === 'voice' ? '🔊' : '#'} ${callInfo.name}` : callInfo?.name

  return (
    <div className={`app ${active ? 'open' : ''} ${call && !expanded ? 'incall' : ''}`}>
      <ServerRail servers={servers} activeServerId={activeServerId} homeUnread={homeUnread} onSelect={selectServer} onAddServer={() => setPanel('addServer')} />
      <aside>
        {activeServer ? (
          <>
            <div className="server-head-wrap" style={{ position: 'relative' }}>
              <div className="server-head" onClick={() => setServerMenu(v => !v)}>
                <b>{activeServer.name}</b>
                <Icon n="chevronDown" size={16} />
              </div>
              {serverMenu && (
                <>
                  <div className="top-dismiss" onClick={() => setServerMenu(false)} />
                  <div className="top-menu left" style={{ width: '100%' }}>
                    <button onClick={() => { setServerMenu(false); setPanel('invite') }}>Invite People</button>
                    {hasAnySettingsTab && <button onClick={() => { setServerMenu(false); setPanel('serverSettings') }}>Server Settings</button>}
                    <hr />
                    {isOwner
                      ? <button className="danger" onClick={() => { setServerMenu(false); if (confirm(`Delete "${activeServer.name}" forever?`)) actions.deleteServer(activeServer.id) }}>Delete Server</button>
                      : <button className="danger" onClick={() => { setServerMenu(false); if (confirm('Leave this server?')) actions.leaveServer(activeServer.id) }}>Leave Server</button>}
                  </div>
                </>
              )}
            </div>
            <div className="sidebar-scroll">
              <ChannelSidebar
                server={activeServer}
                channels={serverChannels}
                categories={serverCategories}
                activeId={activeId}
                call={call}
                rooms={rooms}
                canManageChannels={canManageChannels}
                onSelectChannel={id => setActiveId(id)}
                onJoinVoice={joinCall}
                onCreateChannel={categoryId => { setPanelData({ categoryId }); setPanel('channel') }}
                onRenameChannel={channel => { setPanelData({ channel }); setPanel('channel') }}
                onDeleteChannel={channel => setConfirming({
                  title: `Delete #${channel.name}?`,
                  confirmLabel: 'Delete',
                  onConfirm: async () => { const e = await actions.deleteChannel(channel.id); if (e) alert(e) }
                })}
                onCreateCategory={() => { setPanelData(null); setPanel('category') }}
                onRenameCategory={category => { setPanelData({ category }); setPanel('category') }}
                onDeleteCategory={category => setConfirming({
                  title: `Delete category "${category.name}"?`,
                  message: 'Its channels move to "No category".',
                  confirmLabel: 'Delete',
                  onConfirm: async () => { const e = await actions.deleteCategory(category.id); if (e) alert(e) }
                })}
              />
            </div>
          </>
        ) : (
          <>
            <nav className="tabs" data-tab={tab}>
              <button className={tab === 'chats' ? 'on' : ''} onClick={() => setTab('chats')}>Direct Messages</button>
              <button className={tab === 'friends' ? 'on' : ''} onClick={() => setTab('friends')}>
                Friends{incoming.length > 0 && <i className="badge">{incoming.length}</i>}
              </button>
            </nav>
            {tab === 'chats' ? (
              <div className="list pane sidebar-scroll" key="chats">
                {dmChats.length === 0 && <p className="note">No direct messages yet. Add a friend, then message them.</p>}
                {[...dmChats].sort((a, b) => Number(pinned.includes(b.id)) - Number(pinned.includes(a.id))).map(c => {
                  const i = info(c, uid)
                  return (
                    <div key={c.id} title={i.name} className={`row ${activeId === c.id ? 'sel' : ''}`} onClick={() => setActiveId(c.id)}>
                      <Avatar url={i.avatar} name={i.name} />
                      <span>{i.name}</span>
                      {pinned.includes(c.id) && <small className="pin-mark" title="Pinned">◆</small>}
                      {c.is_group && <small className="tag">group</small>}
                      {call === c.id && <small className="tag inlive">in call</small>}
                      {unread[c.id] > 0 && <i className="unread">{unread[c.id] > 99 ? '99+' : unread[c.id]}</i>}
                    </div>
                  )
                })}
              </div>
            ) : (
              <div className="sidebar-scroll">
                <Friends key="friends" friends={friends} incoming={incoming} outgoing={outgoing} actions={actions} onProfile={p => openProfile(p)} />
              </div>
            )}
          </>
        )}
        <div className="sidebar-foot">
          <Avatar url={me?.avatar_url} name={me?.display_name} onClick={() => me && openProfile(me)} />
          <div className="who" onClick={() => me && openProfile(me)}>
            <b>{me?.display_name}</b>
            <small># {me?.public_id}</small>
          </div>
          <div className="acts">
            <button className="iconbtn" onClick={() => setPanel('alerts')} title="Notification settings" aria-label="Notification settings">
              <Icon n="bell" size={18} />
            </button>
            <button className="iconbtn" onClick={() => setPanel('theme')} title="Theme" aria-label="Theme">
              <Icon n="gear" size={18} />
            </button>
          </div>
        </div>
      </aside>
      <main>
        {active
          ? <Chat
              key={active.id}
              chat={active}
              uid={uid}
              inCall={call === active.id}
              roomUsers={rooms[active.id]}
              onJoinCall={() => joinCall(active.id)}
              onOpenCall={() => setExpanded(true)}
              onBack={() => setActiveId(null)}
              onProfile={p => openProfile(p)}
              pinned={pinned.includes(active.id)}
              onTogglePin={() => togglePin(active.id)}
              onShowFavorites={() => showFavorites(active.id)}
              subscribe={subscribe}
              dismissKey={`${viewing?.id || ''}|${panel || ''}|${call || ''}|${favoriteChat || ''}`}
            />
          : <div className="empty">No chat selected<span className="caret">_</span></div>}
      </main>
      {activeServer && active && active.channel_type !== 'voice' && (
        <MemberList
          members={serverMembersForActive}
          roles={serverRoles}
          memberRoles={memberRoles.filter(mr => mr.server_id === activeServerId)}
          onlineIds={onlineIds}
          ownerId={activeServer.owner_id}
          onProfile={(p, rolesForProfile) => openProfile(p, rolesForProfile)}
        />
      )}
      {favoriteChat && (
        <div className="favorite-conversation">
          <div className="gif-picker-head"><b>Favorite messages</b><button className="ghost" onClick={() => setFavoriteChat(null)}>Close</button></div>
          {favoriteMessages.length ? favoriteMessages.map(m => <article key={m.id}><small>{new Date(m.created_at).toLocaleString()}</small><div>{m.deleted_at ? 'Message deleted' : m.body || m.gif_url || (m.video_url ? 'Video' : m.image_url ? 'Image' : 'Attachment')}</div></article>) : <p className="note">No favorite messages in this conversation.</p>}
        </div>
      )}
      {viewing && (
        <ProfileCard
          profile={viewing.id === uid && me ? me : viewing}
          isMe={viewing.id === uid}
          roles={viewingRoles}
          onEdit={() => setPanel('edit')}
          onClose={closeProfile}
        />
      )}
      {panel === 'edit' && me && (
        <ProfileEdit me={me} onClose={() => { setPanel(null); loadMe(); loadChats() }} />
      )}
      {panel === 'theme' && <ThemePicker onClose={() => setPanel(null)} />}
      {panel === 'alerts' && <AlertsPicker prefs={nprefs} onChange={setAlertPrefs} onClose={() => setPanel(null)} />}
      {panel === 'addServer' && <AddServerModal onCreate={actions.createServer} onJoin={actions.joinServer} onClose={() => setPanel(null)} />}
      {panel === 'invite' && activeServer && (
        <InviteModal server={activeServer} canManage={canManageServer} onRegenerate={actions.regenerateInvite} onClose={() => setPanel(null)} />
      )}
      {panel === 'channel' && activeServer && (
        <ChannelModal
          channel={panelData?.channel || null}
          categories={serverCategories}
          defaultCategoryId={panelData?.categoryId}
          onCreate={(name, type, catId) => actions.createChannel(activeServer.id, name, type, catId)}
          onRename={actions.renameChannel}
          onMove={actions.setChannelCategory}
          onClose={() => { setPanel(null); setPanelData(null) }}
        />
      )}
      {panel === 'category' && activeServer && (
        <CategoryModal
          category={panelData?.category || null}
          onCreate={name => actions.createCategory(activeServer.id, name)}
          onRename={actions.renameCategory}
          onClose={() => { setPanel(null); setPanelData(null) }}
        />
      )}
      {panel === 'serverSettings' && activeServer && (
        <ServerSettings
          server={activeServer}
          uid={uid}
          isOwner={isOwner}
          myPerms={myPerms}
          roles={serverRoles}
          members={serverMembersForActive}
          memberRoles={memberRoles.filter(mr => mr.server_id === activeServerId)}
          channels={serverChannels}
          actions={actions}
          onClose={() => setPanel(null)}
        />
      )}
      {call && callChat && (
        <Call
          key={call}
          conversationId={call}
          uid={uid}
          title={callTitle}
          people={Object.fromEntries(callChat.members.map(m => [m.profiles.id, m.profiles]))}
          minimized={!expanded}
          compact={false}
          onMinimize={() => setExpanded(false)}
          onExpand={() => setExpanded(true)}
          onEnd={endCall}
        />
      )}
      {alertMsg && (
        <button className="msg-toast" onClick={() => { const chat = chats.find(c => c.id === alertMsg.cid); if (chat) openChat(chat); setAlertMsg(null) }}>
          <b>{alertMsg.title}</b>
          <span>{alertMsg.body}</span>
        </button>
      )}
      {notice && <div className="toast">{notice}</div>}
      {confirming && (
        <ConfirmModal
          title={confirming.title}
          message={confirming.message}
          confirmLabel={confirming.confirmLabel}
          onConfirm={confirming.onConfirm}
          onClose={() => setConfirming(null)}
        />
      )}
    </div>
  )
}
