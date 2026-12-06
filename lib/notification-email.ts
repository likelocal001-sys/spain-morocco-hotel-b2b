import { cityName, dictionaries } from './i18n'
import { notificationSubject, notificationTitle } from './notifications'
import type { Lang } from './types'

/** A queued notification as claim_notification_emails() returns it. */
export interface QueuedRow {
  id: number
  email: string | null
  full_name: string | null
  role: string | null
  reservation_id: string | null
  kind: string
  detail: { group?: string; checkIn?: string; city?: string; note?: string } | null
}

const escape = (text: string) =>
  text.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)

export function buildEmail(row: QueuedRow, appUrl: string) {
  // Agencies read Korean; operations get Spanish first, then Korean.
  const langs: Lang[] = row.role === 'client' ? ['ko'] : ['es', 'ko']
  const n = { reservationId: row.reservation_id, detail: row.detail ?? {} }
  const parts = langs.map((lang) => {
    const t = dictionaries[lang]
    return {
      title: notificationTitle(row.kind, t),
      subject: notificationSubject(n, n.detail.city ? cityName(n.detail.city, lang) : undefined, { withCode: false }),
    }
  })
  const note = n.detail.note?.trim()
  const subject = `[Spain Hotel Desk] ${parts.map((p) => p.title).join(' / ')}${n.detail.group ? ` · ${n.detail.group}` : ''}`
  const text = [
    ...parts.flatMap((p) => [p.title, p.subject, '']),
    ...(note ? [`“${note}”`, ''] : []),
    appUrl,
  ].join('\n')
  const html = `<div style="font-family:system-ui,sans-serif;font-size:14px;line-height:1.5;color:#111">
${parts.map((p) => `<p style="margin:0 0 12px"><strong>${escape(p.title)}</strong><br><span style="color:#555">${escape(p.subject)}</span></p>`).join('\n')}
${note ? `<p style="margin:0 0 12px;padding:8px 12px;background:#f5f5f5;border-radius:4px">“${escape(note)}”</p>` : ''}
<p style="margin:16px 0 0"><a href="${escape(appUrl)}" style="color:#b91c1c">${escape(appUrl)}</a></p>
</div>`
  return { subject, text, html }
}
