import { HOTEL_CLIENT } from './hotel-emails'
import { CITY_INFO, isKnownCity } from './i18n'
import type { Hotel } from './types'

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
  hotels: Hotel[]
  emails: string[]
  cities: string[]
  /** Every hotel of the group has been sent the notice. */
  sent: boolean
  sentAt?: string
  sentBy?: string
}

/**
 * One email per address: hotels that share an address (a chain's central booking desk) are told
 * in one email, and a hotel with two addresses gets one email to both.
 */
export function noticeGroups(hotels: Hotel[]): NoticeGroup[] {
  const parent = new Map<string, string>()
  const find = (x: string): string => {
    const p = parent.get(x) ?? x
    if (p === x) return x
    const root = find(p)
    parent.set(x, root)
    return root
  }
  const union = (a: string, b: string) => parent.set(find(a), find(b))
  const eligible = hotels.filter((h) => noticeApplies(h) && hotelEmails(h).length > 0)
  for (const h of eligible) for (const e of hotelEmails(h)) union(`h:${h.id}`, `e:${e}`)
  const groups = new Map<string, { hotels: Hotel[]; emails: Set<string> }>()
  for (const h of eligible) {
    const k = find(`h:${h.id}`)
    const g = groups.get(k) ?? { hotels: [], emails: new Set<string>() }
    g.hotels.push(h)
    hotelEmails(h).forEach((e) => g.emails.add(e))
    groups.set(k, g)
  }
  return [...groups.entries()]
    .map(([key, g]) => {
      const hotels = [...g.hotels].sort((a, b) => a.nameEs.localeCompare(b.nameEs))
      const latest = hotels.map((h) => h.notice).filter(Boolean).sort((a, b) => b!.sentAt.localeCompare(a!.sentAt))[0]
      return {
        key,
        hotels,
        emails: [...g.emails],
        cities: [...new Set(hotels.map((h) => h.city))].sort(),
        sent: hotels.every((h) => h.notice),
        sentAt: latest?.sentAt,
        sentBy: latest?.sentBy,
      }
    })
    .sort((a, b) => a.cities[0].localeCompare(b.cities[0]) || a.hotels[0].nameEs.localeCompare(b.hotels[0].nameEs))
}
