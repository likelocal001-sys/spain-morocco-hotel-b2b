import { daysUntil } from './format'
import type { Reservation, Role, Stay, StaffRef } from './types'

export const staffRef = (p: { id: string; fullName: string | null; email: string }): StaffRef => ({
  id: p.id,
  name: p.fullName || p.email,
})

/** Only the booking's assignee may work on it; everyone else (admins included) sees it read-only. */
export function canHandle(r: Reservation, me: { id: string; role: Role }) {
  return me.role !== 'client' && r.assignee?.id === me.id
}

/**
 * Hotel work on a stay belongs to the owner of its city; a stay with no city owner falls to the
 * booking's assignee.
 */
export function canHandleStay(r: Reservation, stay: Pick<Stay, 'owner'>, me: { id: string; role: Role }) {
  if (me.role === 'client') return false
  return stay.owner ? stay.owner.id === me.id : r.assignee?.id === me.id
}

/**
 * Hotel warnings and room changes go by city only: the stay's city owner, and the manager for a city nobody
 * owns (never the booking's assignee).
 */
export function ownsCityStay(stay: Pick<Stay, 'owner'>, me: { id: string; role: Role }) {
  if (me.role === 'client') return false
  return stay.owner ? stay.owner.id === me.id : me.role === 'admin'
}

/** Whether there is anything in this booking for me: the booking itself or one of its stays. */
export function canWork(r: Reservation, me: { id: string; role: Role }) {
  return canHandle(r, me) || (r.stays ?? []).some((s) => canHandleStay(r, s, me))
}

/** The other people working on this booking's stays (city owners besides the booking's assignee). */
export function otherOwners(r: Reservation) {
  const seen = new Map<string, { owner: StaffRef; cities: string[] }>()
  for (const s of r.stays ?? []) {
    if (!s.owner || s.owner.id === r.assignee?.id) continue
    const entry = seen.get(s.owner.id) ?? { owner: s.owner, cities: [] }
    if (!entry.cities.includes(s.city)) entry.cities.push(s.city)
    seen.set(s.owner.id, entry)
  }
  return [...seen.values()]
}

export function needsAssignee(r: Reservation) {
  return r.status !== 'cancelled' && !r.assignee
}

/** A booking with no one on it this close to check-in is an emergency. */
export const UNASSIGNED_ALERT_DAYS = 30

export function unassignedSoon(r: Reservation, today = new Date()) {
  return needsAssignee(r) && daysUntil(r.checkIn, today) <= UNASSIGNED_ALERT_DAYS
}

export function assignPatch(r: Reservation, to: StaffRef, by: StaffRef, reason?: string): Partial<Reservation> {
  return {
    assignee: to,
    assigneeHistory: [
      ...(r.assigneeHistory ?? []),
      { at: new Date().toISOString(), ...(r.assignee ? { from: r.assignee } : {}), to, by, ...(reason?.trim() ? { reason: reason.trim() } : {}) },
    ],
  }
}
