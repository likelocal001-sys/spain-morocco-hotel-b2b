import { createClient as createAdminClient } from '@supabase/supabase-js'
import { NextResponse, type NextRequest } from 'next/server'
import { buildProformaMail, mailList, type ProformaMailRow } from '@/lib/proforma-mail'
import { createClient } from '@/lib/supabase/server'
import type { AttachedFile } from '@/lib/types'

/**
 * Sends the hotel's final proforma to the agency's finance team once their finance member gave the final OK on
 * the amount (supabase/migrations/20270129_proforma_mail_to_finance.sql queues it). To agencies.finance_email,
 * else the agency's billing email; the proforma files ride along as attachments.
 *
 * Needs, in the server environment (Vercel project settings):
 *   SUPABASE_SERVICE_ROLE_KEY – to claim the queue and read the files
 *   RESEND_API_KEY            – Resend (resend.com) API key
 *   NOTIFY_EMAIL_FROM         – sender, verified in Resend
 * Without them nothing is sent: the queue waits, and the finance window shows "메일 대기".
 */

export const maxDuration = 60

const MAX_ATTACH_BYTES = 25 * 1024 * 1024

async function run(appUrl: string) {
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY
  const resendKey = process.env.RESEND_API_KEY
  const from = process.env.NOTIFY_EMAIL_FROM
  if (!serviceKey || !resendKey || !from) return { enabled: false }

  const admin = createAdminClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  })
  const { data, error } = await admin.rpc('claim_proforma_mails', { p_limit: 10 })
  if (error) throw error

  let sent = 0
  let failed = 0
  for (const row of (data ?? []) as (ProformaMailRow & { agency_id: string; files: AttachedFile[] | null })[]) {
    let to: string[] = []
    try {
      const { data: agency } = await admin.from('agencies').select('finance_email, billing').eq('id', row.agency_id).single()
      to = mailList(agency?.finance_email, (agency?.billing as { billingEmail?: string } | null)?.billingEmail)
      if (!to.length) throw new Error('no_finance_address')

      const attachments: { filename: string; content: string }[] = []
      const attached: string[] = []
      const missing: string[] = []
      let total = 0
      for (const f of row.files ?? []) {
        if (!f.path) {
          missing.push(f.name)
          continue
        }
        const { data: blob } = await admin.storage.from('attachments').download(f.path)
        if (!blob || total + blob.size > MAX_ATTACH_BYTES) {
          missing.push(f.name)
          continue
        }
        total += blob.size
        attachments.push({ filename: f.name, content: Buffer.from(await blob.arrayBuffer()).toString('base64') })
        attached.push(f.name)
      }

      const mail = buildProformaMail(row, appUrl, attached, missing)
      const res = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: { Authorization: `Bearer ${resendKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ from, to, subject: mail.subject, text: mail.text, html: mail.html, attachments }),
      })
      if (!res.ok) throw new Error(`send_${res.status}`)
      await admin.rpc('finish_proforma_mail', { p_id: row.id, p_ok: true, p_to: to.join(', ') })
      sent++
    } catch {
      await admin.rpc('finish_proforma_mail', { p_id: row.id, p_ok: false, p_to: to.join(', ') })
      failed++
    }
  }
  return { enabled: true, sent, failed }
}

/** The app's call right after the final OK (any signed-in user; it only sends what is queued, once). */
export async function POST(request: NextRequest) {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'unauthorized' }, { status: 401 })
  try {
    return NextResponse.json(await run(request.nextUrl.origin))
  } catch {
    return NextResponse.json({ error: 'claim_failed' }, { status: 500 })
  }
}
