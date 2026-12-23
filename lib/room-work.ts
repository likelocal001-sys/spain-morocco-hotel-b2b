import { daysUntil } from './format'
import { hasOpenRoomChange, roomDiff } from './room-change'
import type { HotelGroup } from './hotel-emails'
import type { Reservation, RoomWorkHotel } from './types'

/** Within this many days of departure a room change is urgent: it cannot be closed until it is handled. */
export const URGENT_ROOM_DAYS = 30
/** More rooms are asked of the hotel the same working day; fewer within a day. */
export const REQUEST_HOURS = { increase: 8, decrease: 24 } as const
/** A hotel that has not answered a day after the request is chased. */
export const REPLY_HOURS = 24
/** The final rooming list is expected a week before departure. */
export const ROOMING_DAYS = 7

const HOUR = 3_600_000

/** 'increase' when any room type grows (the group may have nowhere to sleep), otherwise 'decrease'. */
export function roomChangeKind(r: Reservation): 'increase' | 'decrease' {
  const c = r.roomChange
  return c && roomDiff(c.from, c.to).some((d) => d.delta > 0) ? 'increase' : 'decrease'
}

/** The work done for the open change (a newer change starts with nothing done). */
export function workOf(r: Reservation): Record<string, RoomWorkHotel> {
  const c = r.roomChange
  return c && r.roomWork?.changeAt === c.requestedAt ? r.roomWork.hotels : {}
}

export type HotelStep = 'todo' | 'requested' | 'accepted' | 'declined'

export function hotelStep(r: Reservation, key: string): HotelStep {
  const w = workOf(r)[key]
  if (w?.reply) return w.reply.result
  // Changes handled before the request/answer steps existed: the hotel's confirmation was attached directly.
  if (r.roomChange?.hotelUpdated?.[key] && r.roomChange.hotelEvidence?.[key]?.evidence) return 'accepted'
  return w?.requested ? 'requested' : 'todo'
}

export interface HotelTask {
  key: string
  step: HotelStep
  /** When the next action is due: the request (todo) or the hotel's answer (requested). */
  due?: Date
  overdue: boolean
}

export function hotelTasks(r: Reservation, groups: HotelGroup[], now = new Date()): HotelTask[] {
  const c = r.roomChange
  if (!c || !hasOpenRoomChange(r)) return []
  return groups.map((g) => {
    const step = hotelStep(r, g.key)
    const due =
      step === 'todo'
        ? new Date(new Date(c.requestedAt).getTime() + REQUEST_HOURS[roomChangeKind(r)] * HOUR)
        : step === 'requested'
          ? new Date(new Date(workOf(r)[g.key]!.requested!.at).getTime() + REPLY_HOURS * HOUR)
          : undefined
    return { key: g.key, step, due, overdue: Boolean(due && due.getTime() < now.getTime()) }
  })
}

/** An open room change within 30 days of departure. */
export function isUrgentRoomChange(r: Reservation, today = new Date()) {
  return hasOpenRoomChange(r) && daysUntil(r.checkIn, today) <= URGENT_ROOM_DAYS
}

/** Every hotel accepted the change: it can be applied. A hotel that refused needs another hotel first. */
export function allHotelsAccepted(r: Reservation, groups: HotelGroup[]) {
  return groups.length > 0 && groups.every((g) => hotelStep(r, g.key) === 'accepted')
}

/** Departure within a week and no rooming list yet. */
export function roomingMissing(r: Reservation, today = new Date()) {
  if (r.status === 'cancelled' || r.roomingList || r.roomsFinal) return false
  const d = daysUntil(r.checkIn, today)
  return d >= 0 && d <= ROOMING_DAYS
}
