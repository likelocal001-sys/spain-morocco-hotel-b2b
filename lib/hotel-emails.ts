// Emails to hotels (Spanish), short: on behalf of TON TOUR, the booking by its group name only, the two fixed
// lines on invoicing / no commission with the registered invoicing details, and a closing before the team
// member's Outlook signature.
import { cityName, REQUEST_TAG_LABELS } from './i18n'
import { formatDate, nightsBetween, totalRooms } from './format'
import { formatBusinessNo, isSpanishTaxId } from './agency-billing'
import type { AgencyBilling, Hotel, Reservation, RoomCounts, Stay } from './types'

/** The agency a booking belongs to, as hotels should know it. */
export interface AgencyRef {
  /** Name registered in the app (used until the agency's details are checked). */
  name: string
  /** Details checked by operations; their legal name is what hotels invoice. */
  billing?: AgencyBilling
}

/** The name hotels invoice: the checked legal name, otherwise the registered name. */
export const agencyLabel = (a: AgencyRef) => a.billing?.legalName || a.name

/** The agency's invoicing details, so the hotel can invoice it directly (only once operations checked them). */
export function billingLines(a: AgencyRef, indent = '') {
  const b = a.billing
  if (!b) return []
  return [
    `${indent}Datos de facturación de la agencia:`,
    `${indent}• Razón social: ${b.legalName}`,
    `${indent}• ${isSpanishTaxId(b.taxId) ? 'CIF' : 'N.º de registro de empresa (Corea del Sur)'}: ${formatBusinessNo(b.taxId)}`,
    `${indent}• Dirección fiscal: ${b.address.replace(/\s*\n\s*/g, ', ')}`,
    `${indent}• Teléfono: ${b.phone}`,
    `${indent}• Email de facturación: ${b.billingEmail}`,
  ]
}

export const hasKorean = (text: string) => /[\u3131-\uD79D]/.test(text)

export function stayPeticiones(stay: Stay) {
  const parts = (stay.requestTags ?? []).map((tag) => REQUEST_TAG_LABELS[tag]?.es).filter(Boolean)
  const note = stay.requestNote?.trim()
  if (note) parts.push(hasKorean(note) ? `${note} (texto original del cliente)` : note)
  return parts.join('; ')
}

export function stayDates(stay: Stay) {
  const nights = nightsBetween(stay.checkIn, stay.checkOut)
  return `entrada ${formatDate(stay.checkIn, 'es')} – salida ${formatDate(stay.checkOut, 'es')} (${nights} noche${nights === 1 ? '' : 's'})`
}

export interface HotelGroup {
  key: string
  hotel?: Hotel
  stays: Stay[]
}

export function groupStaysByHotel(stays: Stay[], hotelById: (id?: string) => Hotel | undefined): HotelGroup[] {
  const groups: HotelGroup[] = []
  for (const stay of stays) {
    const hotel = hotelById(stay.hotelId)
    const existing = hotel && groups.find((g) => g.hotel?.id === hotel.id)
    if (existing) existing.stays.push(stay)
    else groups.push({ key: hotel?.id ?? stay.id, hotel, stays: [stay] })
  }
  return groups
}

/**
 * Like Local works as TON TOUR's outsourced booking team. Hotels deal with TON TOUR as before: it is invoiced
 * and pays the hotel directly, and Like Local takes no commission from the hotel.
 */
export const HOTEL_CLIENT = 'TON TOUR'

/** Two fixed lines at the end of every email that asks a hotel for rooms or changes a booking. */
export const PAYMENT_LINES = [
  `Facturación y pago: directamente ${HOTEL_CLIENT}, como siempre.`,
  'Tarifas netas, sin comisión para Like Local.',
]

/**
 * Closing of every hotel email. Each team member's Outlook signature (name, phone, Like Local for TON TOUR,
 * company line) follows it, so the body only says goodbye and leaves a few empty lines before it.
 */
export function signatureLines() {
  return ['Un cordial saludo,', '', '', '']
}

/** The two fixed lines, then the invoicing details registered for the agency (as checked by operations). */
export function paymentBlock(billing?: AgencyBilling) {
  return [...PAYMENT_LINES, ...(billing ? ['', ...billingLines({ name: billing.legalName, billing })] : [])]
}

export function roomPartsOf(rooms: RoomCounts) {
  return [
    rooms.single && `${rooms.single} individual${rooms.single > 1 ? 'es' : ''}`,
    rooms.twin && `${rooms.twin} doble${rooms.twin > 1 ? 's' : ''} (twin)`,
    rooms.triple && `${rooms.triple} triple${rooms.triple > 1 ? 's' : ''}`,
  ].filter(Boolean)
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/** Month of an ISO date as three English letters ("Jan"). */
export const monthAbbr = (iso: string) => MONTHS[Number(iso.slice(5, 7)) - 1] ?? ''

/** "27/Jan": how the request email writes check-in and check-out. */
export const dayMonth = (iso: string) => `${iso.slice(8, 10)}/${monthAbbr(iso)}`

/** "10 TWN + 3 SGL": the rooms as hotels read them, twins first. */
export function paxLine(rooms: RoomCounts) {
  return [rooms.twin && `${rooms.twin} TWN`, rooms.single && `${rooms.single} SGL`, rooms.triple && `${rooms.triple} TPL`]
    .filter(Boolean)
    .join(' + ')
}

/**
 * Subject of an email to a hotel: city / month (JAN) / hotel / group. The group is left out when the email is
 * about several groups.
 */
export function hotelEmailSubject(city: string, checkIn: string, hotelName: string | undefined, groupNames: string[]) {
  return [cityName(city, 'es'), monthAbbr(checkIn).toUpperCase(), hotelName, groupNames.length === 1 ? groupNames[0] : undefined]
    .filter(Boolean)
    .join(' / ')
}

/** Spanish email asking a hotel for availability and a quote for the group (the operations team's own wording). */
export function buildSpanishEmail(r: Reservation, group: HotelGroup, billing?: AgencyBilling) {
  const { hotel, stays } = group
  const first = stays[0]
  const notes = [
    ...stays.map(stayPeticiones).filter(Boolean),
    ...(r.requests?.trim() ? [`${r.requests.trim()}${hasKorean(r.requests) ? ' (texto original del cliente)' : ''}`] : []),
  ]

  const subject = hotelEmailSubject(first.city, first.checkIn, hotel?.nameEs, [r.groupName])
  const body = [
    'Estimados:',
    '',
    `De parte de ${HOTEL_CLIENT}, les solicitamos cotización para el siguiente grupo:`,
    '',
    `HTL en ${cityName(first.city, 'es')} ${first.stars}*`,
    '',
    ...stays.map(
      (s) =>
        `${r.groupName}     IN: ${dayMonth(s.checkIn)}     OUT: ${dayMonth(s.checkOut)}     REG: ${r.breakfast ? 'AD' : 'SA'}     PAX: ${paxLine(r.rooms)}`,
    ),
    ...(notes.length ? ['', `Observaciones: ${notes.join('; ')}`] : []),
    '',
    'Quedamos atentos a su respuesta.',
    '',
    ...paymentBlock(billing),
    '',
    ...signatureLines(),
  ].join('\n')

  return { subject, body }
}

/** What the block-request email says about the booking (not its wording): when this changes, the hotel must hear again. */
export function requestEmailFacts(r: Reservation, group: HotelGroup) {
  return JSON.stringify({
    group: r.groupName,
    hotel: group.hotel?.id ?? null,
    stars: group.hotel ? null : group.stays[0]?.stars,
    stays: group.stays.map((s) => [s.city, s.checkIn, s.checkOut, stayPeticiones(s)]),
    rooms: [r.rooms.single, r.rooms.twin, r.rooms.triple],
    breakfast: r.breakfast,
    requests: r.requests?.trim() ?? '',
    roomingList: Boolean(r.roomingList),
  })
}

export const SIGNATURE_V2 = 'v2:'
export const requestSignature = (r: Reservation, group: HotelGroup) => SIGNATURE_V2 + signatureOf(requestEmailFacts(r, group))

/**
 * The block-request email exactly as it was written before 2026-12 (with our reference code). Kept only to
 * recognise requests sent with it, so they are not reported as changed. Do not use it to write emails.
 */
export function legacyRequestEmail(r: Reservation, group: HotelGroup) {
  const { hotel, stays } = group
  const roomParts = [
    r.rooms.single && `${r.rooms.single} individual${r.rooms.single > 1 ? 'es' : ''}`,
    r.rooms.twin && `${r.rooms.twin} doble${r.rooms.twin > 1 ? 's' : ''} (twin)`,
    r.rooms.triple && `${r.rooms.triple} triple${r.rooms.triple > 1 ? 's' : ''}`,
  ].filter(Boolean)
  const first = stays[0]

  const stayLines =
    stays.length === 1
      ? [
          `• Ciudad: ${cityName(first.city, 'es')}`,
          `• Fechas: ${stayDates(first)}`,
          ...(stayPeticiones(first) ? [`• Peticiones especiales: ${stayPeticiones(first)}`] : []),
        ]
      : [
          `• Ciudad: ${cityName(first.city, 'es')}`,
          '• Estancias:',
          ...stays.flatMap((s, i) => [
            `   ${i + 1}) ${stayDates(s)}`,
            ...(stayPeticiones(s) ? [`      Peticiones especiales: ${stayPeticiones(s)}`] : []),
          ]),
        ]

  const subject = `Solicitud de reserva de grupo – ${r.id} (${formatDate(first.checkIn, 'es')})`
  const body = [
    `Estimado equipo comercial${hotel ? ` de ${hotel.nameEs}` : ''}:`,
    '',
    'Nos ponemos en contacto con ustedes en nombre de nuestro cliente, una agencia de viajes coreana, para solicitar disponibilidad y tarifa de grupo con los siguientes datos:',
    '',
    `• Referencia: ${r.id}`,
    `• Grupo: ${r.groupName}`,
    ...stayLines,
    `• Habitaciones: ${roomParts.join(', ')} — total ${totalRooms(r.rooms)}`,
    `• Régimen: ${r.breakfast ? 'alojamiento y desayuno' : 'solo alojamiento'}`,
    ...(!hotel ? [`• Categoría deseada: ${first.stars} estrellas`] : []),
    ...(r.requests?.trim()
      ? [`• Observaciones generales${hasKorean(r.requests) ? ' (texto original del cliente)' : ''}: ${r.requests.trim()}`]
      : []),
    ...(r.roomingList ? ['• Adjuntamos la rooming list del grupo.'] : []),
    '',
    'Les agradeceríamos que nos indicaran la tarifa neta por habitación y noche, las condiciones de cancelación y la fecha límite de pago (payment limit).',
    '',
    'Quedamos a la espera de su respuesta.',
    '',
    'Atentamente,',
    'SPAIN HOTEL DESK',
    'Operaciones DMC Marruecos – España',
  ].join('\n')

  return { subject, body }
}

/** Spanish email releasing the group's rooms at one hotel. */
export function buildCancellationEmail(r: Reservation, group: HotelGroup, billing?: AgencyBilling) {
  const { stays } = group
  const first = stays[0]
  const subject = `${hotelEmailSubject(first.city, first.checkIn, group.hotel?.nameEs, [r.groupName])} / CANCELACION`
  const body = [
    'Estimados:',
    '',
    `De parte de ${HOTEL_CLIENT}, les informamos de que se cancela el siguiente grupo. Les rogamos que liberen las habitaciones:`,
    '',
    `Grupo: ${r.groupName}`,
    ...stays.map((s) => `Fechas: ${stayDates(s)}`),
    `Habitaciones: ${totalRooms(r.rooms)}`,
    '',
    'Les agradeceríamos que nos confirmaran la cancelación y nos indicaran si se aplica algún gasto.',
    '',
    ...paymentBlock(billing),
    '',
    ...signatureLines(),
  ].join('\n')
  return { subject, body }
}

/** Spanish email asking the hotel to keep the block for another group instead of cancelling it. */
export function buildTransferEmail(
  source: Reservation,
  group: HotelGroup,
  target: Reservation,
  stay: Stay,
  unusedNights: string[],
  billing?: AgencyBilling,
) {
  const { stays } = group
  const roomParts = roomPartsOf(target.rooms)
  const subject = `Cambio de grupo en reserva – ${source.groupName} → ${target.groupName}`
  const body = [
    'Estimados:',
    '',
    `De parte de ${HOTEL_CLIENT}: el grupo «${source.groupName}» se cancela. En lugar de liberar las habitaciones, les rogamos que mantengan el bloqueo para el siguiente grupo:`,
    '',
    `Grupo anterior: ${source.groupName}`,
    ...stays.map((s) => `   ${stayDates(s)}`),
    `   Habitaciones: ${totalRooms(source.rooms)}`,
    '',
    `Nuevo grupo: ${target.groupName}`,
    `   ${stayDates(stay)}`,
    `   Habitaciones: ${roomParts.join(', ')} — total ${totalRooms(target.rooms)}`,
    `   Régimen: ${target.breakfast ? 'alojamiento y desayuno' : 'solo alojamiento'}`,
    ...(stayPeticiones(stay) ? [`   Observaciones: ${stayPeticiones(stay)}`] : []),
    ...(unusedNights.length
      ? ['', `Noches que ya no necesitamos y pueden liberar: ${unusedNights.map((d) => formatDate(d, 'es')).join(', ')}`]
      : []),
    ...(totalRooms(target.rooms) < totalRooms(source.rooms)
      ? [`Pueden liberar ${totalRooms(source.rooms) - totalRooms(target.rooms)} habitaciones del bloqueo.`]
      : totalRooms(target.rooms) > totalRooms(source.rooms)
        ? [`Necesitaríamos ${totalRooms(target.rooms) - totalRooms(source.rooms)} habitaciones adicionales; les agradeceríamos que confirmaran disponibilidad.`]
        : []),
    '',
    'Les agradeceríamos que nos confirmaran el cambio.',
    '',
    ...paymentBlock(billing),
    '',
    ...signatureLines(),
  ].join('\n')
  return { subject, body }
}

/** Spanish email asking a hotel to change the number of rooms held for a group. */
export function buildRoomChangeEmail(r: Reservation, group: HotelGroup, from: RoomCounts, to: RoomCounts, billing?: AgencyBilling) {
  const { stays } = group
  const label: Record<keyof RoomCounts, string> = { single: 'Individuales', twin: 'Dobles (twin)', triple: 'Triples' }
  const line = (k: keyof RoomCounts) => {
    const a = from[k] ?? 0
    const b = to[k] ?? 0
    if (a === b) return `${label[k]}: ${b} (sin cambios)`
    const diff = b - a
    return `${label[k]}: ${a} → ${b} (${diff > 0 ? `añadir ${diff}` : `liberar ${-diff}`})`
  }
  const total = (x: RoomCounts) => (x.single ?? 0) + (x.twin ?? 0) + (x.triple ?? 0)
  const subject = `${hotelEmailSubject(stays[0].city, stays[0].checkIn, group.hotel?.nameEs, [r.groupName])} / CAMBIO HABITACIONES`
  const body = [
    'Estimados:',
    '',
    `De parte de ${HOTEL_CLIENT}, les pedimos modificar las habitaciones del siguiente grupo:`,
    '',
    `Grupo: ${r.groupName}`,
    ...stays.map((s) => `Fechas: ${stayDates(s)}`),
    '',
    ...(['twin', 'single', 'triple'] as const).filter((k) => (from[k] ?? 0) || (to[k] ?? 0)).map(line),
    `Total: ${total(from)} → ${total(to)} habitaciones`,
    ...(to.triple && !from.triple ? ['', 'Para la habitación triple, les rogamos que confirmen si es triple real o doble con cama supletoria.'] : []),
    '',
    'Les agradeceríamos que nos confirmaran el cambio, indicando la fecha de release y las condiciones de cancelación, y si este cambio supone algún gasto o penalización.',
    '',
    ...paymentBlock(billing),
    '',
    ...signatureLines(),
  ].join('\n')
  return { subject, body }
}

export function signatureOf(text: string) {
  let hash = 5381
  for (let i = 0; i < text.length; i++) hash = ((hash << 5) + hash + text.charCodeAt(i)) | 0
  return (hash >>> 0).toString(36)
}


/** The agency wants invoices without the city tax: set apart so the hotel cannot miss it. */
export const CITY_TAX_LINES = [
  '*** IMPORTANTE – FACTURA SIN TASA TURÍSTICA ***',
  'Por favor, emitan la factura SIN incluir la tasa turística (city tax). La tasa turística no debe figurar en la factura; se gestiona aparte.',
]

/** Asks the hotel for the invoice of a confirmed stay, without the city tax, to the agency's invoicing details. */
export function buildInvoiceRequestEmail(r: Reservation, group: HotelGroup, billing?: AgencyBilling) {
  const { stays } = group
  const subject = `${hotelEmailSubject(stays[0].city, stays[0].checkIn, group.hotel?.nameEs, [r.groupName])} / FACTURA`
  const body = [
    'Estimados:',
    '',
    `De parte de ${HOTEL_CLIENT}, les rogamos que nos envíen la factura del siguiente grupo:`,
    '',
    `Grupo: ${r.groupName}`,
    ...stays.map((s) => `Fechas: ${stayDates(s)}`),
    `Habitaciones: ${paxLine(r.rooms)}`,
    '',
    ...CITY_TAX_LINES,
    '',
    ...paymentBlock(billing),
    '',
    'Muchas gracias.',
    '',
    ...signatureLines(),
  ].join('\n')
  return { subject, body }
}

/**
 * Email cancelling the group's rooms at a hotel the team is moving away from (the hotel was already confirmed or
 * blocked). The reason is written by the staff member, in the hotel's language: French for Moroccan hotels,
 * Spanish otherwise.
 */
export function buildHotelCancelEmail(r: Reservation, group: HotelGroup, reason: string, lang: 'es' | 'fr') {
  const { stays } = group
  const first = stays[0]
  const why = reason.trim()
  const rooms = totalRooms(r.rooms)
  if (lang === 'fr') {
    const dates = (s: Stay) => {
      const n = nightsBetween(s.checkIn, s.checkOut)
      const d = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`
      return `arrivée ${d(s.checkIn)} – départ ${d(s.checkOut)} (${n} nuit${n === 1 ? '' : 's'})`
    }
    const subject = `${[cityName(first.city, 'es'), monthAbbr(first.checkIn).toUpperCase(), group.hotel?.nameEs, r.groupName].filter(Boolean).join(' / ')} / ANNULATION`
    const body = [
      'Bonjour,',
      '',
      `De la part de ${HOTEL_CLIENT}, nous vous informons que nous annulons la réservation du groupe suivant. Merci de libérer les chambres :`,
      '',
      `Groupe : ${r.groupName}`,
      ...stays.map((s) => `Dates : ${dates(s)}`),
      `Chambres : ${rooms}`,
      '',
      `Motif : ${why}`,
      '',
      "Nous vous remercions de bien vouloir nous confirmer l'annulation et de nous indiquer si des frais s'appliquent.",
      '',
      'Cordialement,',
      '',
      '',
      '',
    ].join('\n')
    return { subject, body }
  }
  const subject = `${hotelEmailSubject(first.city, first.checkIn, group.hotel?.nameEs, [r.groupName])} / CANCELACION`
  const body = [
    'Estimados:',
    '',
    `De parte de ${HOTEL_CLIENT}, les informamos de que cancelamos la reserva del siguiente grupo. Les rogamos que liberen las habitaciones:`,
    '',
    `Grupo: ${r.groupName}`,
    ...stays.map((s) => `Fechas: ${stayDates(s)}`),
    `Habitaciones: ${rooms}`,
    '',
    `Motivo: ${why}`,
    '',
    'Les agradeceríamos que nos confirmaran la cancelación y nos indicaran si se aplica algún gasto.',
    '',
    ...signatureLines(),
  ].join('\n')
  return { subject, body }
}
