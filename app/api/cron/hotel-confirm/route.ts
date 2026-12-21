import { createClient as createAdminClient } from '@supabase/supabase-js'
import { NextResponse, type NextRequest } from 'next/server'
import { fetchFx } from '@/lib/fx-server'
import { buildConfirmMail, mailboxAllowed, pickSender, type StaffMailbox } from '@/lib/confirm-mail'
import { createClient } from '@/lib/supabase/server'
import type { Hotel, Reservation } from '@/lib/types'

/**
 * Runs the agency's hotel confirmation schedule (supabase/migrations/20261227_hotel_confirm_schedule.sql) and
 * sends the D-32 confirmation requests it queued: from the Outlook mailbox of the staff member who handles most
 * of the group's stays (through Microsoft Graph, so the email also lands in that mailbox's Sent Items), to the
 * agency's confirmation addresses. Vercel calls it every morning (vercel.json); the app calls it too when
 * someone opens it. It only ever sends what is queued, once.
 *
 * Needs, in the server environment (Vercel project settings):
 *   SUPABASE_SERVICE_ROLE_KEY                  – to read the bookings and mark the requests sent
 *   MS_TENANT_ID, MS_CLIENT_ID, MS_CLIENT_SECRET – a Microsoft Entra app with the application permission Mail.Send
 *   MAIL_SENDER_DOMAIN (e.g. toneurasia.com) or MAIL_SENDERS (comma-separated addresses) – who may send
 *   CRON_SECRET (optional)                     – when set, the scheduled call must carry it (Vercel adds it)
 */

export const maxDuration = 60

const APP_URL = process.env.APP_URL ?? 'https://hotel.likelocal.co.kr'

async function graphToken() {
  const { MS_TENANT_ID, MS_CLIENT_ID, MS_CLIENT_SECRET } = process.env
  if (!MS_TENANT_ID || !MS_CLIENT_ID || !MS_CLIENT_SECRET) return undefined
  const res = await fetch(`https://login.microsoftonline.com/${encodeURIComponent(MS_TENANT_ID)}/oauth2/v2.0/token`, {
    method: 'POST',
    body: new URLSearchParams({
      client_id: MS_CLIENT_ID,
      client_secret: MS_CLIENT_SECRET,
      scope: 'https://graph.microsoft.com/.default',
      grant_type: 'client_credentials',
    }),
  })
  if (!res.ok) throw new Error(`graph_token_${res.status}`)
  return ((await res.json()) as { access_token: string }).access_token
}

const titleCase = (name: string) => name.replace(/\b\p{L}/gu, (c) => c.toUpperCase())

async function run() {
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!serviceKey) return { enabled: false }
  const admin = createAdminClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  })
  await admin.rpc('run_confirm_schedule')

  const senders = { MAIL_SENDERS: process.env.MAIL_SENDERS, MAIL_SENDER_DOMAIN: process.env.MAIL_SENDER_DOMAIN }
  const canSend = (email: string) => mailboxAllowed(email, senders)
  const { data: staffRows } = await admin.from('profiles').select('id, email, full_name').in('role', ['admin', 'staff'])
  const staff: StaffMailbox[] = (staffRows ?? [])
    .filter((p) => p.email)
    .map((p) => ({ id: p.id, email: p.email, name: titleCase(p.full_name || p.email) }))
  if (!staff.some((p) => canSend(p.email))) return { enabled: false }
  const token = await graphToken()
  if (!token) return { enabled: false }

  const { data: claimed, error } = await admin.rpc('claim_confirm_mails', { p_limit: 20 })
  if (error) throw error
  let sent = 0
  let failed = 0
  for (const job of (claimed ?? []) as { reservation_id: string }[]) {
    const finish = (ok: boolean, from: StaffMailbox | null, to: string[], err?: string) =>
      admin.rpc('finish_confirm_mail', {
        p_reservation: job.reservation_id,
        p_ok: ok,
        p_from: from?.email ?? null,
        p_from_name: from?.name ?? null,
        p_to: to,
        p_error: err ?? null,
      })
    try {
      const { data: row } = await admin
        .from('reservations')
        .select('id, agency_id, status, data')
        .eq('id', job.reservation_id)
        .single()
      if (!row || row.status === 'cancelled') throw new Error('reservation_gone')
      const r = { ...(row.data as Reservation), id: row.id, agencyId: row.agency_id, status: row.status } as Reservation
      const { data: agency } = await admin.from('agencies').select('confirm_emails').eq('id', row.agency_id).single()
      const to: string[] = agency?.confirm_emails ?? []
      if (to.length === 0) throw new Error('no_agency_address')
      const sender = pickSender(r.stays ?? [], staff, canSend) ?? staff.find((p) => canSend(p.email))!
      const hotelIds = [...new Set((r.stays ?? []).map((s) => s.hotelId).filter(Boolean))] as string[]
      const { data: hotelRows } = await admin.from('hotels').select('id, data').in('id', hotelIds)
      const hotels = (hotelRows ?? []).map((h) => ({ ...(h.data as Hotel), id: h.id }))
      const mail = buildConfirmMail(r, hotels, sender, APP_URL, await fetchFx())

      const res = await fetch(`https://graph.microsoft.com/v1.0/users/${encodeURIComponent(sender.email)}/sendMail`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: {
            subject: mail.subject,
            body: { contentType: 'HTML', content: mail.html },
            from: { emailAddress: { address: sender.email, name: `${sender.name} · Hotel Like Local` } },
            toRecipients: to.map((address) => ({ emailAddress: { address } })),
          },
          saveToSentItems: true,
        }),
      })
      if (!res.ok) throw new Error(`graph_send_${res.status}: ${(await res.text()).slice(0, 200)}`)
      await finish(true, sender, to)
      sent++
    } catch (e) {
      await finish(false, null, [], e instanceof Error ? e.message : String(e))
      failed++
    }
  }
  return { enabled: true, sent, failed }
}

/** The scheduled call (Vercel Cron). */
export async function GET(request: NextRequest) {
  const secret = process.env.CRON_SECRET
  if (secret && request.headers.get('authorization') !== `Bearer ${secret}`) {
    return NextResponse.json({ error: 'unauthorized' }, { status: 401 })
  }
  return NextResponse.json(await run())
}

/** The app's call when someone opens it. */
export async function POST() {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'unauthorized' }, { status: 401 })
  return NextResponse.json(await run())
}
