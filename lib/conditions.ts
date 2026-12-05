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
