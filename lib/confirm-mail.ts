import { cityName } from './i18n'
import { cityCurrency, currentFx, moneyText, type FxRate } from './currency'
import { nightsBetween } from './format'
import type { Hotel, Reservation, Stay } from './types'

/**
 * The agency's hotel confirmation schedule, counted back from the departure (first check-in).
 * The database runs it every morning (supabase/migrations/20261227_hotel_confirm_schedule.sql).
 */
export const BLOCK_BY_DAYS = 40
export const REQUEST_DAYS = 32
export const AUTO_CONFIRM_DAYS = 30
/** Groups leaving before this were already within 32 days when the schedule started: the agency confirms them. */
export const SCHEDULE_FROM = '2027-01-17'
/** January 2027 departures are exempt from the 40-day booking target (the first month). */
export const BLOCK_RULE_FROM = '2027-02-01'

const addDays = (iso: string, days: number) => {
  const d = new Date(`${iso}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
}

export function departureOf(r: Pick<Reservation, 'stays' | 'checkIn'>) {
  const dates = (r.stays ?? []).map((s) => s.checkIn).filter(Boolean).sort()
  return dates[0] ?? r.checkIn
}

/** The dates of the schedule for this booking; `auto` is false for groups the agency confirms by hand. */
export function confirmSchedule(r: Pick<Reservation, 'stays' | 'checkIn'>) {
  const departure = departureOf(r)
  return {
    departure,
    blockBy: departure >= BLOCK_RULE_FROM ? addDays(departure, -BLOCK_BY_DAYS) : undefined,
    requestOn: addDays(departure, -REQUEST_DAYS),
    autoOn: addDays(departure, -AUTO_CONFIRM_DAYS),
    auto: departure >= SCHEDULE_FROM,
  }
}

export interface StaffMailbox {
  id: string
  email: string
  name: string
}

/**
 * Who sends the request: the staff member who handles most of the group's stays (the first stay's owner on a
 * tie), among those whose mailbox the server can send from.
 */
export function pickSender(stays: Stay[], staff: StaffMailbox[], canSend: (email: string) => boolean) {
  const count = new Map<string, { n: number; first: number }>()
  stays.forEach((s, i) => {
    const id = s.owner?.id
    if (!id) return
    const c = count.get(id) ?? { n: 0, first: i }
    c.n++
    count.set(id, c)
  })
  const ranked = [...count.entries()].sort((a, b) => b[1].n - a[1].n || a[1].first - b[1].first).map(([id]) => id)
  for (const id of ranked) {
    const person = staff.find((p) => p.id === id)
    if (person && canSend(person.email)) return person
  }
  return undefined
}

/**
 * Mailboxes the server may send from (Microsoft Graph, application permission Mail.Send): the staff addresses
 * listed in MAIL_SENDERS, or every address of the domain in MAIL_SENDER_DOMAIN.
 */
export function mailboxAllowed(email: string, env: { MAIL_SENDERS?: string; MAIL_SENDER_DOMAIN?: string }) {
  const e = email.trim().toLowerCase()
  const list = (env.MAIL_SENDERS ?? '').split(',').map((x) => x.trim().toLowerCase()).filter(Boolean)
  if (list.length) return list.includes(e)
  const domain = (env.MAIL_SENDER_DOMAIN ?? '').trim().toLowerCase()
  return Boolean(domain) && e.endsWith(`@${domain}`)
}

const escape = (text: string) =>
  text.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)

const DAYS = ['일', '월', '화', '수', '목', '금', '토']
const koDate = (iso: string) => {
  const d = new Date(`${iso}T00:00:00Z`)
  return `${d.getUTCMonth() + 1}월 ${d.getUTCDate()}일(${DAYS[d.getUTCDay()]})`
}
const shortDate = (iso: string) => `${iso.slice(5, 7)}.${iso.slice(8, 10)}`

/** The confirmation request the agency receives at D-32 (Korean). Shows only what the agency may see. */
export function buildConfirmMail(r: Reservation, hotels: Hotel[], sender: StaffMailbox, appUrl: string, fx: FxRate = currentFx()) {
  const { departure, autoOn } = confirmSchedule(r)
  const rows = [...(r.stays ?? [])]
    .sort((a, b) => a.checkIn.localeCompare(b.checkIn))
    .map((s) => {
      const h = hotels.find((x) => x.id === s.hotelId)
      const n = r.negotiation?.[s.id]
      const rate = (type: 'single' | 'twin') => n?.rates?.[type] ?? n?.rate ?? h?.rates?.[type]
      // A Moroccan hotel's rates are dirhams, with their euro guide.
      const euro = (v?: number) =>
        typeof v === 'number' && v > 0 ? (cityCurrency(s.city) === 'MAD' ? moneyText(v, 'MAD', 'ko', fx) : `€${v}`) : '-'
      // Moroccan hotels are checked by our manager and sold in the package price: no rates or deposit for the agency.
      const internal = cityCurrency(s.city) === 'MAD'
      return {
        dates: `${shortDate(s.checkIn)}~${shortDate(s.checkOut)} (${nightsBetween(s.checkIn, s.checkOut)}박)`,
        city: cityName(s.city, 'ko'),
        hotel: h ? `${h.nameEs} ${'★'.repeat(h.stars)}` : '-',
        rates: internal ? 'TON EURASIA 확인' : `S ${euro(rate('single'))} / T ${euro(rate('twin'))}`,
        deposit: internal ? '-' : n?.deposit ? `${n.deposit}%` : '없음',
      }
    })
  const rooms = `싱글 ${r.rooms?.single ?? 0} · 트윈 ${r.rooms?.twin ?? 0}${r.rooms?.triple ? ` · 트리플 ${r.rooms.triple}` : ''}`
  const subject = `[호텔 확정 요청] ${r.groupName} · 출발 ${shortDate(departure)} · ${shortDate(autoOn)}까지 확정해 주세요`
  const intro = [
    '안녕하세요.',
    `Hotel Like Local 예약팀 ${sender.name}입니다.`,
    '',
    `아래 단체(${r.groupName}, 출발 ${koDate(departure)})의 호텔을 모두 블록해 두었습니다.`,
    `호텔별 요금·디파짓 조건과 호텔 메일을 시스템에서 확인하시고 ${koDate(autoOn)}까지 확정 또는 거부해 주세요.`,
    `기한까지 답이 없으면 ${koDate(autoOn)}에 출발과 모든 호텔이 자동으로 확정됩니다.`,
  ]
  const text = [
    ...intro,
    '',
    `객실: ${rooms}`,
    ...rows.map((x) => `- ${x.dates} ${x.city} · ${x.hotel} · ${x.rates} · 디파짓 ${x.deposit}`),
    '',
    `확인·확정: ${appUrl}`,
    '',
    `${sender.name} · Hotel Like Local`,
    sender.email,
  ].join('\n')
  const td = 'padding:6px 8px;border-bottom:1px solid #e5e5e5;text-align:left;vertical-align:top'
  const html = `<div style="font-family:system-ui,'Apple SD Gothic Neo','Malgun Gothic',sans-serif;font-size:14px;line-height:1.6;color:#111">
${intro.map((l) => (l ? `<p style="margin:0">${escape(l)}</p>` : '<br>')).join('\n')}
<p style="margin:16px 0 4px"><strong>객실</strong> ${escape(rooms)}</p>
<table style="border-collapse:collapse;font-size:13px;margin:4px 0 16px">
<thead><tr>${['날짜', '도시', '호텔', '1박 요금', '디파짓'].map((h) => `<th style="${td};background:#f5f5f5">${h}</th>`).join('')}</tr></thead>
<tbody>
${rows.map((x) => `<tr>${[x.dates, x.city, x.hotel, x.rates, x.deposit].map((v) => `<td style="${td}">${escape(v)}</td>`).join('')}</tr>`).join('\n')}
</tbody>
</table>
<p style="margin:0 0 20px"><a href="${escape(appUrl)}" style="display:inline-block;padding:10px 16px;background:#b91c1c;color:#fff;border-radius:6px;text-decoration:none">시스템에서 확인·확정하기</a></p>
<p style="margin:0;color:#555">${escape(sender.name)} · Hotel Like Local<br>${escape(sender.email)}</p>
</div>`
  return { subject, text, html }
}
