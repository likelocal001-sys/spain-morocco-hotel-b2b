import { createClient as createAdminClient } from '@supabase/supabase-js'
import { NextResponse } from 'next/server'
import { hotelBalances, ledgerFromRow } from '@/lib/ledger'
import { hotelManager, managedMailMark } from '@/lib/hotel-managed'
import { buildLedgerEmail } from '@/lib/ledger-email'
import { createClient } from '@/lib/supabase/server'
import type { Hotel, HotelContact } from '@/lib/types'

/**
 * Emails the bank receipts an agency's finance member registered to the hotel's contacts
 * (see supabase/migrations/20270106_finance_ledger.sql). Any signed-in user may trigger it; it only sends
 * what is waiting. Needs SUPABASE_SERVICE_ROLE_KEY, RESEND_API_KEY and NOTIFY_EMAIL_FROM; without them
 * the receipts stay "waiting" and operations forward them by hand.
 */
export async function POST() {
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
  const { data, error } = await admin.rpc('claim_ledger_emails', { p_limit: 20 })
  if (error) return NextResponse.json({ error: 'claim_failed' }, { status: 500 })
  const claimed = ((data ?? []) as Record<string, unknown>[]).map(ledgerFromRow)

  let sent = 0
  let failed = 0
  for (const e of claimed) {
    let ok = false
    let to: string[] = []
    try {
      const [{ data: hotel }, { data: agency }, { data: rows }] = await Promise.all([
        admin.from('hotels').select('data').eq('id', e.hotelId).maybeSingle(),
        admin.from('agencies').select('name_es, name_ko').eq('id', e.agencyId).maybeSingle(),
        admin.from('hotel_ledger').select('*').eq('agency_id', e.agencyId).eq('hotel_id', e.hotelId),
      ])
      const manager = hotelManager(hotel?.data as Pick<Hotel, 'managedBy'> | null)
      if (manager) {
        // A wholesaler handles this hotel (HOTUSA, LUSANOVA): never write to it directly. Operations forward it.
        await admin.rpc('finish_ledger_email', { p_id: e.id, p_ok: false, p_to: managedMailMark(manager) })
        failed++
        continue
      }
      const contacts = ((hotel?.data as { contacts?: HotelContact[] } | null)?.contacts ?? []) as HotelContact[]
      to = [...new Set(contacts.map((c) => c.email?.trim()).filter((m): m is string => Boolean(m && m.includes('@'))))]
      if (to.length) {
        const balance = hotelBalances(((rows ?? []) as Record<string, unknown>[]).map(ledgerFromRow))[0]
        const { subject, text, html } = buildLedgerEmail(e, balance, agency?.name_es || agency?.name_ko || '')
        const attachments = (
          await Promise.all(
            e.files.map(async (f) => {
              if (!f.path) return null
              const { data: signed } = await admin.storage.from('attachments').createSignedUrl(f.path, 60 * 60)
              return signed ? { filename: f.name, path: signed.signedUrl } : null
            }),
          )
        ).filter(Boolean)
        const res = await fetch('https://api.resend.com/emails', {
          method: 'POST',
          headers: { Authorization: `Bearer ${resendKey}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ from, to, subject, text, html, attachments }),
        })
        ok = res.ok
      }
    } catch {
      ok = false
    }
    await admin.rpc('finish_ledger_email', { p_id: e.id, p_ok: ok, p_to: to.join(', ') || null })
    if (ok) sent++
    else failed++
  }
  return NextResponse.json({ enabled: true, sent, failed })
}
