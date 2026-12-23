// Release and cancellation terms: a hotel's release can change with the arrival date (seasons, holidays), a
// booking has one, and past it the penalties go step by step.
import { daysUntil } from './format'
import type { Hotel, PenaltyStage, ReleaseSeason, ReleaseTerms } from './types'

/** The seasons the arrival falls in (inclusive dates). */
export const seasonsFor = (hotel: Pick<Hotel, 'releaseSeasons'> | undefined, checkIn: string) =>
  (hotel?.releaseSeasons ?? []).filter((s) => s.from <= checkIn && checkIn <= s.to)

/**
 * The hotel's release for an arrival: the longest of the seasons it falls in (a holiday inside high season keeps
 * the stricter one), otherwise the hotel's usual release; undefined when the hotel has neither.
 */
export function releaseDaysFor(hotel: Pick<Hotel, 'releaseDays' | 'releaseSeasons'> | undefined, checkIn: string) {
  const seasons = seasonsFor(hotel, checkIn)
  if (seasons.length) return Math.max(...seasons.map((s) => s.days))
  return hotel?.releaseDays
}

/** The season giving that release, for the hint (its label, or its dates). */
export function seasonFor(hotel: Pick<Hotel, 'releaseSeasons'> | undefined, checkIn: string): ReleaseSeason | undefined {
  return seasonsFor(hotel, checkIn).sort((a, b) => b.days - a.days)[0]
}

/** A season row is usable: both dates, in order, and 0–365 days. */
export const validSeason = (s: Partial<ReleaseSeason>) =>
  Boolean(s.from && s.to && s.from <= s.to && Number.isInteger(s.days) && s.days! >= 0 && s.days! <= 365)

/** A penalty row is usable: whole days 0–365 and a positive value (at most 100 for a percentage). */
export const validStage = (s: Partial<PenaltyStage>) =>
  Number.isInteger(s.daysBefore) &&
  s.daysBefore! >= 0 &&
  s.daysBefore! <= 365 &&
  s.value != null &&
  s.value > 0 &&
  (s.kind !== 'percent' || s.value <= 100) &&
  (s.kind !== 'nights' || Number.isInteger(s.value))

/** Steps in order, the furthest from arrival first. */
export const sortStages = (stages: PenaltyStage[]) => [...stages].sort((a, b) => b.daysBefore - a.daysBefore)

export type PenaltyNow =
  | { state: 'free'; daysToRelease: number }
  /** Past the release: the step that applies today, if the hotel's steps cover it. */
  | { state: 'penalty'; stage?: PenaltyStage }

/** What cancelling or reducing rooms costs today for an arrival on `checkIn`. */
export function penaltyNow(terms: Pick<ReleaseTerms, 'days' | 'stages'>, checkIn: string, today = new Date()): PenaltyNow {
  const left = daysUntil(checkIn, today)
  if (left > terms.days) return { state: 'free', daysToRelease: left - terms.days }
  // The closest step to arrival that has started: within its days of arrival.
  const stage = sortStages(terms.stages ?? []).filter((s) => left <= s.daysBefore).at(-1)
  return { state: 'penalty', stage }
}

/**
 * What a booking's terms change on the hotel's record: its usual release only while it has no seasons (a season's
 * release is not the usual one), its terms text only when it has none (the full sheet is kept).
 */
export function hotelTermsPatch(hotel: Hotel, days: number, policy: string): Partial<Hotel> | null {
  const patch: Partial<Hotel> = {}
  if (!hotel.releaseSeasons?.length && hotel.releaseDays !== days) patch.releaseDays = days
  if (!hotel.cancellationPolicy?.trim()) patch.cancellationPolicy = policy
  return Object.keys(patch).length ? patch : null
}
