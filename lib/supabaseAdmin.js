import { createClient } from '@supabase/supabase-js'

// Server-only client: uses the service role key, which ignores every RLS policy.
// Never import this from a 'use client' component - it must only run on the server
// (see app/api/webhooks/[token]/route.js, the one place that needs it).
export const supabaseAdmin = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY,
  { auth: { persistSession: false, autoRefreshToken: false } }
)
