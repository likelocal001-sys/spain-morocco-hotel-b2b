import { daysUntil } from './format'
import type { Reservation, Role, StaffRef } from './types'

export const staffRef = (p: { id: string; fullName: string | null; email: string }): StaffRef => ({
  id: p.id,
  name: p.fullName || p.email,
})

/** Only the booking's assignee may work on it; everyone else (admins included) sees it read-only. */
export function canHandle(r: Reservation, me: { id: string; role: Role }) {
  return me.role !== 'client' && r.assignee?.id === me.id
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
