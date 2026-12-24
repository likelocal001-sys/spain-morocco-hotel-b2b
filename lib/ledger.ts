import type { AttachedFile } from './types'

/**
 * One money movement between an agency and a hotel (public.hotel_ledger). Rows are never edited away:
 * a mistake is voided with a reason and stays in the list.
 */
export interface LedgerEntry {
  id: number
  agencyId: string
  hotelId: string
  hotelName: string
  reservationId: string | null
  stayId: string | null
  groupName: string | null
  checkIn: string | null
  city: string | null
  /** charge: the hotel's final invoice · payment: a transfer · adjust: an admin's correction (signed). */
  kind: 'charge' | 'payment' | 'adjust'
  amount: number
  /** Part of a payment covered by credit the hotel already holds. */
  creditUsed: number
  status: 'pending' | 'confirmed' | 'disputed' | 'void'
  files: AttachedFile[]
  /** The hotel's agreement to take the credit off (needed when credit is used). */
  agreementFiles: AttachedFile[]
  note: string | null
  createdByName: string | null
  createdAt: string
  decidedByName: string | null
  decidedAt: string | null
  decideNote: string | null
  /** The day the agency made the transfer (payments; older entries have none). */
  paidOn: string | null
  /** Confirmed charges: the proforma email to the agency's finance mailbox (pending → sending → sent/failed). */
  emailStatus: 'pending' | 'sending' | 'sent' | 'failed' | 'manual' | null
  emailTo: string | null
  emailedAt: string | null
}

export interface StaySettlement {
  reservationId: string
  stayId: string
  groupName: string
  checkIn: string
  city: string
  /** Sum of the hotel's confirmed charges for the stay. */
  charged: number
  /** Transfers made for the stay. */
  paid: number
  /** Credit taken off for the stay. */
  applied: number
  /** The hotel billed it (a confirmed charge): what was paid beyond becomes credit. */
  settled: boolean
  /** Still to pay on a billed stay. */
  due: number
  /** Paid beyond the bill: credit it left. */
  excess: number
  pendingCharges: number
  /** The amount of the charges waiting for the agency's finance member (the checked invoice). */
  pendingAmount: number
}

export interface HotelBalance {
  agencyId: string
  hotelId: string
  hotelName: string
  /** Credit the agency holds with the hotel (as public.ledger_credit). */
  credit: number
  /** Still to pay on stays the hotel billed. */
  due: number
  /** Paid ahead on stays not billed yet (deposits). */
  prepaid: number
  stays: StaySettlement[]
  entries: LedgerEntry[]
}

const cents = (n: number) => Math.round(n * 100) / 100

/** Balances per agency and hotel, from every ledger row (voided, pending and disputed rows count for nothing). */
export function hotelBalances(entries: LedgerEntry[]): HotelBalance[] {
  const byHotel = new Map<string, LedgerEntry[]>()
  for (const e of entries) {
    const key = `${e.agencyId}|${e.hotelId}`
    byHotel.set(key, [...(byHotel.get(key) ?? []), e])
  }
  return [...byHotel.values()].map((rows) => {
    const stays = new Map<string, StaySettlement>()
    let adjust = 0
    for (const e of rows) {
      if (e.kind === 'adjust') {
        if (e.status === 'confirmed') adjust += e.amount
        continue
      }
      if (!e.reservationId || !e.stayId) continue
      const key = `${e.reservationId}|${e.stayId}`
      const s =
        stays.get(key) ??
        ({
          reservationId: e.reservationId,
          stayId: e.stayId,
          groupName: e.groupName ?? '',
          checkIn: e.checkIn ?? '',
          city: e.city ?? '',
          charged: 0,
          paid: 0,
          applied: 0,
          settled: false,
          due: 0,
          excess: 0,
          pendingCharges: 0,
          pendingAmount: 0,
        } satisfies StaySettlement)
      if (e.kind === 'charge' && e.status === 'pending') {
        s.pendingCharges++
        s.pendingAmount = cents(s.pendingAmount + e.amount)
      }
      if (e.status === 'confirmed') {
        if (e.kind === 'charge') {
          s.charged += e.amount
          s.settled = true
        } else {
          s.paid += e.amount
          s.applied += e.creditUsed
        }
      }
      stays.set(key, s)
    }
    let credit = adjust
    let due = 0
    let prepaid = 0
    for (const s of stays.values()) {
      const covered = s.paid + s.applied
      s.due = s.settled ? cents(Math.max(s.charged - covered, 0)) : 0
      s.excess = s.settled ? cents(Math.max(covered - s.charged, 0)) : 0
      credit += s.excess - s.applied
      due += s.due
      if (!s.settled) prepaid += covered
    }
    const first = rows[0]
    return {
      agencyId: first.agencyId,
      hotelId: first.hotelId,
      hotelName: rows.find((r) => r.hotelName)?.hotelName ?? first.hotelId,
      credit: cents(credit),
      due: cents(due),
      prepaid: cents(prepaid),
      stays: [...stays.values()].sort((a, b) => a.checkIn.localeCompare(b.checkIn)),
      entries: [...rows].sort((a, b) => b.id - a.id),
    }
  })
}

/**
 * What to transfer for a stay: the hotel's bill (or the deposit the agency types) less the credit taken off.
 * Credit is offered up to what the stay still owes when it is billed, else up to all of it (for a deposit).
 */
export function paymentPlan(balance: HotelBalance | undefined, reservationId: string, stayId: string) {
  const stay = balance?.stays.find((s) => s.reservationId === reservationId && s.stayId === stayId)
  const credit = Math.max(balance?.credit ?? 0, 0)
  const due = stay?.settled ? stay.due : undefined
  const maxCredit = cents(due === undefined ? credit : Math.min(credit, due))
  return { credit: cents(credit), due, maxCredit, toPay: due === undefined ? undefined : cents(due - maxCredit) }
}

/** The row as the database returns it (snake_case). */
export function ledgerFromRow(r: Record<string, unknown>): LedgerEntry {
  const files = (v: unknown) => (Array.isArray(v) ? (v as AttachedFile[]) : [])
  return {
    id: Number(r.id),
    agencyId: String(r.agency_id),
    hotelId: String(r.hotel_id),
    hotelName: String(r.hotel_name ?? ''),
    reservationId: (r.reservation_id as string) ?? null,
    stayId: (r.stay_id as string) ?? null,
    groupName: (r.group_name as string) ?? null,
    checkIn: (r.check_in as string) ?? null,
    city: (r.city as string) ?? null,
    kind: r.kind as LedgerEntry['kind'],
    amount: Number(r.amount),
    creditUsed: Number(r.credit_used ?? 0),
    status: r.status as LedgerEntry['status'],
    files: files(r.files),
    agreementFiles: files(r.agreement_files),
    note: (r.note as string) ?? null,
    createdByName: (r.created_by_name as string) ?? null,
    createdAt: String(r.created_at),
    decidedByName: (r.decided_by_name as string) ?? null,
    decidedAt: (r.decided_at as string) ?? null,
    decideNote: (r.decide_note as string) ?? null,
    paidOn: (r.paid_on as string) ?? null,
    emailStatus: (r.email_status as LedgerEntry['emailStatus']) ?? null,
    emailTo: (r.email_to as string) ?? null,
    emailedAt: (r.emailed_at as string) ?? null,
  }
}
