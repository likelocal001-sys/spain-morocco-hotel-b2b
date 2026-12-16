// What a hotel quotes for one booking: the rates for these dates (special dates cost more than the hotel's
// usual rates) and its payment and cancellation terms (deposit, later payments, cancellation fees). The
// hotel record keeps the usual rates; each booking records what the hotel's email says for it, checked
// like the hotel rates (every room type, a plausible range, nothing preselected, the email, a confirmation).
import { RATE_RANGE } from './hotel-rates'
import type { AttachedFile, CancelStep, PaymentStep, RoomCounts, RoomType, StayTerms } from './types'

const TYPES: RoomType[] = ['single', 'twin', 'triple']

/** The usual group terms (30 % non-refundable deposit, 50 % 30 days before, 100 % 15 days before). */
export const STANDARD_TERMS: StayTerms = {
  payments: [
    { percent: 30, daysBefore: null },
    { percent: 50, daysBefore: 30 },
    { percent: 100, daysBefore: 15 },
  ],
  depositNonRefundable: true,
  autoCancel: true,
  cancelFees: true,
  cancellation: [
    { fromDays: 29, percent: 50 },
    { fromDays: 14, percent: 100 },
  ],
  changesOnRequest: true,
}

/** The terms while being filled in: the yes/no answers start empty. */
export type TermsDraft = Omit<StayTerms, 'depositNonRefundable' | 'autoCancel' | 'cancelFees' | 'changesOnRequest'> & {
  depositNonRefundable?: boolean
  autoCancel?: boolean
  cancelFees?: boolean
  changesOnRequest?: boolean
}

export const emptyTerms = (): TermsDraft => ({ payments: [{ percent: NaN, daysBefore: null }], cancellation: [] })

export interface QuoteDraft {
  rates: Partial<Record<RoomType, number>>
  terms: TermsDraft
  evidence?: AttachedFile
  mailUrl?: string
}

export type QuoteProblem =
  | { code: 'rate'; type: RoomType }
  | { code: 'rateRange'; type: RoomType; value: number }
  | { code: 'payments' }
  | { code: 'paymentPercent'; index: number }
  | { code: 'paymentDays'; index: number }
  | { code: 'paymentOrder'; index: number }
  | { code: 'paymentLast' }
  | { code: 'deposit' }
  | { code: 'autoCancel' }
  | { code: 'cancelFees' }
  | { code: 'cancelSteps' }
  | { code: 'cancelStep'; index: number }
  | { code: 'cancelOrder'; index: number }
  | { code: 'changes' }
  | { code: 'evidence' }
  | { code: 'mailUrl' }
  | { code: 'confirm' }

const isInt = (n: number, min: number, max: number) => Number.isInteger(n) && n >= min && n <= max

/** Everything that stops the quote from being saved, in reading order. */
export function checkQuote(q: QuoteDraft, rooms: RoomCounts, confirmed: boolean): QuoteProblem[] {
  const problems: QuoteProblem[] = []
  for (const type of TYPES) {
    if (!(rooms[type] > 0)) continue
    const v = q.rates[type]
    if (v == null || !Number.isFinite(v)) problems.push({ code: 'rate', type })
    else if (v < RATE_RANGE.min || v > RATE_RANGE.max) problems.push({ code: 'rateRange', type, value: v })
  }
  const pays = q.terms.payments
  if (!pays.length) problems.push({ code: 'payments' })
  pays.forEach((p, i) => {
    if (!isInt(p.percent, 1, 100)) problems.push({ code: 'paymentPercent', index: i })
    if (p.daysBefore !== null && !isInt(p.daysBefore, 0, 365)) problems.push({ code: 'paymentDays', index: i })
    const prev = pays[i - 1]
    if (prev && isInt(p.percent, 1, 100) && isInt(prev.percent, 1, 100)) {
      // Each payment brings the total paid higher, and comes later (fewer days before check-in).
      const later = prev.daysBefore === null ? p.daysBefore !== null : p.daysBefore !== null && p.daysBefore < prev.daysBefore
      if (p.percent <= prev.percent || !later) problems.push({ code: 'paymentOrder', index: i })
    }
    if (i > 0 && p.daysBefore === null) problems.push({ code: 'paymentOrder', index: i })
  })
  if (pays.length && pays.at(-1)!.percent !== 100) problems.push({ code: 'paymentLast' })
  if (q.terms.depositNonRefundable == null) problems.push({ code: 'deposit' })
  if (q.terms.autoCancel == null) problems.push({ code: 'autoCancel' })
  if (q.terms.cancelFees == null) problems.push({ code: 'cancelFees' })
  else if (q.terms.cancelFees) {
    const steps = q.terms.cancellation
    if (!steps.length) problems.push({ code: 'cancelSteps' })
    steps.forEach((c, i) => {
      if (!isInt(c.fromDays, 0, 365) || !isInt(c.percent, 1, 100)) problems.push({ code: 'cancelStep', index: i })
      else if (i > 0 && (c.fromDays >= steps[i - 1].fromDays || c.percent < steps[i - 1].percent)) problems.push({ code: 'cancelOrder', index: i })
    })
  }
  if (q.terms.changesOnRequest == null) problems.push({ code: 'changes' })
  if (!q.evidence) problems.push({ code: 'evidence' })
  if (q.mailUrl && !/^https:\/\/\S+$/i.test(q.mailUrl.trim())) problems.push({ code: 'mailUrl' })
  if (!confirmed) problems.push({ code: 'confirm' })
  return problems
}

/** The terms as stored, once every answer is given. */
export function finalTerms(t: TermsDraft): StayTerms {
  return {
    payments: t.payments.map((p) => ({ percent: p.percent, daysBefore: p.daysBefore })),
    depositNonRefundable: Boolean(t.depositNonRefundable),
    autoCancel: Boolean(t.autoCancel),
    cancelFees: Boolean(t.cancelFees),
    cancellation: t.cancelFees ? t.cancellation.map((c) => ({ fromDays: c.fromDays, percent: c.percent })) : [],
    changesOnRequest: Boolean(t.changesOnRequest),
    ...(t.note?.trim() ? { note: t.note.trim() } : {}),
  }
}

/** Fingerprint of the terms, to tell whether the agency approved these ones. */
export const termsKey = (t?: StayTerms | null) => (t ? JSON.stringify(finalTerms(t)) : '')

function minusDays(iso: string, days: number) {
  const [y, m, d] = iso.split('-').map(Number)
  const date = new Date(Date.UTC(y, m - 1, d - days))
  return date.toISOString().slice(0, 10)
}

export interface ScheduledPayment {
  /** Due date; null = when booking. */
  due: string | null
  /** The due date has already passed today: it is due at once. */
  now: boolean
  percent: number
  /** Cumulative share of the total and this payment's own share. */
  share: number
  amount?: number
  step: PaymentStep
}

/** Each payment with its date and amount for this stay; a booking made after a date pays that share at once. */
export function paymentSchedule(terms: Pick<StayTerms, 'payments'>, checkIn: string, total?: number, today = new Date().toISOString().slice(0, 10)): ScheduledPayment[] {
  let paid = 0
  return terms.payments.map((step) => {
    const due = step.daysBefore === null ? null : minusDays(checkIn, step.daysBefore)
    const share = Math.max(0, step.percent - paid)
    paid = Math.max(paid, step.percent)
    return {
      due,
      now: due !== null && due < today,
      percent: step.percent,
      share,
      amount: total != null ? Math.round(total * share) / 100 : undefined,
      step,
    }
  })
}

/** The fee band that applies when cancelling on a given date, if any. */
export function cancelFeeOn(terms: Pick<StayTerms, 'cancelFees' | 'cancellation'>, checkIn: string, day: string): CancelStep | undefined {
  if (!terms.cancelFees) return undefined
  const [y1, m1, d1] = checkIn.split('-').map(Number)
  const [y2, m2, d2] = day.split('-').map(Number)
  const left = Math.round((Date.UTC(y1, m1 - 1, d1) - Date.UTC(y2, m2 - 1, d2)) / 86_400_000)
  return [...terms.cancellation].filter((c) => left <= c.fromDays).sort((a, b) => a.fromDays - b.fromDays)[0]
}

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
