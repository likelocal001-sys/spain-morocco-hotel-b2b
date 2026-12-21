import { HOTEL_CLIENT } from './hotel-emails'
import { CITY_INFO, isKnownCity } from './i18n'
import type { Hotel, Reservation } from './types'
import { directMailBlocked } from '@/lib/hotel-managed'

/** The company that signed the authorisation letter and is invoiced by the hotels. */
export const CLIENT_LEGAL_NAME = 'TON EURASIA S.L.'
export const CLIENT_CIF = 'B56729213'
/** File name staff attach to the notice (the signed authorisation letter). */
export const NOTICE_ATTACHMENT = 'Carta_autorizacion_TON_EURASIA_Like_Local.pdf'

export const NOTICE_SUBJECT = `${HOTEL_CLIENT} – Nuevo contacto para reservas de grupos: Like Local`

/** One-off notice to every hotel: Like Local now books for TON TOUR. Ends where the Outlook signature goes. */
export function buildNoticeEmail() {
  return [
    'Estimados señores:',
    '',
    `Les informamos de que, a partir de ahora, Like Local gestionará en nombre de ${HOTEL_CLIENT} (${CLIENT_LEGAL_NAME}) las reservas de grupos en España y Portugal.`,
    '',
    'Para ustedes no cambia nada en lo esencial:',
    `• Las facturas se siguen emitiendo a nombre de ${CLIENT_LEGAL_NAME} (CIF ${CLIENT_CIF}).`,
    `• Los pagos los sigue realizando directamente ${HOTEL_CLIENT}, como hasta ahora.`,
    '• Like Local no percibe ninguna comisión del hotel. Por favor, cotícennos siempre tarifas netas, sin comisión.',
    '',
    `A partir de hoy recibirán nuestras solicitudes desde esta dirección de correo. Adjuntamos la carta de autorización firmada por ${CLIENT_LEGAL_NAME}.`,
    '',
    'Muchas gracias por su colaboración.',
    '',
    'Un cordial saludo,',
    '',
    '',
  ].join('\n')
}

/** The letter covers Spain and Portugal; hotels in a known city elsewhere get no notice. */
export const noticeApplies = (h: Hotel) => !isKnownCity(h.city) || ['ES', 'PT'].includes(CITY_INFO[h.city].country)

/**
 * Wholesalers (tour operators that resell many hotels) are not the hotel itself: the notice goes
 * to the hotel's own address, and a shared wholesaler address would otherwise merge dozens of
 * unrelated hotels into one email.
 */
export const WHOLESALER_DOMAINS = ['lusanova.pt']

export const hotelEmails = (h: Hotel) => [
  ...new Set(
    (h.contacts ?? [])
      .map((c) => c.email?.trim().toLowerCase() ?? '')
      .filter((e) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e) && !WHOLESALER_DOMAINS.includes(e.split('@')[1])),
  ),
]

export interface NoticeGroup {
  key: string
  /** Always one hotel: every hotel gets its own email, so it reads as written to it alone. */
  hotels: Hotel[]
  emails: string[]
  cities: string[]
  /** Other hotels whose own email also goes to one of these addresses (a chain's central desk). */
  shared: number
  sent: boolean
  sentAt?: string
  sentBy?: string
}

/**
 * One email per hotel, addressed only to that hotel's own addresses: no hotel ever sees another
 * hotel's address, and nothing reads like a mass mailing. A chain desk shared by several hotels
 * gets one email per hotel.
 */
export function noticeGroups(hotels: Hotel[]): NoticeGroup[] {
  const eligible = hotels.filter((h) => noticeApplies(h) && !directMailBlocked(h) && hotelEmails(h).length > 0)
  const users = new Map<string, number>()
  for (const h of eligible) for (const e of hotelEmails(h)) users.set(e, (users.get(e) ?? 0) + 1)
  return eligible
    .map((h) => {
      const emails = hotelEmails(h)
      return {
        key: h.id,
        hotels: [h],
        emails,
        cities: [h.city],
        shared: Math.max(0, ...emails.map((e) => (users.get(e) ?? 1) - 1)),
        sent: Boolean(h.notice),
        sentAt: h.notice?.sentAt,
        sentBy: h.notice?.sentBy,
      }
    })
    .sort((a, b) => a.cities[0].localeCompare(b.cities[0]) || a.hotels[0].nameEs.localeCompare(b.hotels[0].nameEs))
}

/**
 * Departure months ("2027-01") of the groups each hotel may host. A group counts in the month it
 * departs, with every night of its trip (also nights that run into the next month). For each stay:
 * its confirmed hotel and the hotels asked about it; while the stay has no confirmed hotel, also
 * every hotel of its city with the stars the group asked for, because those are the hotels the team
 * will ask. Cancelled bookings do
 * not count. Lets the team notify the hotels of a month's departures first.
 */
export function hotelMonths(
  reservations: Reservation[],
  inquiries: { hotelId: string; stayId: string }[],
  hotels: Pick<Hotel, 'id' | 'city' | 'stars'>[] = [],
) {
  const byCity = new Map<string, Pick<Hotel, 'id' | 'stars'>[]>()
  for (const h of hotels) byCity.set(h.city, [...(byCity.get(h.city) ?? []), h])
  const stayMonth = new Map<string, string>()
  const months = new Map<string, Set<string>>()
  const add = (hotelId: string, month: string) => {
    const set = months.get(hotelId) ?? new Set<string>()
    set.add(month)
    months.set(hotelId, set)
  }
  for (const r of reservations) {
    if (r.status === 'cancelled') continue
    const stays = r.stays ?? []
    const departure = [r.checkIn, ...stays.map((s) => s.checkIn)].filter(Boolean).sort()[0]
    if (!departure) continue
    const month = departure.slice(0, 7)
    for (const stay of stays) {
      stayMonth.set(stay.id, month)
      if (stay.hotelId) add(stay.hotelId, month)
      else for (const h of byCity.get(stay.city) ?? []) if (!stay.stars || h.stars === stay.stars) add(h.id, month)
    }
  }
  for (const q of inquiries) {
    const month = stayMonth.get(q.stayId)
    if (month) add(q.hotelId, month)
  }
  return months
}
