import { createClient as createAdminClient } from '@supabase/supabase-js'
import { GRAPH_ATTACH_BYTES, graphSendMail, graphToken } from '@/lib/ms-graph'
import { buildProformaMail, mailList, type ProformaMailRow } from '@/lib/proforma-mail'
import type { AttachedFile } from '@/lib/types'

/**
 * Sends the hotel's final proforma to the agency's finance team once their finance member gave the final OK on
 * the amount (supabase/migrations/20270129_proforma_mail_to_finance.sql queues it). To agencies.finance_email,
 * else the agency's billing email; the proforma files ride along as attachments.
 *
 * Needs, in the server environment (Vercel project settings):
 *   SUPABASE_SERVICE_ROLE_KEY – to claim the queue and read the files
 * and either (preferred) an Outlook mailbox through Microsoft Graph, so the mail also lands in its Sent Items:
 *   MS_TENANT_ID, MS_CLIENT_ID, MS_CLIENT_SECRET – Entra app with Mail.Send (lib/ms-graph.ts)
 *   PROFORMA_MAIL_FROM        – the mailbox it sends from (the one the app is allowed to use)
 * or Resend:
 *   RESEND_API_KEY, NOTIFY_EMAIL_FROM
 * Without them nothing is sent: the queue waits, and the finance window shows "메일 대기".
 */

const RESEND_ATTACH_BYTES = 25 * 1024 * 1024

type Sender =
  | { kind: 'graph'; token: string; from: string }
  | { kind: 'resend'; key: string; from: string }

async function sender(): Promise<Sender | undefined> {
  const graphFrom = process.env.PROFORMA_MAIL_FROM?.trim()
  if (graphFrom) {
    const token = await graphToken()
    if (token) return { kind: 'graph', token, from: graphFrom }
  }
  const key = process.env.RESEND_API_KEY
  const from = process.env.NOTIFY_EMAIL_FROM
  return key && from ? { kind: 'resend', key, from } : undefined
}

export async function sendProformaMails(appUrl: string) {
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!serviceKey) return { enabled: false }
  const via = await sender()
  if (!via) return { enabled: false }
  const maxBytes = via.kind === 'graph' ? GRAPH_ATTACH_BYTES : RESEND_ATTACH_BYTES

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

      const attachments: { name: string; contentType?: string; base64: string }[] = []
      const attached: string[] = []
      const missing: string[] = []
      let total = 0
      for (const f of row.files ?? []) {
        if (!f.path) {
          missing.push(f.name)
          continue
        }
        const { data: blob } = await admin.storage.from('attachments').download(f.path)
        if (!blob || total + blob.size > maxBytes) {
          missing.push(f.name)
          continue
        }
        total += blob.size
        attachments.push({ name: f.name, contentType: blob.type || undefined, base64: Buffer.from(await blob.arrayBuffer()).toString('base64') })
        attached.push(f.name)
      }

      const mail = buildProformaMail(row, appUrl, attached, missing)
      if (via.kind === 'graph') {
        await graphSendMail(via.token, {
          from: { address: via.from, name: 'Hotel Like Local' },
          to,
          subject: mail.subject,
          html: mail.html,
          attachments,
        })
      } else {
        const res = await fetch('https://api.resend.com/emails', {
          method: 'POST',
          headers: { Authorization: `Bearer ${via.key}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            from: via.from,
            to,
            subject: mail.subject,
            text: mail.text,
            html: mail.html,
            attachments: attachments.map((a) => ({ filename: a.name, content: a.base64 })),
          }),
        })
        if (!res.ok) throw new Error(`send_${res.status}`)
      }
      await admin.rpc('finish_proforma_mail', { p_id: row.id, p_ok: true, p_to: to.join(', ') })
      sent++
    } catch {
      await admin.rpc('finish_proforma_mail', { p_id: row.id, p_ok: false, p_to: to.join(', ') })
      failed++
    }
  }
  return { enabled: true, sent, failed }
}
