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
import type { AgencyBilling, CheckRecord, Hotel, NegotiationStep, Reservation, RoomType, StaffRef, Stay, StayNegotiation } from './types'

export type InquiryStatus = 'asked' | 'negotiating' | 'accepted' | 'declined' | 'to_release' | 'released' | 'closed'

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
})

export interface OpenStay {
  r: Reservation
  stay: Stay
}

/** The hotel's block is secured for this stay (step "optionHeld"). */
export const isSecured = (r: Pick<Reservation, 'negotiation'>, stay: Pick<Stay, 'id'>) =>
  Boolean(r.negotiation?.[stay.id]?.steps.includes('optionHeld'))

/** A hotel is set on the stay but its block is not secured yet: other hotels may still be asked. */
export const tentativeHotelId = (r: Pick<Reservation, 'negotiation'>, stay: Pick<Stay, 'id' | 'hotelId'>) =>
  stay.hotelId && !isSecured(r, stay) ? stay.hotelId : undefined

/**
 * Stays still to be placed in bookings being worked on, earliest first: no hotel yet, or a hotel whose block is not
 * secured (it may answer "only one night", so other hotels must still be askable).
 */
export function openStays(reservations: Reservation[]): OpenStay[] {
  return reservations
    .filter((r) => r.status === 'pending' || r.status === 'in_progress')
    .flatMap((r) => getStays(r).filter((s) => !s.hotelId || !isSecured(r, s)).map((stay) => ({ r, stay })))
    .sort((a, b) => a.stay.checkIn.localeCompare(b.stay.checkIn) || a.r.groupName.localeCompare(b.r.groupName))
}

/**
 * The other nights a hotel chosen for one night also takes: the nights right before and after it in the same city
 * that have no hotel yet, or still the hotel this night had (not secured). A night with another hotel stops the run.
 */
export function runNightsToFollow(r: Reservation, stayId: string, previousHotelId?: string): string[] {
  const stays = [...getStays(r)].sort((a, b) => a.checkIn.localeCompare(b.checkIn))
  const at = stays.findIndex((s) => s.id === stayId)
  if (at < 0) return []
  const follows = (s: Stay) => !s.hotelId || (Boolean(previousHotelId) && s.hotelId === previousHotelId && !isSecured(r, s))
  const out: string[] = []
  for (let i = at + 1; i < stays.length; i++) {
    const s = stays[i]
    if (s.city !== stays[i - 1].city || s.checkIn !== stays[i - 1].checkOut || !follows(s)) break
    out.push(s.id)
  }
  for (let i = at - 1; i >= 0; i--) {
    const s = stays[i]
    if (s.city !== stays[i + 1].city || s.checkOut !== stays[i + 1].checkIn || !follows(s)) break
    out.unshift(s.id)
  }
  return out
}

/** Consecutive nights of one group in one city, asked and answered together ("01.29–01.31 · 2 nights"). */
export interface NightRun<T extends { r: Reservation; stay: Stay }> {
  r: Reservation
  /** The first night's stay, its check-out moved to the last night's: the whole run's dates. */
  stay: Stay
  stays: Stay[]
  items: T[]
}

/**
 * Merges the nights of one group that follow each other in the same city (check-out of one = check-in of the
 * next). Runs come in the order of their first night.
 */
export function nightRuns<T extends { r: Reservation; stay: Stay }>(items: T[]): NightRun<T>[] {
  const sorted = [...items].sort((a, b) => a.r.id.localeCompare(b.r.id) || a.stay.checkIn.localeCompare(b.stay.checkIn))
  const runs: NightRun<T>[] = []
  for (const item of sorted) {
    const last = runs.at(-1)
    if (last && last.r.id === item.r.id && last.stay.city === item.stay.city && last.stay.checkOut === item.stay.checkIn) {
      last.items.push(item)
      last.stays.push(item.stay)
      last.stay = { ...last.stay, checkOut: item.stay.checkOut }
    } else runs.push({ r: item.r, stay: { ...item.stay }, stays: [item.stay], items: [item] })
  }
  const order = new Map(items.map((i, n) => [i, n]))
  return runs.sort((a, b) => order.get(a.items[0])! - order.get(b.items[0])!)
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

/**
 * The month a group departs: its first night anywhere. A group leaving on 31 January belongs to January even for
 * the nights it spends in February, so all of its stays are asked (and listed) together.
 */
export const departureMonth = (r: Pick<Reservation, 'checkIn' | 'stays'>, stay?: Pick<Stay, 'checkIn'>) =>
  ([...(r.stays?.length ? r.stays.map((s) => s.checkIn) : [r.checkIn]), stay?.checkIn].filter(Boolean).sort()[0] ?? '').slice(0, 7)

/** Items in date order, split by the month the group departs (a stay in February of a January group is January). */
export function byMonth<T extends { r: Pick<Reservation, 'checkIn' | 'stays'>; stay: Pick<Stay, 'checkIn'> }>(items: T[]) {
  const keyed = items.map((item) => ({ item, month: departureMonth(item.r, item.stay) }))
  keyed.sort((a, b) => a.month.localeCompare(b.month) || a.item.stay.checkIn.localeCompare(b.item.stay.checkIn))
  const months: { month: string; items: T[] }[] = []
  for (const { item, month } of keyed) {
    const last = months.at(-1)
    if (last?.month === month) last.items.push(item)
    else months.push({ month, items: [item] })
  }
  return months
}

/**
 * One email asking a hotel about several groups: by month of departure (a heading per month), one numbered
 * line per group in date order, numbers running on across months so the hotel can answer "1, 3 y 5 sí".
 */
export function buildInquiryEmail(hotel: Hotel, nights: InquiryItem[], billing?: AgencyBilling) {
  // Consecutive nights of a group in the city are one line, so the hotel answers for the whole stay.
  const items = nightRuns(nights)
  const months = byMonth(items)
  const first = months[0].items[0]
  const stars = [...new Set(items.map((i) => i.stay.stars))]
  // A group staying twice in the city (e.g. Lisbon, Porto, Lisbon) is one group with two lines.
  const groups = new Set(items.map((i) => i.r.id)).size
  const subject = [
    cityName(first.stay.city, 'es'),
    months.map((m) => monthAbbr(`${m.month}-01`).toUpperCase()).join('-'),
    hotel.nameEs,
    groups === 1 ? first.r.groupName : `${groups} GRUPOS`,
  ].join(' / ')
  let n = 0
  const lines = months.flatMap(({ month, items: monthItems }, m) => [
    ...(m > 0 ? [''] : []),
    (() => {
      const g = new Set(monthItems.map((i) => i.r.id)).size
      return `=== ${monthHeading(`${month}-01`)} (${g} grupo${g === 1 ? '' : 's'}) ===`
    })(),
    '',
    ...monthItems.flatMap(({ r, stay, stays: runStays }) => {
      n += 1
      const notes = [...new Set([...runStays.map(stayPeticiones), r.requests?.trim()].filter(Boolean))].join('; ')
      const nightsText = runStays.length > 1 ? `     (${runStays.length} NOCHES)` : ''
      return [
        `${n}. ${r.groupName}     IN: ${dayMonth(stay.checkIn)}     OUT: ${dayMonth(stay.checkOut)}${nightsText}     REG: ${r.breakfast ? 'AD' : 'SA'}     PAX: ${paxLine(r.rooms)}${stars.length > 1 ? `     ${stay.stars}*` : ''}`,
        ...(notes ? [`    Observaciones: ${notes}`] : []),
      ]
    }),
  ])
  const body = [
    'Estimados:',
    '',
    groups === 1
      ? `De parte de ${HOTEL_CLIENT}, les solicitamos cotización para el siguiente grupo${items.length > 1 ? ` (${items.length} estancias)` : ''}:`
      : `De parte de ${HOTEL_CLIENT}, les solicitamos cotización para los siguientes ${groups} grupos${months.length > 1 ? `, ordenados por mes de salida` : ''}:`,
    '',
    `HTL en ${cityName(first.stay.city, 'es')}${stars.length === 1 ? ` ${stars[0]}*` : ''}`,
    '',
    ...lines,
    '',
    items.length > 1
      ? 'Les rogamos que nos indiquen, para cada grupo (por su número), si pueden confirmarlo y en qué condiciones.'
      : 'Les rogamos que nos indiquen si pueden confirmarlo y en qué condiciones.',
    ...(items.some((i) => i.stays.length > 1)
      ? ['Si para alguna estancia de varias noches solo tienen disponibilidad algunas de ellas, indíquennos cuáles, por favor.']
      : []),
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
export function buildReleaseEmail(hotel: Hotel, nights: { r: Reservation; stay: Stay }[]) {
  const items = nightRuns(nights)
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
/** Steps that belong to the hotel chosen: done again when the stay moves to another hotel. */
const HOTEL_STEPS: NegotiationStep[] = ['counterOffer', 'termsAgreed', 'optionHeld', 'invoiceReceived']

export function assignHotelPatch(
  r: Reservation,
  stayId: string,
  hotelId: string | undefined,
  hotelById: (id?: string) => Hotel | undefined,
): Pick<Reservation, 'stays' | 'hotelId' | 'negotiation'> {
  const stays = getStays(r)
  const next = stays.map((s) => (s.id === stayId ? { ...s, hotelId } : s))
  const before0 = r.negotiation?.[stayId] ?? { steps: [] }
  const changed = stays.find((s) => s.id === stayId)?.hotelId !== hotelId
  // A quote (rates of these dates, deposit, email) belongs to the hotel that gave it.
  const current: StayNegotiation =
    changed && before0.quote ? { ...before0, quote: undefined, deposit: undefined, rates: undefined, rate: undefined } : before0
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
    current !== before0
      ? { ...r.negotiation, [stayId]: { ...current, rates: freshRates } }
      : negotiated || (typed.length === 0 && !freshRates)
        ? r.negotiation
        : { ...r.negotiation, [stayId]: { ...current, rates: freshRates, rate: undefined } }
  // An invoice belongs to the hotel that sent it.
  const before = negotiation?.[stayId]
  if (before?.checks?.invoiceReceived && stays.find((s) => s.id === stayId)?.hotelId !== hotelId) {
    const checks = { ...before.checks }
    delete checks.invoiceReceived
    // The earlier hotel's invoices go with it.
    negotiation = { ...negotiation, [stayId]: { ...before, steps: before.steps.filter((x) => x !== 'invoiceReceived'), checks, invoiceHistory: undefined } }
  }
  // Everything after the quote is that hotel's: its counter-offer, its block and the proof of it (step 4 is done
  // again with the new hotel's email), what the agency was shown, the confirmation date and chosen prices.
  if (changed && negotiation?.[stayId]) {
    const { ratesSource: _source, clientProof: _proof, confirmBy: _by, ...rest } = negotiation[stayId]
    const checks = { ...rest.checks }
    for (const step of HOTEL_STEPS) delete checks[step]
    negotiation = { ...negotiation, [stayId]: { ...rest, steps: rest.steps.filter((x) => !HOTEL_STEPS.includes(x)), checks } }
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
    },
  }
  return { ...base, negotiation, ...(r.status === 'pending' ? { status: 'in_progress' as const } : {}) }
}

/** Inquiries still open with the hotel: waiting for its answer, or negotiating the terms. */
export const isWaiting = (i: Pick<Inquiry, 'status'>) => i.status === 'asked' || i.status === 'negotiating'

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
