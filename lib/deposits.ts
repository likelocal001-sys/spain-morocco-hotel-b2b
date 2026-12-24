// The deposits an agency has to pay hotels ahead of the stay: one line per booked stay whose hotel asks for one,
// with the %, the amount, the date to pay by, the hotel's invoice and what was already transferred.
import { cityCurrency, type Currency } from './currency'
import { confirmDeadline, expectedInvoice, internalCheck, invoiceVersions, recordFiles } from './hotel-approval'
import type { LedgerEntry } from './ledger'
import type { AttachedFile, CheckRecord, Hotel, Reservation, Stay } from './types'

export interface DepositLine {
  reservation: Reservation
  stay: Stay
  hotelId: string
  hotelName: string
  /** Which payment of the deposit when the hotel splits it (1 of 2…); none for a single payment. */
  part?: { n: number; of: number }
  /** % of the stay's total (this payment's). */
  percent: number
  /**
   * The stay's total: the hotel's invoice once checked, else the rates the agency confirmed (else the quoted
   * rates) less free rooms, plus VAT when the rates had none; undefined when a rate is missing.
   */
  total?: number
  /** `total` is the hotel's invoice. */
  invoiced?: boolean
  /** percent × total (this payment's). */
  amount?: number
  currency: Currency
  /** The date to pay by: the hotel's date for this payment, else a date operations set, else the hotel's confirmation date. */
  deadline?: string
  /** deposit: the hotel's date entered with the quote · payment: set by operations · confirm: the hotel's confirmation date. */
  deadlineKind?: 'deposit' | 'payment' | 'confirm'
  /** The hotel's invoice (step 5), else nothing. */
  invoice: AttachedFile[]
  /** Every invoice the hotel sent for the stay, oldest first (invoice 1, 2, 3…). */
  invoiceVersions: CheckRecord[]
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
    // The hotel's invoice, once checked at step 5, is what is paid; until then what the system expects it to be.
    const invoiced = n?.steps.includes('invoiceReceived') ? n.checks?.invoiceReceived?.invoice?.total : undefined
    const total = invoiced ?? expectedInvoice(r, stay, hotelById(hotelId))?.total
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
        invoiced: invoiced !== undefined,
        amount: partAmount,
        currency: cityCurrency(stay.city),
        deadline: p.due,
        deadlineKind: p.due ? kind : undefined,
        invoice: n?.steps.includes('invoiceReceived') ? recordFiles(n.checks?.invoiceReceived) : [],
        invoiceVersions: invoiceVersions(n),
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

