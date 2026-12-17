import { getStays } from './format'
import { quoteKey } from './hotel-approval'
import type { AttachedFile, ProofAck, Reservation, Stay, StayNegotiation } from './types'

/**
 * The hotel's conditions email (rates, deposit) recorded with this booking's quote: once the block is secured
 * it is the one email the agency sees for the stay, and confirming the hotel is checking it.
 */
export function quoteProof(n: StayNegotiation | undefined): AttachedFile | undefined {
  return n?.steps?.includes('optionHeld') && n.quote?.evidence?.path ? n.quote.evidence : undefined
}

/** The file the agency may see for a stay: the quote's conditions email, else (older bookings) the capture shared. */
export function sharedProof(n: StayNegotiation | undefined): AttachedFile | undefined {
  const quote = quoteProof(n)
  if (quote) return quote
  const proof = n?.clientProof
  const blockAt = n?.checks?.optionHeld?.at
  // A client copy made before a newer block confirmation (e.g. after a change) no longer counts.
  const fileCurrent = !blockAt || !proof?.sharedAt || proof.sharedAt >= blockAt
  if (proof?.file?.path && fileCurrent) return proof.file
  if (proof?.shareOriginal && n?.checks?.optionHeld?.evidence?.path) return n.checks.optionHeld.evidence
  return undefined
}

export type ProofState = 'notShared' | 'awaiting' | 'ok' | 'issue'

/** The agency's answer, only while it is about the file shared now (older bookings without a quote). */
export function currentAck(r: Reservation, stayId: string): ProofAck | undefined {
  if (quoteProof(r.negotiation?.[stayId])) return undefined
  const file = sharedProof(r.negotiation?.[stayId])
  const ack = r.proofAcks?.[stayId]
  return file && ack && ack.path === file.path ? ack : undefined
}

export function proofState(r: Reservation, stayId: string): ProofState {
  const n = r.negotiation?.[stayId]
  const quote = quoteProof(n)
  if (quote) {
    // Checked by confirming (or turning down) the hotel at this quote; the D-30 automatic confirmation counts too.
    const hotelId = getStays(r).find((s) => s.id === stayId)?.hotelId
    const yes = r.hotelApprovals?.[stayId]
    if (yes && yes.hotelId === hotelId && yes.quotePath === quoteKey(n?.quote)) return 'ok'
    const no = r.hotelRejections?.[stayId]
    if (no && no.hotelId === hotelId && no.quotePath === quoteKey(n?.quote)) return 'issue'
    return 'awaiting'
  }
  if (!sharedProof(n)) return 'notShared'
  return currentAck(r, stayId)?.status ?? 'awaiting'
}

/** Stays with a hotel: each needs its confirmation shared with, and checked by, the agency. */
export function proofStays(r: Reservation): Stay[] {
  return getStays(r).filter((s) => s.hotelId)
}

/** Older bookings whose shared capture the agency checks in the review dialog (the rest it confirms with the hotel). */
export function legacyProofStays(r: Reservation): Stay[] {
  return proofStays(r).filter((s) => !quoteProof(r.negotiation?.[s.id]))
}

export function proofSummary(r: Reservation, stays: Stay[] = proofStays(r)) {
  const states = stays.map((s) => proofState(r, s.id))
  const count = (state: ProofState) => states.filter((x) => x === state).length
  return {
    total: stays.length,
    notShared: count('notShared'),
    awaiting: count('awaiting'),
    ok: count('ok'),
    issue: count('issue'),
    /** Every hotel's confirmation was checked and accepted by the agency. */
    allOk: stays.length > 0 && count('ok') === stays.length,
  }
}
