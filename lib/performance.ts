// Manager's view of the hotel work: hotels each staff member secured, day by day (step 4 of the negotiation,
// "block secured", with who ticked it and when), and for each month of arrival how many of the hotels to book
// are secured and confirmed by the agency. Counts follow the bookings as they are now: a block released
// later no longer counts, and a block ticked again counts on the day it was ticked again.
import { getStays } from './format'
import { approvalState } from './hotel-approval'
import type { Hotel, Reservation } from './types'

const ZONE = 'Africa/Casablanca'

/** The office's calendar day of a timestamp (YYYY-MM-DD). */
export function officeDay(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return iso.slice(0, 10)
  return new Intl.DateTimeFormat('en-CA', { timeZone: ZONE, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d)
}

/** The last `n` office days up to `today`, oldest first. */
export function lastDays(today: string, n: number): string[] {
  const base = new Date(`${today}T12:00:00Z`)
  return Array.from({ length: n }, (_, i) => {
    const d = new Date(base)
    d.setUTCDate(d.getUTCDate() - (n - 1 - i))
    return d.toISOString().slice(0, 10)
  })
}

export interface SecuredItem {
  reservationId: string
  groupName: string
  stayId: string
  city: string
  checkIn: string
  hotelId?: string
  day: string
}

export interface StaffDays {
  id: string
  name: string
  /** Day → the stays secured that day. */
  days: Record<string, SecuredItem[]>
  total: number
}

/** Stays secured (step 4) by each staff member, per office day, within `days`. Most active first. */
export function securedByStaff(reservations: Reservation[], days: string[]): StaffDays[] {
  const inRange = new Set(days)
  const staff = new Map<string, StaffDays>()
  for (const r of reservations) {
    if (r.status === 'cancelled') continue
    for (const s of getStays(r)) {
      const n = r.negotiation?.[s.id]
      const rec = n?.checks?.optionHeld
      if (!rec || !n?.steps.includes('optionHeld')) continue
      const day = officeDay(rec.at)
      if (!inRange.has(day)) continue
      const id = rec.byId || rec.byName
      const row = staff.get(id) ?? { id, name: rec.byName || '—', days: {}, total: 0 }
      ;(row.days[day] ??= []).push({ reservationId: r.id, groupName: r.groupName, stayId: s.id, city: s.city, checkIn: s.checkIn, hotelId: s.hotelId, day })
      row.total++
      staff.set(id, row)
    }
  }
  return [...staff.values()].sort((a, b) => b.total - a.total || a.name.localeCompare(b.name))
}

export interface MonthProgress {
  /** YYYY-MM of arrival at the hotel. */
  month: string
  /** Hotels to book: stays of bookings that are not cancelled. */
  total: number
  /** No hotel chosen yet. */
  unassigned: number
  /** Block secured (step 4) or the booking already confirmed. */
  secured: number
  /** Confirmed by the agency (or the whole booking confirmed). */
  approved: number
}

/** For each month of arrival: hotels to book, secured, and confirmed by the agency. */
export function monthlyProgress(reservations: Reservation[], hotelById: (id?: string) => Hotel | undefined): MonthProgress[] {
  const months = new Map<string, MonthProgress>()
  for (const r of reservations) {
    if (r.status === 'cancelled') continue
    for (const s of getStays(r)) {
      const month = s.checkIn.slice(0, 7)
      const m = months.get(month) ?? { month, total: 0, unassigned: 0, secured: 0, approved: 0 }
      m.total++
      const done = r.status === 'confirmed'
      if (!s.hotelId) m.unassigned++
      if (done || r.negotiation?.[s.id]?.steps.includes('optionHeld')) m.secured++
      if (done || approvalState(r, s, hotelById(s.hotelId)) === 'approved') m.approved++
      months.set(month, m)
    }
  }
  return [...months.values()].sort((a, b) => a.month.localeCompare(b.month))
}

export const percent = (part: number, total: number) => (total ? Math.round((part / total) * 100) : 0)
