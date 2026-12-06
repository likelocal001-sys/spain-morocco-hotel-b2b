import { createClient as createAdminClient } from '@supabase/supabase-js'
import { NextResponse, type NextRequest } from 'next/server'
import { buildEmail, type QueuedRow } from '@/lib/notification-email'
import { createClient } from '@/lib/supabase/server'

/**
 * Emails out notifications the database has written (see supabase/migrations/20261207_notifications.sql).
 * The app calls this after a save; any signed-in user may trigger it, but it only ever sends what is
 * waiting in the queue, to the people it is addressed to.
 *
 * Needs, in the server environment (e.g. Vercel project settings):
 *   SUPABASE_SERVICE_ROLE_KEY  – to claim the queued notifications and read the recipients' addresses
 *   RESEND_API_KEY             – Resend (resend.com) API key
 *   NOTIFY_EMAIL_FROM          – sender, e.g. "Spain Hotel Desk <avisos@your-domain.com>" (verified in Resend)
 * Without them nothing is sent; notifications still appear in the app.
 */

export async function POST(request: NextRequest) {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'unauthorized' }, { status: 401 })

  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY
  const resendKey = process.env.RESEND_API_KEY
  const from = process.env.NOTIFY_EMAIL_FROM
  if (!serviceKey || !resendKey || !from) return NextResponse.json({ enabled: false })

  const admin = createAdminClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  })
  const { data, error } = await admin.rpc('claim_notification_emails', { p_limit: 50 })
  if (error) return NextResponse.json({ error: 'claim_failed' }, { status: 500 })

  const appUrl = request.nextUrl.origin
  const sent: number[] = []
  const failed: number[] = []
  for (const row of (data ?? []) as QueuedRow[]) {
    if (!row.email) {
      failed.push(row.id)
      continue
    }
    const { subject, text, html } = buildEmail(row, appUrl)
    try {
      const res = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: { Authorization: `Bearer ${resendKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ from, to: [row.email], subject, text, html }),
      })
      ;(res.ok ? sent : failed).push(row.id)
    } catch {
      failed.push(row.id)
    }
  }
  if (sent.length || failed.length) await admin.rpc('finish_notification_emails', { p_sent: sent, p_failed: failed })
  return NextResponse.json({ enabled: true, sent: sent.length, failed: failed.length })
}
