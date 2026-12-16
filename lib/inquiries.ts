// Asking hotels for blocks in bulk: a city owner picks a hotel and the open stays of that city, and one email
// asks for all of them. A group always stays whole in one hotel, so the hotel answers per group (yes / no).
// The same stay may be asked of several hotels at once (high season); once one hotel takes it, the other
// hotels still holding it must be told to release it.
import { cityName } from './i18n'
import { getStays } from './format'
import {
  HOTEL_CLIENT,
  paymentBlock,
  dayMonth,
  groupStaysByHotel,
  hotelEmailSubject,
  monthAbbr,
  paxLine,
  requestSignature,
  signatureLines,
  stayPeticiones,
} from './hotel-emails'
import type { HotelQuote } from './quotes'
import type { AgencyBilling, CheckRecord, Hotel, NegotiationStep, Reservation, RoomType, StaffRef, Stay, StayNegotiation } from './types'

export type InquiryStatus = 'asked' | 'accepted' | 'declined' | 'to_release' | 'released'

export interface Inquiry {
  id: number
  /** Inquiries sent in the same email share a batch. */
  batch: string
  hotelId: string
  reservationId: string
  stayId: string
  city: string
  status: InquiryStatus
  askedAt: string
  askedByName: string
  answeredAt?: string | null
  /** The hotel's price for this group, recorded from its email (required before the hotel takes it). */
  quote?: HotelQuote | null
  quotedAt?: string | null
  quotedByName?: string | null
}

export interface InquiryRow {
  id: number
  batch: string
  hotel_id: string
  reservation_id: string
  stay_id: string
  city: string
  status: InquiryStatus
  asked_at: string
  asked_by_name: string
  answered_at: string | null
  quote?: HotelQuote | null
  quoted_at?: string | null
  quoted_by_name?: string | null
}

export const fromInquiryRow = (r: InquiryRow): Inquiry => ({
  id: r.id,
  batch: r.batch,
  hotelId: r.hotel_id,
  reservationId: r.reservation_id,
  stayId: r.stay_id,
  city: r.city,
  status: r.status,
  askedAt: r.asked_at,
  askedByName: r.asked_by_name,
  answeredAt: r.answered_at,
  quote: r.quote ?? null,
  quotedAt: r.quoted_at ?? null,
  quotedByName: r.quoted_by_name ?? null,
})

export interface OpenStay {
  r: Reservation
  stay: Stay
}

/** Stays still without a hotel in bookings being worked on, earliest first. */
export function openStays(reservations: Reservation[]): OpenStay[] {
  return reservations
    .filter((r) => r.status === 'pending' || r.status === 'in_progress')
    .flatMap((r) => getStays(r).filter((s) => !s.hotelId).map((stay) => ({ r, stay })))
    .sort((a, b) => a.stay.checkIn.localeCompare(b.stay.checkIn) || a.r.groupName.localeCompare(b.r.groupName))
}

/** The hotel is below the stars the agency asked for. */
export const belowStars = (hotel: Pick<Hotel, 'stars'>, stay: Pick<Stay, 'stars'>) => hotel.stars < stay.stars

export interface InquiryItem {
  r: Reservation
  stay: Stay
}

const MESES = ['ENERO', 'FEBRERO', 'MARZO', 'ABRIL', 'MAYO', 'JUNIO', 'JULIO', 'AGOSTO', 'SEPTIEMBRE', 'OCTUBRE', 'NOVIEMBRE', 'DICIEMBRE']

/** "MARZO 2027": the month heading of an ISO date, as hotels read it. */
export const monthHeading = (iso: string) => `${MESES[Number(iso.slice(5, 7)) - 1] ?? ''} ${iso.slice(0, 4)}`

/** Items in date order, split by month of arrival. */
export function byMonth<T extends { stay: Pick<Stay, 'checkIn'> }>(items: T[]) {
  const sorted = [...items].sort((a, b) => a.stay.checkIn.localeCompare(b.stay.checkIn))
  const months: { month: string; items: T[] }[] = []
  for (const item of sorted) {
    const month = item.stay.checkIn.slice(0, 7)
    const last = months.at(-1)
    if (last?.month === month) last.items.push(item)
    else months.push({ month, items: [item] })
  }
  return months
}

/**
 * One email asking a hotel about several groups: by month of arrival (a heading per month), one numbered
 * line per group in date order, numbers running on across months so the hotel can answer "1, 3 y 5 sí".
 */
export function buildInquiryEmail(hotel: Hotel, items: InquiryItem[], billing?: AgencyBilling) {
  const months = byMonth(items)
  const first = months[0].items[0]
  const stars = [...new Set(items.map((i) => i.stay.stars))]
  const subject = [
    cityName(first.stay.city, 'es'),
    months.map((m) => monthAbbr(`${m.month}-01`).toUpperCase()).join('-'),
    hotel.nameEs,
    items.length === 1 ? first.r.groupName : `${items.length} GRUPOS`,
  ].join(' / ')
  let n = 0
  const lines = months.flatMap(({ month, items: monthItems }, m) => [
    ...(m > 0 ? [''] : []),
    `=== ${monthHeading(`${month}-01`)} (${monthItems.length} grupo${monthItems.length === 1 ? '' : 's'}) ===`,
    '',
    ...monthItems.flatMap(({ r, stay }) => {
      n += 1
      const notes = [stayPeticiones(stay), r.requests?.trim()].filter(Boolean).join('; ')
      return [
        `${n}. ${r.groupName}     IN: ${dayMonth(stay.checkIn)}     OUT: ${dayMonth(stay.checkOut)}     REG: ${r.breakfast ? 'AD' : 'SA'}     PAX: ${paxLine(r.rooms)}${stars.length > 1 ? `     ${stay.stars}*` : ''}`,
        ...(notes ? [`    Observaciones: ${notes}`] : []),
      ]
    }),
  ])
  const body = [
    'Estimados:',
    '',
    items.length === 1
      ? `De parte de ${HOTEL_CLIENT}, les solicitamos cotización para el siguiente grupo:`
      : `De parte de ${HOTEL_CLIENT}, les solicitamos cotización para los siguientes ${items.length} grupos${months.length > 1 ? `, ordenados por mes de llegada` : ''}:`,
    '',
    `HTL en ${cityName(first.stay.city, 'es')}${stars.length === 1 ? ` ${stars[0]}*` : ''}`,
    '',
    ...lines,
    '',
    items.length > 1
      ? 'Les rogamos que nos indiquen, para cada grupo (por su número), si pueden confirmarlo y en qué condiciones.'
      : 'Les rogamos que nos indiquen si pueden confirmarlo y en qué condiciones.',
    '',
    'Quedamos atentos a su respuesta.',
    '',
    ...paymentBlock(billing),
    '',
    ...signatureLines(),
  ].join('\n')
  return { subject, body }
}

/** Tells a hotel it can let go of groups we asked about and placed elsewhere. */
export function buildReleaseEmail(hotel: Hotel, items: { r: Reservation; stay: Stay }[]) {
  const first = items[0]
  const subject = `${hotelEmailSubject(first.stay.city, first.stay.checkIn, hotel.nameEs, items.map((i) => i.r.groupName))} / ANULACION SOLICITUD`
  const body = [
    'Estimados:',
    '',
    'Muchas gracias por su respuesta. Les informamos de que ya no necesitamos disponibilidad para los siguientes grupos, por lo que pueden liberar cualquier bloqueo provisional:',
    '',
    ...items.map(({ r, stay }) => `- ${r.groupName}     IN: ${dayMonth(stay.checkIn)}     OUT: ${dayMonth(stay.checkOut)}`),
    '',
    'Esperamos poder trabajar con ustedes en próximas ocasiones.',
    '',
    ...signatureLines(),
  ].join('\n')
  return { subject, body }
}

/** € per room per night below which a rate is flagged as a likely typo (e.g. the room count). */
export const MIN_PLAUSIBLE_RATE = 25
const RATE_TYPES: RoomType[] = ['single', 'twin', 'triple']

/**
 * The booking with a hotel on one stay. Prices someone actually negotiated are kept; the previous hotel's own
 * prices and prices that look like room counts are replaced by the new hotel's prices (or cleared).
 */
export function assignHotelPatch(
  r: Reservation,
  stayId: string,
  hotelId: string | undefined,
  hotelById: (id?: string) => Hotel | undefined,
): Pick<Reservation, 'stays' | 'hotelId' | 'negotiation'> {
  const stays = getStays(r)
  const next = stays.map((s) => (s.id === stayId ? { ...s, hotelId } : s))
  const current = r.negotiation?.[stayId] ?? { steps: [] }
  const prevRates = hotelById(stays.find((s) => s.id === stayId)?.hotelId)?.rates ?? {}
  const typed = RATE_TYPES.map((key) => current.rates?.[key] ?? current.rate).filter((v): v is number => v != null)
  const negotiated =
    typed.some((v) => v >= MIN_PLAUSIBLE_RATE) &&
    RATE_TYPES.some((key) => {
      const v = current.rates?.[key] ?? current.rate
      return v != null && v !== prevRates[key]
    })
  const hotelRates = hotelById(hotelId)?.rates
  const freshRates = hotelRates && Object.keys(hotelRates).length ? { ...hotelRates } : undefined
  let negotiation =
    negotiated || (typed.length === 0 && !freshRates)
      ? r.negotiation
      : { ...r.negotiation, [stayId]: { ...current, rates: freshRates, rate: undefined } }
  // An invoice belongs to the hotel that sent it.
  const before = negotiation?.[stayId]
  if (before?.checks?.invoiceReceived && stays.find((s) => s.id === stayId)?.hotelId !== hotelId) {
    const checks = { ...before.checks }
    delete checks.invoiceReceived
    negotiation = { ...negotiation, [stayId]: { ...before, steps: before.steps.filter((x) => x !== 'invoiceReceived'), checks } }
  }
  return { stays: next, hotelId: next[0].hotelId, negotiation }
}

/**
 * The hotel said yes to this group: the stay gets the hotel, the request and the answer are ticked (by the
 * person recording it) and the request email counts as sent, so the workspace carries on from there.
 */
export function acceptPatch(
  r: Reservation,
  stayId: string,
  hotel: Hotel,
  hotelById: (id?: string) => Hotel | undefined,
  by: StaffRef,
  at = new Date().toISOString(),
  quote?: HotelQuote | null,
): Partial<Reservation> {
  const base = assignHotelPatch(r, stayId, hotel.id, hotelById)
  const withHotel = { ...r, ...base } as Reservation
  const group = groupStaysByHotel(getStays(withHotel), (id) => (id === hotel.id ? hotel : hotelById(id))).find(
    (g) => g.hotel?.id === hotel.id && g.stays.some((s) => s.id === stayId),
  )
  const current: StayNegotiation = base.negotiation?.[stayId] ?? { steps: [] }
  const record = { at, byId: by.id, byName: by.name }
  const add: NegotiationStep[] = ['quoteRequested', 'quoteReceived']
  const steps = [...new Set([...current.steps, ...add])]
  const checks = { ...current.checks }
  for (const step of add) if (!checks[step]) checks[step] = record
  const negotiation = {
    ...base.negotiation,
    [stayId]: {
      ...current,
      steps,
      checks,
      emailSentAt: current.emailSentAt ?? at,
      emailSignature: group ? requestSignature(withHotel, group) : current.emailSignature,
      // The hotel's own price for this group replaces any default rates.
      ...(quote ? { rates: { ...quote.perRoom }, rate: undefined, quote } : {}),
    },
  }
  return { ...base, negotiation, ...(r.status === 'pending' ? { status: 'in_progress' as const } : {}) }
}

/** Inquiries still waiting for the hotel's answer. */
export const isWaiting = (i: Pick<Inquiry, 'status'>) => i.status === 'asked'

/**
 * The hotel's block confirmation, one file for several groups: each stay gets "block secured" with the
 * same proof, recorded as the person attaching it.
 */
export function blockProofPatch(r: Reservation, stayIds: string[], record: CheckRecord): Partial<Reservation> {
  const negotiation = { ...r.negotiation }
  for (const id of stayIds) {
    const current: StayNegotiation = negotiation[id] ?? { steps: [] }
    negotiation[id] = {
      ...current,
      steps: [...new Set<NegotiationStep>([...current.steps, 'optionHeld'])],
      checks: { ...current.checks, optionHeld: record },
    }
  }
  return { negotiation, ...(r.status === 'pending' ? { status: 'in_progress' as const } : {}) }
}

/** Stays placed with a hotel whose block is not yet proven by the hotel's email. */
export function unprovenStays(reservations: Reservation[]): OpenStay[] {
  return reservations
    .filter((r) => r.status === 'pending' || r.status === 'in_progress')
    .flatMap((r) =>
      getStays(r)
        .filter((s) => s.hotelId && !r.negotiation?.[s.id]?.checks?.optionHeld?.evidence)
        .map((stay) => ({ r, stay })),
    )
    .sort((a, b) => a.stay.checkIn.localeCompare(b.stay.checkIn))
}
