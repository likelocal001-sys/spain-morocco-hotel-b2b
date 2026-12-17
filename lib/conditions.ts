import { getStays, nightsBetween } from './format'
import { cityLabel, type Dict } from './i18n'
import type { ConditionCheck, Hotel, Lang, Reservation, SpecialCondition, SpecialConditionKind, Stay } from './types'

export const CONDITION_KINDS: SpecialConditionKind[] = ['fiveStar', 'parador', 'specificHotel', 'other']

/** Kinds whose detail field must be filled in. */
export const NOTE_REQUIRED: SpecialConditionKind[] = ['specificHotel', 'other']

export const CONDITION_KIND_LABELS: Record<SpecialConditionKind, Record<Lang, string>> = {
  fiveStar: { ko: '5성 호텔', es: 'Hotel 5★' },
  parador: { ko: '파라도르', es: 'Parador' },
  specificHotel: { ko: '특정 호텔 지정', es: 'Hotel concreto' },
  other: { ko: '기타 조건', es: 'Otra condición' },
}

export function newCondition(kind: SpecialConditionKind = 'parador'): SpecialCondition {
  return { id: Math.random().toString(36).slice(2, 10), kind, nights: 1, cities: [] }
}

export function conditionSig(c: SpecialCondition) {
  return JSON.stringify([c.kind, c.nights, [...c.cities].sort(), c.note?.trim() ?? ''])
}

/** "일정 중 1박 · 파라도르 · 그라나다/세비야 중 · Parador de Granada" */
export function describeCondition(c: SpecialCondition, t: Dict, lang: Lang) {
  const where = c.cities.length
    ? `${c.cities.map((city) => cityLabel(city, lang)).join('/')} ${t.condCitiesSuffix}`.trim()
    : t.condAnyCity
  return [`${t.condDuringTrip} ${c.nights}${t.nightsUnit}`, CONDITION_KIND_LABELS[c.kind][lang], where, c.note?.trim()]
    .filter(Boolean)
    .join(' · ')
}

export type ConditionIssue = 'noHotel' | 'notFiveStar' | 'notParador' | 'cityMismatch' | 'tooFewNights'
export type ConditionState = 'unassigned' | 'mismatch' | 'ready' | 'verified'

export interface ConditionStatus {
  state: ConditionState
  check?: ConditionCheck
  assigned: Stay[]
  assignedNights: number
  issues: ConditionIssue[]
}

/** The team's check for a condition, ignored once the client has changed that condition. */
export function currentCheck(r: Reservation, c: SpecialCondition): ConditionCheck | undefined {
  const check = r.conditionChecks?.[c.id]
  return check && check.sig === conditionSig(c) ? check : undefined
}

export function conditionStatus(
  r: Reservation,
  c: SpecialCondition,
  hotelById: (id?: string) => Hotel | undefined,
  stays: Stay[] = getStays(r),
): ConditionStatus {
  const check = currentCheck(r, c)
  const assigned = stays.filter((s) => check?.stayIds.includes(s.id))
  const assignedNights = assigned.reduce((sum, s) => sum + nightsBetween(s.checkIn, s.checkOut), 0)
  if (!check || assigned.length === 0) return { state: 'unassigned', check, assigned, assignedNights, issues: [] }

  const issues = new Set<ConditionIssue>()
  if (assignedNights < c.nights) issues.add('tooFewNights')
  for (const stay of assigned) {
    const hotel = hotelById(stay.hotelId)
    if (!hotel) issues.add('noHotel')
    else if (c.kind === 'fiveStar' && hotel.stars < 5) issues.add('notFiveStar')
    else if (c.kind === 'parador' && !hotel.parador) issues.add('notParador')
    if (c.cities.length && !c.cities.includes(stay.city)) issues.add('cityMismatch')
  }
  if (issues.size) return { state: 'mismatch', check, assigned, assignedNights, issues: [...issues] }

  const stillSameHotels =
    check.verifiedAt &&
    assigned.every((s) => check.verifiedHotels?.[s.id] === s.hotelId) &&
    Object.keys(check.verifiedHotels ?? {}).length === assigned.length
  return { state: stillSameHotels ? 'verified' : 'ready', check, assigned, assignedNights, issues: [] }
}

/** Conditions the operations team has not yet verified with the hotel. */
export function openConditions(
  r: Reservation,
  hotelById: (id?: string) => Hotel | undefined,
  stays: Stay[] = getStays(r),
) {
  return (r.specialConditions ?? []).filter((c) => conditionStatus(r, c, hotelById, stays).state !== 'verified')
}

/** Conditions the hotel itself fulfils by its grade: a 5★ hotel, a Parador. */
export const GRADE_KINDS: SpecialConditionKind[] = ['fiveStar', 'parador']

export const hotelFits = (c: Pick<SpecialCondition, 'kind'>, hotel?: Pick<Hotel, 'stars' | 'parador'>) =>
  Boolean(hotel) && (c.kind === 'fiveStar' ? hotel!.stars >= 5 : c.kind === 'parador' ? Boolean(hotel!.parador) : false)

/** The hotel is secured for the stay (the agency sees it), as public.stay_booked decides. */
const secured = (r: Reservation, s: Stay) =>
  Boolean(s.hotelId) && (r.status === 'confirmed' || Boolean(r.negotiation?.[s.id]?.steps.includes('optionHeld')))

/**
 * Nights of a grade condition already on secured hotels that fit it (met), and nights not secured yet that
 * could still fit it (open), within the condition's cities.
 */
export function gradeNights(
  r: Reservation,
  c: SpecialCondition,
  hotelById: (id?: string) => Hotel | undefined,
  stays: Stay[] = getStays(r),
) {
  let met = 0
  let open = 0
  for (const s of stays) {
    if (c.cities.length && !c.cities.includes(s.city)) continue
    const n = nightsBetween(s.checkIn, s.checkOut)
    if (!secured(r, s)) open += n
    else if (hotelFits(c, hotelById(s.hotelId))) met += n
  }
  return { met, open, short: Math.max(0, c.nights - met) }
}

/** Grade conditions the secured hotels already make impossible: too few nights left to fulfil them. */
export function impossibleConditions(r: Reservation, hotelById: (id?: string) => Hotel | undefined, stays: Stay[] = getStays(r)) {
  return (r.specialConditions ?? []).filter((c) => {
    if (!GRADE_KINDS.includes(c.kind)) return false
    const { met, open } = gradeNights(r, c, hotelById, stays)
    return met + open < c.nights
  })
}

/** Grade conditions still missing nights on secured hotels (the team still has to find them). */
export function gradeShortfalls(r: Reservation, hotelById: (id?: string) => Hotel | undefined, stays: Stay[] = getStays(r)) {
  return (r.specialConditions ?? [])
    .filter((c) => GRADE_KINDS.includes(c.kind))
    .map((c) => ({ c, ...gradeNights(r, c, hotelById, stays) }))
    .filter((x) => x.short > 0)
}

/**
 * What securing these stays with these hotels would make impossible. The database refuses the same
 * (public.guard_special_conditions), so all-4★ hotels never reach the agency for a group that needs a 5★ night.
 */
export function securingBreaks(
  r: Reservation,
  hotelById: (id?: string) => Hotel | undefined,
  secure: Record<string, string | undefined>,
): SpecialCondition[] {
  if (!r.specialConditions?.some((c) => GRADE_KINDS.includes(c.kind))) return []
  const stays = getStays(r).map((s) => (s.id in secure ? { ...s, hotelId: secure[s.id] ?? s.hotelId } : s))
  const negotiation = { ...r.negotiation }
  for (const id of Object.keys(secure)) {
    const n = negotiation[id] ?? { steps: [] }
    negotiation[id] = { ...n, steps: [...new Set([...n.steps, 'optionHeld' as const])] }
  }
  return impossibleConditions({ ...r, stays, negotiation }, hotelById)
}

/** "5성 호텔 1박" for a toast or a chip. */
export const gradeNeed = (c: SpecialCondition, t: Dict, lang: Lang) =>
  `${CONDITION_KIND_LABELS[c.kind][lang]} ${c.nights}${t.nightsUnit}`
