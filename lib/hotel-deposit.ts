import type { Hotel } from '@/lib/types'

/**
 * Hotels whose deposit the agency arranges with the hotel itself, so operations never enter one. The CHECKIN
 * group's automatic replies say "20% deposit" as to any customer; copying it into the quote confused the agency.
 * Matched on the name (CHECKIN …, "2 CHEKIN HOTELS") or the group noted on the hotel (DWO Urban Granada).
 */
const CHECKIN_NAME = /\bche(?:c)?k[\s-]?in\b/i
const CHECKIN_NOTE = /\bcheck[\s-]?in hotel group\b/i

export type NoDepositGroup = 'CHECKIN'

export function noDepositGroup(h: Pick<Hotel, 'nameEs' | 'notes'> | null | undefined): NoDepositGroup | undefined {
  if (!h) return undefined
  return CHECKIN_NAME.test(h.nameEs ?? '') || CHECKIN_NOTE.test(h.notes ?? '') ? 'CHECKIN' : undefined
}
