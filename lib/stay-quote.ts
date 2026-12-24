// What a hotel quotes for one booking: the rates for these dates (special dates can cost more than the hotel's
// usual rates), the deposit it asks for, and its email, which the agency opens to read the other terms
// (payment dates, cancellation) and decide. Checked like the hotel rates: every room type, a plausible range,
// nothing preselected, the email, and a confirmation.
import { RATE_RANGE, rangeIn } from './hotel-rates'
import type { Currency } from './currency'
import { validStage } from './release-terms'
import type { AttachedFile, CityTax, DepositPart, FocRule, PenaltyStage, Reservation, RoomCounts, RoomType } from './types'

const TYPES: RoomType[] = ['single', 'twin', 'triple']

export interface QuoteDraft {
  rates: Partial<Record<RoomType, number>>
  /** The rates include VAT (true) or it is added (false): from the hotel's email, always chosen. */
  vatIncluded?: boolean
  /** Meals in the rates (always chosen): room only, breakfast, half board. */
  board?: 'ro' | 'bb' | 'hb'
  /** This email's free-room rule, or none (chosen): prefilled from the hotel, checked against the email. */
  foc?: FocRule
  focNone?: boolean
  /** This email's city tax per person and night, included in the rates, or none (chosen). */
  cityTax?: CityTax
  cityTaxNone?: boolean
  /** Nothing chosen yet, no deposit, or a deposit paid in `depositParts`. */
  depositChoice?: 'none' | 'yes'
  /** The payments the hotel asks for (one or more), each a % and a date, as typed. */
  depositParts?: { percent?: number; due?: string }[]
  evidence?: AttachedFile
  /** Further screenshots of the same email, in order. */
  extra?: AttachedFile[]
  mailUrl?: string
  /** The date the agency must confirm by (when the hotel's block expires). */
  confirmBy?: string
  /** Release days and cancellation terms from the hotel's email: typed with every email. */
  releaseDays?: number
  cancelPolicy?: string
  /** Penalties past the release, step by step (rows may be half typed). */
  penaltyStages?: Partial<PenaltyStage>[]
}

export type QuoteProblem =
  | { code: 'rate'; type: RoomType }
  | { code: 'rateRange'; type: RoomType; value: number }
  | { code: 'vat' }
  | { code: 'board' }
  | { code: 'foc' }
  | { code: 'cityTax' }
  | { code: 'deposit' }
  | { code: 'depositPercent' }
  | { code: 'depositSum' }
  | { code: 'depositDue' }
  | { code: 'depositDueRange' }
  | { code: 'evidence' }
  | { code: 'confirmBy' }
  | { code: 'confirmByRange' }
  | { code: 'mailUrl' }
  | { code: 'releaseDays' }
  | { code: 'penaltyStages' }
  | { code: 'cancelPolicy' }
  | { code: 'confirm' }

/** Everything that stops the quote from being saved, in reading order. */
/** Release days as a hotel writes them: whole days before arrival, 0–365. */
export const validReleaseDays = (v: number | undefined) => v != null && Number.isInteger(v) && v >= 0 && v <= 365

export function checkQuote(
  q: QuoteDraft,
  rooms: RoomCounts,
  confirmed: boolean,
  checkIn = '9999-12-31',
  today = new Date().toISOString().slice(0, 10),
  /** The stay's currency: a Moroccan hotel quotes in dirhams. */
  currency: Currency = 'EUR',
): QuoteProblem[] {
  const RATE = rangeIn(RATE_RANGE, currency)
  const problems: QuoteProblem[] = []
  for (const type of TYPES) {
    if (!(rooms[type] > 0)) continue
    const v = q.rates[type]
    if (v == null || !Number.isFinite(v)) problems.push({ code: 'rate', type })
    else if (v < RATE.min || v > RATE.max) problems.push({ code: 'rateRange', type, value: v })
  }
  if (q.vatIncluded == null) problems.push({ code: 'vat' })
  if (!q.board) problems.push({ code: 'board' })
  if (!q.focNone && !((q.foc?.every ?? 0) > 0 && (q.foc?.free ?? 0) > 0)) problems.push({ code: 'foc' })
  if (!q.cityTaxNone && !(q.cityTax && (q.cityTax.included || q.cityTax.amount > 0))) problems.push({ code: 'cityTax' })
  if (!q.depositChoice) problems.push({ code: 'deposit' })
  else if (q.depositChoice === 'yes') {
    const parts = q.depositParts?.length ? q.depositParts : [{}]
    if (parts.some((p) => p.percent == null || !Number.isInteger(p.percent) || p.percent < 1 || p.percent > 100))
      problems.push({ code: 'depositPercent' })
    else if (parts.reduce((sum, p) => sum + (p.percent ?? 0), 0) > 100) problems.push({ code: 'depositSum' })
    // Finance pays by these dates: none can be after the stay.
    if (parts.some((p) => !p.due)) problems.push({ code: 'depositDue' })
    else if (parts.some((p) => p.due! > checkIn)) problems.push({ code: 'depositDueRange' })
  }
  if (!q.evidence) problems.push({ code: 'evidence' })
  // The agency needs time to decide, and the block cannot outlast the stay.
  if (!q.confirmBy) problems.push({ code: 'confirmBy' })
  else if (q.confirmBy < today || q.confirmBy > checkIn) problems.push({ code: 'confirmByRange' })
  if (!validReleaseDays(q.releaseDays)) problems.push({ code: 'releaseDays' })
  if ((q.cancelPolicy?.trim().length ?? 0) < 3) problems.push({ code: 'cancelPolicy' })
  if (!(q.penaltyStages ?? []).every(validStage)) problems.push({ code: 'penaltyStages' })
  if (q.mailUrl?.trim() && !/^https:\/\/\S+$/i.test(q.mailUrl.trim())) problems.push({ code: 'mailUrl' })
  if (!confirmed) problems.push({ code: 'confirm' })
  return problems
}

/** The deposit as stored: 0 = none. */
export const depositOf = (q: Pick<QuoteDraft, 'depositChoice' | 'depositParts'>) =>
  q.depositChoice === 'yes' ? (q.depositParts ?? []).reduce((sum, p) => sum + (p.percent ?? 0), 0) : 0

/** The payments as stored: in date order, only complete ones; none without a deposit. */
export const depositScheduleOf = (q: Pick<QuoteDraft, 'depositChoice' | 'depositParts'>): DepositPart[] | undefined =>
  q.depositChoice === 'yes'
    ? (q.depositParts ?? [])
        .filter((p): p is DepositPart => p.percent != null && Boolean(p.due))
        .sort((a, b) => a.due.localeCompare(b.due))
    : undefined

/** Total of the stay at these rates: rooms × rate × nights. */
export function stayTotal(rates: Partial<Record<RoomType, number>>, rooms: RoomCounts, nights: number) {
  let sum = 0
  for (const type of TYPES) {
    if (!(rooms[type] > 0)) continue
    const v = rates[type]
    if (v == null || !Number.isFinite(v)) return undefined
    sum += v * rooms[type]
  }
  return sum > 0 ? sum * nights : undefined
}

/** The quote recorded for a stay of this booking, if any. */
export function stayQuote(r: Reservation, stayId: string) {
  const n = r.negotiation?.[stayId]
  return n?.quote ? { deposit: n.deposit ?? 0, evidence: n.quote.evidence, quote: n.quote } : undefined
}
