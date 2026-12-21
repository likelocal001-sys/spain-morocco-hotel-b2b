// What a hotel quotes for one booking: the rates for these dates (special dates can cost more than the hotel's
// usual rates), the deposit it asks for, and its email, which the agency opens to read the other terms
// (payment dates, cancellation) and decide. Checked like the hotel rates: every room type, a plausible range,
// nothing preselected, the email, and a confirmation.
import { RATE_RANGE, rangeIn } from './hotel-rates'
import type { Currency } from './currency'
import type { AttachedFile, Reservation, RoomCounts, RoomType } from './types'

const TYPES: RoomType[] = ['single', 'twin', 'triple']

export interface QuoteDraft {
  rates: Partial<Record<RoomType, number>>
  /** Nothing chosen yet, no deposit, or a deposit of `depositPercent`. */
  depositChoice?: 'none' | 'yes'
  depositPercent?: number
  evidence?: AttachedFile
  /** Further screenshots of the same email, in order. */
  extra?: AttachedFile[]
  mailUrl?: string
  /** The date the agency must confirm by (when the hotel's block expires). */
  confirmBy?: string
}

export type QuoteProblem =
  | { code: 'rate'; type: RoomType }
  | { code: 'rateRange'; type: RoomType; value: number }
  | { code: 'deposit' }
  | { code: 'depositPercent' }
  | { code: 'evidence' }
  | { code: 'confirmBy' }
  | { code: 'confirmByRange' }
  | { code: 'mailUrl' }
  | { code: 'confirm' }

/** Everything that stops the quote from being saved, in reading order. */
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
  if (!q.depositChoice) problems.push({ code: 'deposit' })
  else if (q.depositChoice === 'yes') {
    const p = q.depositPercent
    if (p == null || !Number.isInteger(p) || p < 1 || p > 100) problems.push({ code: 'depositPercent' })
  }
  if (!q.evidence) problems.push({ code: 'evidence' })
  // The agency needs time to decide, and the block cannot outlast the stay.
  if (!q.confirmBy) problems.push({ code: 'confirmBy' })
  else if (q.confirmBy < today || q.confirmBy > checkIn) problems.push({ code: 'confirmByRange' })
  if (q.mailUrl?.trim() && !/^https:\/\/\S+$/i.test(q.mailUrl.trim())) problems.push({ code: 'mailUrl' })
  if (!confirmed) problems.push({ code: 'confirm' })
  return problems
}

/** The deposit as stored: 0 = none. */
export const depositOf = (q: Pick<QuoteDraft, 'depositChoice' | 'depositPercent'>) => (q.depositChoice === 'yes' ? (q.depositPercent ?? 0) : 0)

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
