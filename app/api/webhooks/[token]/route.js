import { NextResponse } from 'next/server'
import { supabaseAdmin } from '../../../../lib/supabaseAdmin'

// Discord-style incoming webhook: POST { content, username?, avatar_url? } with no login required.
// The token in the url is the bearer secret (see the Webhooks tab in Server Settings).
export async function POST(req, { params }) {
  const { token } = await params

  let body
  try { body = await req.json() } catch { return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 }) }

  const content = typeof body?.content === 'string' ? body.content.trim() : ''
  if (!content) return NextResponse.json({ error: 'content is required' }, { status: 400 })
  if (content.length > 4000) return NextResponse.json({ error: 'content is too long (max 4000 characters)' }, { status: 400 })

  const { data: hook, error: hookError } = await supabaseAdmin
    .from('webhooks')
    .select('id,channel_id,name,avatar_url')
    .eq('token', token)
    .single()
  if (hookError || !hook) return NextResponse.json({ error: 'Webhook not found' }, { status: 404 })

  const { data: channel } = await supabaseAdmin.from('conversations').select('id,owner_id').eq('id', hook.channel_id).single()
  if (!channel) return NextResponse.json({ error: 'Channel not found' }, { status: 404 })

  const name = typeof body?.username === 'string' && body.username.trim() ? body.username.trim().slice(0, 40) : hook.name
  const avatar = typeof body?.avatar_url === 'string' && /^https?:\/\//.test(body.avatar_url) ? body.avatar_url : hook.avatar_url

  const { error } = await supabaseAdmin.from('messages').insert({
    conversation_id: hook.channel_id,
    // messages.sender_id is not-null; there is no logged-in user for a webhook post, so the channel's
    // owner id (always a valid profile) is used as a placeholder. The UI never shows it: it renders
    // webhook_name / webhook_avatar_url instead whenever webhook_id is set.
    sender_id: channel.owner_id,
    body: content,
    webhook_id: hook.id,
    webhook_name: name,
    webhook_avatar_url: avatar || null
  })
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })

  return NextResponse.json({ ok: true })
}
