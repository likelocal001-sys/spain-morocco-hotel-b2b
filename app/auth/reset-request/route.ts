import { createClient as createPlainClient } from '@supabase/supabase-js'
import { NextResponse, type NextRequest } from 'next/server'
import { createClient } from '@/lib/supabase/server'

/**
 * Sends a password-reset email through Supabase Auth.
 * - `{ email }`: anyone (the "forgot password" screen). The answer is the same whether or not the address exists.
 * - `{ memberId }`: an admin from the Members tab. `log_password_reset` checks the caller is an admin and logs it.
 * The link must work in whatever browser the member opens it, so it is sent with the implicit flow
 * (tokens in the URL fragment, read by /auth/update-password) instead of PKCE, which needs the requester's browser.
 * Lives under /auth so the session proxy lets signed-out users reach it.
 */
export async function POST(request: NextRequest) {
  const body = (await request.json().catch(() => ({}))) as { email?: unknown; memberId?: unknown }
  let email: string | null = null

  if (typeof body.memberId === 'string') {
    const supabase = await createClient()
    const { data, error } = await supabase.rpc('log_password_reset', { p_id: body.memberId })
    if (error || typeof data !== 'string') return NextResponse.json({ error: 'forbidden' }, { status: 403 })
    email = data
  } else if (typeof body.email === 'string' && /^\S+@\S+\.\S+$/.test(body.email.trim())) {
    email = body.email.trim().toLowerCase()
  }
  if (!email) return NextResponse.json({ error: 'invalid' }, { status: 400 })

  const supabase = createPlainClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
    auth: { flowType: 'implicit', persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  })
  const { error } = await supabase.auth.resetPasswordForEmail(email, {
    redirectTo: `${request.nextUrl.origin}/auth/update-password`,
  })
  if (error?.status === 429) return NextResponse.json({ error: 'rate_limited' }, { status: 429 })
  if (error) return NextResponse.json({ error: 'failed' }, { status: 500 })
  return NextResponse.json({ ok: true })
}
