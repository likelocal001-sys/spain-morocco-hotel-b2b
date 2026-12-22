// The deposits an agency has to pay hotels ahead of the stay: one line per booked stay whose hotel asks for one,
// with the %, the amount, the date to pay by, the hotel's invoice and what was already transferred.
import { cityCurrency, type Currency } from './currency'
import { nightsBetween } from './format'
import { confirmDeadline, internalCheck, recordFiles, stayRates } from './hotel-approval'
import type { LedgerEntry } from './ledger'
import { stayTotal } from './stay-quote'
import type { AttachedFile, Hotel, Reservation, Stay } from './types'

export interface DepositLine {
  reservation: Reservation
  stay: Stay
  hotelId: string
  hotelName: string
  /** Which payment of the deposit when the hotel splits it (1 of 2…); none for a single payment. */
  part?: { n: number; of: number }
  /** % of the stay's total (this payment's). */
  percent: number
  /** The stay's total at the rates the agency confirmed (else the quoted rates); undefined when a rate is missing. */
  total?: number
  /** percent × total (this payment's). */
  amount?: number
  currency: Currency
  /** The date to pay by: the hotel's date for this payment, else a date operations set, else the hotel's confirmation date. */
  deadline?: string
  /** deposit: the hotel's date entered with the quote · payment: set by operations · confirm: the hotel's confirmation date. */
  deadlineKind?: 'deposit' | 'payment' | 'confirm'
  /** The hotel's invoice (step 5), else nothing. */
  invoice: AttachedFile[]
  /** The hotel's email with the terms (the quote). */
  quoteMail: AttachedFile[]
  /**
   * Transferred towards this payment (voided transfers left out, credit taken off included): what was paid for the
   * stay fills the payments in date order.
   */
  paid: number
  lastPaidOn?: string
  state: 'unpaid' | 'partial' | 'paid'
}

const cents = (n: number) => Math.round(n * 100) / 100

/**
 * Booked stays (the agency sees the hotel) whose hotel asks for a deposit, the ones still to pay first, then by
 * the date to pay by.
 */
export function depositLines(
  stays: { reservation: Reservation; stay: Stay; hotelId: string; hotelName: string }[],
  entries: LedgerEntry[],
  hotelById: (id?: string) => Hotel | undefined,
): DepositLine[] {
  const lines: DepositLine[] = []
  for (const { reservation: r, stay, hotelId, hotelName } of stays) {
    if (r.status === 'cancelled') continue
    // Moroccan hotels are settled by TON EURASIA through Korea, not paid by the agency.
    if (internalCheck(stay)) continue
    const n = r.negotiation?.[stay.id]
    const approval = r.hotelApprovals?.[stay.id]
    const approved = approval?.hotelId === hotelId ? approval : undefined
    const percent = approved?.deposit ?? n?.deposit ?? 0
    if (!(percent > 0)) continue
    const quoted = stayRates(r, stay, hotelById(hotelId))
    const rates = {
      single: approved?.single ?? quoted.single,
      twin: approved?.twin ?? quoted.twin,
      triple: n?.rates?.triple ?? n?.rate ?? hotelById(hotelId)?.rates?.triple,
    }
    const total = stayTotal(rates, r.rooms, nightsBetween(stay.checkIn, stay.checkOut))
    const amount = total === undefined ? undefined : cents((total * percent) / 100)
    const set = n?.paymentLimit ?? r.paymentLimit
    const confirmBy = confirmDeadline(r, stay.id)?.date
    const payments = entries.filter(
      (e) => e.kind === 'payment' && e.status !== 'void' && e.reservationId === r.id && e.stayId === stay.id,
    )
    let left = cents(payments.reduce((sum, e) => sum + e.amount + e.creditUsed, 0))
    const lastPaidOn = payments
      .map((e) => e.paidOn ?? e.createdAt.slice(0, 10))
      .sort()
      .at(-1)
    // The hotel's payments as entered with the quote; an older quote has one payment by the date set or to confirm.
    const schedule = n?.depositSchedule?.length ? n.depositSchedule : undefined
    const parts = schedule ?? [{ percent, due: set ?? confirmBy }]
    const kind: DepositLine['deadlineKind'] = schedule ? 'deposit' : set ? 'payment' : confirmBy ? 'confirm' : undefined
    parts.forEach((p, i) => {
      const partAmount = total === undefined ? undefined : cents((total * p.percent) / 100)
      const paid = partAmount === undefined ? (i === 0 ? left : 0) : cents(Math.min(left, partAmount))
      left = cents(left - paid)
      lines.push({
        reservation: r,
        stay,
        hotelId,
        hotelName,
        part: parts.length > 1 ? { n: i + 1, of: parts.length } : undefined,
        percent: p.percent,
        total,
        amount: partAmount,
        currency: cityCurrency(stay.city),
        deadline: p.due,
        deadlineKind: p.due ? kind : undefined,
        invoice: n?.steps.includes('invoiceReceived') ? recordFiles(n.checks?.invoiceReceived) : [],
        quoteMail: recordFiles(n?.quote),
        paid,
        lastPaidOn: paid > 0 ? lastPaidOn : undefined,
        state: paid <= 0 ? 'unpaid' : partAmount !== undefined && paid < partAmount ? 'partial' : 'paid',
      })
    })
  }
  const rank = { unpaid: 0, partial: 0, paid: 1 }
  return lines.sort(
    (a, b) =>
      rank[a.state] - rank[b.state] ||
      (a.deadline ?? '9999').localeCompare(b.deadline ?? '9999') ||
      a.stay.checkIn.localeCompare(b.stay.checkIn),
  )
}

