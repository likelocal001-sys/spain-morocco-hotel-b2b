// Emails to hotels (Spanish). We book on behalf of the agency: every email says so, asks for the agency's own
// rates, says the agency pays the hotel directly, and refers to the booking only by the agency's group name.
import { cityName, REQUEST_TAG_LABELS } from './i18n'
import { formatDate, nightsBetween, totalRooms } from './format'
import { formatBusinessNo } from './agency-billing'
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
    `${indent}• N.º de registro de empresa (Corea del Sur): ${formatBusinessNo(b.taxId)}`,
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

/** Who we book for: the hotel must know it is the agency's booking, at the agency's own rates, paid by the agency. */
export function onBehalfLines(agency: string) {
  return [
    `Gestionamos esta reserva en nombre y por cuenta de nuestro cliente, la agencia de viajes ${agency}. Actuamos únicamente como gestores de la reserva: les rogamos que apliquen a este grupo las mismas tarifas y condiciones que aplicarían directamente a ${agency}, sin ningún recargo por nuestra intervención.`,
    '',
    `El pago lo realizará directamente ${agency} al hotel; nosotros no intervenimos en el cobro. Por ello, les rogamos que emitan la factura y las instrucciones de pago a nombre de ${agency}.`,
  ]
}

/** How the hotel should refer to the booking: the group name the agency gave it (never our internal code). */
export function referenceLine(groupName: string) {
  return `Para cualquier comunicación sobre esta reserva, les rogamos que indiquen como referencia el nombre del grupo: «${groupName}».`
}

/**
 * Closing of every hotel email. The team's Outlook signature (logo, team, mailbox) follows it, so the body
 * only says goodbye and leaves a few empty lines before the signature.
 */
const SIGNATURE = ['Atentamente,', '', '', '']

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
export function buildSpanishEmail(r: Reservation, group: HotelGroup, ref: AgencyRef) {
  const { hotel, stays } = group
  const agency = agencyLabel(ref)
  const first = stays[0]
  const notes = [
    ...stays.map(stayPeticiones).filter(Boolean),
    ...(r.requests?.trim() ? [`${r.requests.trim()}${hasKorean(r.requests) ? ' (texto original del cliente)' : ''}`] : []),
  ]

  const subject = hotelEmailSubject(first.city, first.checkIn, hotel?.nameEs, [r.groupName])
  const body = [
    'Buenos dias,',
    '',
    `Solicitamos disponibilidad y cotizacion del siguiente grupo de la agencia ${agency}:`,
    '',
    `HTL en ${cityName(first.city, 'es')} ${first.stars}*`,
    '',
    ...stays.map(
      (s) =>
        `${r.groupName}     IN: ${dayMonth(s.checkIn)}     OUT: ${dayMonth(s.checkOut)}     REG: ${r.breakfast ? 'AD' : 'SA'}     PAX: ${paxLine(r.rooms)}`,
    ),
    ...(notes.length ? ['', `Observaciones: ${notes.join('; ')}`] : []),
    '',
    referenceLine(r.groupName),
    '',
    'Quedamos a la espera de su respuesta.',
    '',
    ...SIGNATURE,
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
export function buildCancellationEmail(r: Reservation, group: HotelGroup, ref: AgencyRef) {
  const { hotel, stays } = group
  const agency = agencyLabel(ref)
  const first = stays[0]
  const subject = `Cancelación de reserva de grupo – ${r.groupName} (${formatDate(first.checkIn, 'es')}) – Agencia ${agency}`
  const body = [
    `Estimado equipo comercial${hotel ? ` de ${hotel.nameEs}` : ''}:`,
    '',
    `Les escribimos en nombre de nuestro cliente, la agencia de viajes ${agency}, que ha cancelado la siguiente reserva de grupo. Les rogamos que liberen las habitaciones bloqueadas u opcionadas para esta reserva:`,
    '',
    `• Grupo: ${r.groupName}`,
    `• Agencia de viajes (cliente): ${agency}`,
    `• Ciudad: ${cityName(first.city, 'es')}`,
    ...stays.map((s, i) => `• ${stays.length > 1 ? `Estancia ${i + 1}: ` : 'Fechas: '}${stayDates(s)}`),
    `• Habitaciones: ${totalRooms(r.rooms)}`,
    '',
    `Les agradeceríamos que nos confirmaran la cancelación por escrito y nos indicaran si se aplica algún gasto; en ese caso, la factura debe emitirse a nombre de ${agency}, que realiza los pagos directamente al hotel.`,
    ...(ref.billing ? ['', ...billingLines(ref)] : []),
    '',
    referenceLine(r.groupName),
    '',
    'Disculpen las molestias y muchas gracias por su colaboración.',
    '',
    ...SIGNATURE,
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
  refs: { source: AgencyRef; target: AgencyRef },
) {
  const { hotel, stays } = group
  const agencies = { source: agencyLabel(refs.source), target: agencyLabel(refs.target) }
  const roomParts = roomPartsOf(target.rooms)
  const subject = `Cambio de grupo en reserva – ${source.groupName} → ${target.groupName}`
  const body = [
    `Estimado equipo comercial${hotel ? ` de ${hotel.nameEs}` : ''}:`,
    '',
    `El grupo «${source.groupName}» de la agencia de viajes ${agencies.source} ha sido cancelado. En lugar de liberar las habitaciones, les rogamos que mantengan el bloqueo y lo asignen al siguiente grupo:`,
    '',
    '• Reserva anterior:',
    `   Grupo: ${source.groupName}`,
    `   Agencia de viajes (cliente): ${agencies.source}`,
    ...stays.map((s) => `   ${stayDates(s)}`),
    `   Habitaciones: ${totalRooms(source.rooms)}`,
    '',
    '• Nueva reserva:',
    `   Grupo: ${target.groupName}`,
    `   Agencia de viajes (cliente): ${agencies.target}`,
    `   ${stayDates(stay)}`,
    `   Habitaciones: ${roomParts.join(', ')} — total ${totalRooms(target.rooms)}`,
    `   Régimen: ${target.breakfast ? 'alojamiento y desayuno' : 'solo alojamiento'}`,
    ...(stayPeticiones(stay) ? [`   Peticiones especiales: ${stayPeticiones(stay)}`] : []),
    ...(unusedNights.length
      ? ['', `• Noches del bloqueo anterior que ya no necesitamos y pueden liberar: ${unusedNights.map((d) => formatDate(d, 'es')).join(', ')}`]
      : []),
    ...(totalRooms(target.rooms) < totalRooms(source.rooms)
      ? [`• Pueden liberar ${totalRooms(source.rooms) - totalRooms(target.rooms)} habitaciones del bloqueo.`]
      : totalRooms(target.rooms) > totalRooms(source.rooms)
        ? [`• Necesitaríamos ${totalRooms(target.rooms) - totalRooms(source.rooms)} habitaciones adicionales; les agradeceríamos que confirmaran disponibilidad.`]
        : []),
    '',
    ...onBehalfLines(agencies.target),
    ...(refs.target.billing ? ['', ...billingLines(refs.target)] : []),
    '',
    `Les agradeceríamos que nos confirmaran el cambio y la tarifa aplicable a ${agencies.target}.`,
    '',
    referenceLine(target.groupName),
    '',
    ...SIGNATURE,
  ].join('\n')
  return { subject, body }
}

/** Spanish email asking a hotel to change the number of rooms held for a group. */
export function buildRoomChangeEmail(r: Reservation, group: HotelGroup, from: RoomCounts, to: RoomCounts, ref: AgencyRef) {
  const { hotel, stays } = group
  const agency = agencyLabel(ref)
  const label: Record<keyof RoomCounts, [string, string]> = {
    single: ['individual', 'individuales'],
    twin: ['doble (twin)', 'dobles (twin)'],
    triple: ['triple', 'triples'],
  }
  const line = (k: keyof RoomCounts) => {
    const a = from[k] ?? 0
    const b = to[k] ?? 0
    if (a === b) return `• ${label[k][1].charAt(0).toUpperCase() + label[k][1].slice(1)}: ${b} (sin cambios)`
    const diff = b - a
    return `• ${label[k][1].charAt(0).toUpperCase() + label[k][1].slice(1)}: ${a} → ${b} (${diff > 0 ? `añadir ${diff}` : `liberar ${-diff}`})`
  }
  const total = (x: RoomCounts) => (x.single ?? 0) + (x.twin ?? 0) + (x.triple ?? 0)
  const subject = `Modificación de habitaciones – ${r.groupName} (${formatDate(stays[0].checkIn, 'es')}) – Agencia ${agency}`
  const body = [
    `Estimado equipo comercial${hotel ? ` de ${hotel.nameEs}` : ''}:`,
    '',
    `Les escribimos en nombre de nuestro cliente, la agencia de viajes ${agency}, para modificar el número de habitaciones de la siguiente reserva de grupo:`,
    '',
    `• Grupo: ${r.groupName}`,
    `• Agencia de viajes (cliente): ${agency}`,
    ...stays.map((s, i) => `• ${stays.length > 1 ? `Estancia ${i + 1}: ` : 'Fechas: '}${stayDates(s)}`),
    '',
    'Nueva distribución:',
    ...(['twin', 'single', 'triple'] as const).filter((k) => (from[k] ?? 0) || (to[k] ?? 0)).map(line),
    `• Total: ${total(from)} → ${total(to)} habitaciones`,
    ...(to.triple && !from.triple ? ['', 'Para la habitación triple, les rogamos que confirmen si es triple real o doble con cama supletoria.'] : []),
    '',
    `Les agradeceríamos que nos confirmaran el cambio y si afecta a la tarifa o a las condiciones de cancelación. Les recordamos que se aplican las tarifas y condiciones de ${agency}, que paga directamente al hotel.`,
    '',
    referenceLine(r.groupName),
    '',
    ...SIGNATURE,
  ].join('\n')
  return { subject, body }
}

export function signatureOf(text: string) {
  let hash = 5381
  for (let i = 0; i < text.length; i++) hash = ((hash << 5) + hash + text.charCodeAt(i)) | 0
  return (hash >>> 0).toString(36)
}

