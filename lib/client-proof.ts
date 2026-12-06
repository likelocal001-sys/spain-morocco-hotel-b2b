import { getStays } from './format'
import type { AttachedFile, ProofAck, Reservation, Stay, StayNegotiation } from './types'

/** The file the agency may see for a stay: the client-safe capture, or the internal one when shared. */
export function sharedProof(n: StayNegotiation | undefined): AttachedFile | undefined {
  const proof = n?.clientProof
  const blockAt = n?.checks?.optionHeld?.at
  // A client copy made before a newer block confirmation (e.g. after a change) no longer counts.
  const fileCurrent = !blockAt || !proof?.sharedAt || proof.sharedAt >= blockAt
  if (proof?.file?.path && fileCurrent) return proof.file
  if (proof?.shareOriginal && n?.checks?.optionHeld?.evidence?.path) return n.checks.optionHeld.evidence
  return undefined
}

export type ProofState = 'notShared' | 'awaiting' | 'ok' | 'issue'

/** The agency's answer, only while it is about the file shared now. */
export function currentAck(r: Reservation, stayId: string): ProofAck | undefined {
  const file = sharedProof(r.negotiation?.[stayId])
  const ack = r.proofAcks?.[stayId]
  return file && ack && ack.path === file.path ? ack : undefined
}

export function proofState(r: Reservation, stayId: string): ProofState {
  if (!sharedProof(r.negotiation?.[stayId])) return 'notShared'
  return currentAck(r, stayId)?.status ?? 'awaiting'
}

/** Stays with a hotel: each needs its confirmation shared with, and checked by, the agency. */
export function proofStays(r: Reservation): Stay[] {
  return getStays(r).filter((s) => s.hotelId)
}

export function proofSummary(r: Reservation) {
  const stays = proofStays(r)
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
