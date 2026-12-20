/**
 * An agency uploading its order Excel again: each sheet is matched with the booking it already placed,
 * and only what the sheet says (dates, stars, conditions, schedule, flights) is updated on that booking.
 * What was set in the system meanwhile (hotels, rooms, requests, rooming list) is kept.
 */
import type { BookingFormState } from '@/components/client/booking-form'
import type { NewReservationInput } from '@/lib/store'
import { getStays } from '@/lib/format'
import type { OrderFlight, Reservation, ScheduleDay, SpecialCondition } from '@/lib/types'

/**
 * Agency reference in a group name: "TON-100257" (order sheet REF), "TON1002 57" (status sheet) and
 * "TON 1002 57 TW" (name in the system) are all departure 10/02, number 57.
 */
export function groupRef(name: string): { prefix: string; mmdd: string; seq?: string } | undefined {
  // "KCT01087325": departure 01/08 followed by the agency's own booking code (4+ digits), not a number.
  const m = name.toUpperCase().match(/^([A-Z]+)[\s\-_]*(\d{4})(?:\d{4,}|[\s\-_]*(\d{1,3}))?(?!\d)/)
  if (!m) return undefined
  return { prefix: m[1], mmdd: m[2], ...(m[3] ? { seq: String(Number(m[3])) } : {}) }
}

const dayDiff = (a: string, b: string) => Math.round((Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / 86_400_000)

export type MatchHow = 'name' | 'ref' | 'date'

/**
 * The booking of the agency that this order sheet is about, if one is clearly it:
 * same name, else same reference (prefix, departure day, number), else the only booking of that
 * prefix and departure day (names without a number, e.g. "KCT 0108 LM") arriving within a day.
 */
export function findExistingBooking(
  groupName: string,
  firstCheckIn: string | undefined,
  bookings: readonly Reservation[],
): { id: string; how: MatchHow } | undefined {
  const name = groupName.trim()
  const exact = bookings.filter((r) => r.groupName.trim() === name)
  if (exact.length === 1) return { id: exact[0].id, how: 'name' }
  const ref = groupRef(name)
  if (!ref) return undefined
  const sameDay = bookings.filter((r) => {
    const other = groupRef(r.groupName)
    return other && other.prefix === ref.prefix && other.mmdd === ref.mmdd
  })
  if (ref.seq) {
    const sameNumber = sameDay.filter((r) => groupRef(r.groupName)?.seq === ref.seq)
    if (sameNumber.length === 1) return { id: sameNumber[0].id, how: 'ref' }
    if (sameNumber.length > 1) return undefined
  }
  if (!firstCheckIn) return undefined
  const unnumbered = sameDay.filter((r) => !ref.seq || !groupRef(r.groupName)?.seq)
  const near = unnumbered.filter((r) => Math.abs(dayDiff(r.checkIn, firstCheckIn)) <= 1)
  return near.length === 1 ? { id: near[0].id, how: 'date' } : undefined
}

/** Bookings worth offering for a manual choice: arriving within a week of the sheet, closest first. */
export function nearbyBookings(firstCheckIn: string | undefined, bookings: readonly Reservation[]) {
  if (!firstCheckIn) return []
  return bookings
    .filter((r) => Math.abs(dayDiff(r.checkIn, firstCheckIn)) <= 7)
    .sort((a, b) => Math.abs(dayDiff(a.checkIn, firstCheckIn)) - Math.abs(dayDiff(b.checkIn, firstCheckIn)) || a.groupName.localeCompare(b.groupName))
}

const sameCondition = (a: SpecialCondition, b: SpecialCondition) =>
  a.kind === b.kind &&
  a.nights === b.nights &&
  (a.note ?? '').trim() === (b.note ?? '').trim() &&
  [...a.cities].sort().join('|') === [...b.cities].sort().join('|')

const looksLikeUrl = (s: string) => /^https?:\/\//i.test(s.trim())

/**
 * The existing booking's form with the order sheet's content laid over it.
 * Stays are paired by city (same check-in first, else the closest one) so a stay keeps its id, hotel and
 * requests when its dates move; stays only in the sheet are added and stays no longer in it are dropped.
 */
export function mergeOrderForm(existing: BookingFormState, sheet: BookingFormState): BookingFormState {
  const order = { ...sheet, stays: keepSplitStays(existing.stays, sheet.stays) }
  const used = new Set<string>()
  const pairs = new Map<string, BookingFormState['stays'][number]>()
  const sameCity = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase()
  for (const s of order.stays) {
    const hit = existing.stays.find((e) => !used.has(e.id) && sameCity(e.city, s.city) && e.checkIn === s.checkIn)
    if (hit) {
      used.add(hit.id)
      pairs.set(s.id, hit)
    }
  }
  for (const s of order.stays) {
    if (pairs.has(s.id)) continue
    const hit = existing.stays
      .filter((e) => !used.has(e.id) && sameCity(e.city, s.city))
      .sort((a, b) => Math.abs(dayDiff(a.checkIn, s.checkIn)) - Math.abs(dayDiff(b.checkIn, s.checkIn)))[0]
    if (hit) {
      used.add(hit.id)
      pairs.set(s.id, hit)
    }
  }
  const stays = order.stays.map((s) => {
    const before = pairs.get(s.id)
    if (!before) return s
    const requestNote = before.requestNote.trim() ? before.requestNote : s.requestNote
    return {
      ...s,
      id: before.id,
      city: before.city,
      customCity: before.customCity,
      hotelId: before.hotelId,
      requestTags: before.requestTags.length ? before.requestTags : s.requestTags,
      requestNote,
      noteOpen: Boolean(requestNote.trim()),
    }
  })
  // Conditions come from the sheet; one already in the booking keeps its id so it does not read as new.
  const conditions = order.specialConditions.length
    ? order.specialConditions.map((c) => {
        const same = existing.specialConditions.find((e) => sameCondition(e, c))
        return same ? { ...c, id: same.id } : c
      })
    : existing.specialConditions
  return {
    ...existing,
    stays,
    specialConditions: conditions,
    // The title of a TON sheet is the product name; a link written there replaces the saved one.
    productUrl: looksLikeUrl(order.productUrl) || !existing.productUrl.trim() ? order.productUrl : existing.productUrl,
  }
}

/**
 * A stay of the sheet ("BCN 2 nights") that the booking already holds as several consecutive stays of that
 * city covering exactly the same nights (split by operations, each with its own hotel) stays split.
 */
function keepSplitStays(existing: BookingFormState['stays'], sheet: BookingFormState['stays']) {
  const sameCity = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase()
  return sheet.flatMap((s) => {
    const pieces: BookingFormState['stays'] = []
    let at = s.checkIn
    while (at < s.checkOut) {
      const next = existing.find((e) => sameCity(e.city, s.city) && e.checkIn === at && e.checkOut > at && e.checkOut <= s.checkOut)
      if (!next) return [s]
      pieces.push(next)
      at = next.checkOut
    }
    if (pieces.length < 2) return [s]
    return pieces.map((p, i) => ({ ...s, id: `${s.id}-${i}`, checkIn: p.checkIn, checkOut: p.checkOut }))
  })
}

export type OrderChange =
  | { kind: 'stayAdded'; city: string; checkIn: string; checkOut: string }
  | { kind: 'stayRemoved'; city: string; checkIn: string; checkOut: string; hadHotel: boolean }
  | { kind: 'stayDates'; city: string; from: [string, string]; to: [string, string] }
  | { kind: 'stayStars'; city: string; from: number; to: number }
  | { kind: 'stayNote'; city: string }
  | { kind: 'conditions' }
  | { kind: 'schedule' }
  | { kind: 'flights' }
  | { kind: 'productUrl' }
  | { kind: 'file' }

const strip = (cs: readonly SpecialCondition[] = []) =>
  JSON.stringify(cs.map((c) => ({ kind: c.kind, nights: c.nights, cities: [...c.cities].sort(), note: c.note ?? '' })))

/** What uploading the sheet again changes on the booking, in the order a person reads it. */
export function orderChanges(
  current: Reservation,
  input: NewReservationInput,
  sheet: { schedule: ScheduleDay[]; flights: OrderFlight[] },
): OrderChange[] {
  const out: OrderChange[] = []
  const before = getStays(current)
  const after = input.stays ?? []
  const byId = new Map(before.map((s) => [s.id, s]))
  for (const s of after) {
    const old = byId.get(s.id)
    if (!old) {
      out.push({ kind: 'stayAdded', city: s.city, checkIn: s.checkIn, checkOut: s.checkOut })
      continue
    }
    if (old.checkIn !== s.checkIn || old.checkOut !== s.checkOut) {
      out.push({ kind: 'stayDates', city: s.city, from: [old.checkIn, old.checkOut], to: [s.checkIn, s.checkOut] })
    }
    if (old.stars !== s.stars) out.push({ kind: 'stayStars', city: s.city, from: old.stars, to: s.stars })
    if ((old.requestNote ?? '').trim() !== (s.requestNote ?? '').trim()) out.push({ kind: 'stayNote', city: s.city })
  }
  const kept = new Set(after.map((s) => s.id))
  for (const s of before) {
    if (!kept.has(s.id)) out.push({ kind: 'stayRemoved', city: s.city, checkIn: s.checkIn, checkOut: s.checkOut, hadHotel: Boolean(s.hotelId) })
  }
  if (strip(current.specialConditions) !== strip(input.specialConditions)) out.push({ kind: 'conditions' })
  if (sheet.schedule.length && JSON.stringify(current.schedule ?? []) !== JSON.stringify(sheet.schedule)) out.push({ kind: 'schedule' })
  if (sheet.flights.length && JSON.stringify(current.flights ?? []) !== JSON.stringify(sheet.flights)) out.push({ kind: 'flights' })
  if ((input.productUrl ?? '') !== (current.productUrl ?? '')) out.push({ kind: 'productUrl' })
  if (!current.orderFile) out.push({ kind: 'file' })
  return out
}
