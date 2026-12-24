import { cityCurrency } from './currency'

/**
 * The email that takes a hotel's final proforma to the agency's finance team once their finance member gave the
 * final OK on the amount (rooms, price and FOC checked). Built by the server route app/api/ledger/proforma-mail.
 */

export interface ProformaMailRow {
  id: number
  hotel_name: string | null
  group_name: string | null
  reservation_id: string | null
  check_in: string | null
  city: string | null
  amount: number | string
  note: string | null
  decided_by_name: string | null
}

const escape = (text: string) =>
  text.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)

export function proformaAmount(amount: number | string, city: string | null) {
  const n = Number(amount)
  const cur = cityCurrency(city)
  return `${n.toLocaleString('es-ES', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${cur}`
}

/** Pick a list of addresses out of a free-text field: "a@x.com, b@y.com" → both. */
export function mailList(...values: (string | null | undefined)[]): string[] {
  const out: string[] = []
  for (const v of values) {
    for (const part of (v ?? '').split(/[\s,;]+/)) {
      const a = part.trim().toLowerCase()
      if (/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(a) && !out.includes(a)) out.push(a)
    }
    if (out.length) break
  }
  return out
}

export function buildProformaMail(row: ProformaMailRow, appUrl: string, attached: string[], missing: string[]) {
  const hotel = row.hotel_name ?? ''
  const group = row.group_name ?? ''
  const amount = proformaAmount(row.amount, row.city)
  const subject = `[PROFORMA] ${group} · ${hotel}${row.check_in ? ` · ${row.check_in}` : ''} · ${amount}`
  const lines = [
    `최종 확인된 호텔 PROFORMA입니다.`,
    ``,
    `단체: ${group}${row.reservation_id ? ` (${row.reservation_id})` : ''}`,
    `호텔: ${hotel}`,
    row.check_in ? `체크인: ${row.check_in}` : '',
    `금액: ${amount} (시티택스 별도)`,
    row.decided_by_name ? `최종 확인: ${row.decided_by_name}` : '',
    row.note ? `메모: ${row.note}` : '',
    ``,
    attached.length ? `첨부: ${attached.join(', ')}` : '첨부 파일이 없습니다. 앱에서 확인해 주세요.',
    missing.length ? `첨부하지 못한 파일(앱에서 확인): ${missing.join(', ')}` : '',
    ``,
    appUrl,
  ].filter((l, i, all) => l !== '' || (i > 0 && all[i - 1] !== ''))
  const text = lines.join('\n')
  const html = `<div style="font-family:Arial,sans-serif;font-size:14px;line-height:1.5;color:#222">
<p style="margin:0 0 12px"><strong>최종 확인된 호텔 PROFORMA입니다.</strong></p>
<table style="border-collapse:collapse;margin:0 0 12px">
${[
  ['단체', `${group}${row.reservation_id ? ` (${row.reservation_id})` : ''}`],
  ['호텔', hotel],
  ['체크인', row.check_in ?? ''],
  ['금액', `${amount} (시티택스 별도)`],
  ['최종 확인', row.decided_by_name ?? ''],
  ['메모', row.note ?? ''],
]
  .filter(([, v]) => v)
  .map(([k, v]) => `<tr><td style="padding:2px 12px 2px 0;color:#666">${k}</td><td style="padding:2px 0"><strong>${escape(v)}</strong></td></tr>`)
  .join('\n')}
</table>
<p style="margin:0 0 12px;color:#555">${attached.length ? `첨부: ${escape(attached.join(', '))}` : '첨부 파일이 없습니다. 앱에서 확인해 주세요.'}</p>
${missing.length ? `<p style="margin:0 0 12px;color:#b45309">첨부하지 못한 파일(앱에서 확인): ${escape(missing.join(', '))}</p>` : ''}
<p style="margin:0"><a href="${escape(appUrl)}">${escape(appUrl)}</a></p>
</div>`
  return { subject, text, html }
}
