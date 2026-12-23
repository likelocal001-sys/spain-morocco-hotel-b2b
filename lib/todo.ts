// Everything operations still have to do, one line per task, each with the one person whose task it is.
// Hotel work belongs to the city owner of the stay, group work to the booking's assignee; a task with nobody on
// it goes to the manager. A task leaves the list only when the system sees it done (evidence, a record).
import { openConditions } from './conditions'
import { daysUntil, getStays, unseenRevisions } from './format'
import { groupStaysByHotel } from './hotel-emails'
import { priceGaps } from './hotel-terms'
import { pendingProposal } from './proposal'
import { hasOpenRoomChange, roomDiff } from './room-change'
import { ruleDrift } from './room-rule'
import { REQUEST_HOURS, hotelTasks } from './room-work'
import type { Hotel, Reservation, RoomCounts, StaffRef, Stay } from './types'

export type TodoKind =
  | 'cancelRequest'
  | 'roomRequest'
  | 'roomReply'
  | 'ruleDrift'
  | 'revision'
  | 'proposal'
  | 'condition'
  | 'releaseTerms'
  | 'invoiceTotal'
  | 'hotelPrice'
  | 'rooming'
  | 'unassigned'

export type TodoLevel = 'overdue' | 'today' | 'later'

export interface Todo {
  key: string
  kind: TodoKind
  /** Hotel work (city owner) or group work (booking assignee). */
  scope: 'hotel' | 'group'
  r: Reservation
  hotel?: Hotel
  stay?: Stay
  /** Whose task it is; undefined: nobody, the manager's. */
  owner?: StaffRef
  due: Date
  /** Room changes: what the hotel holds and what it is asked for. */
  from?: RoomCounts
  to?: RoomCounts
  /** How many (agency edits, open conditions). */
  count?: number
}

const HOUR = 3_600_000
const DAY = 24 * HOUR
const at = (iso: string, plusHours = 0) => new Date(new Date(iso).getTime() + plusHours * HOUR)
/** A day before check-in (local midnight of the date minus `days`). */
const beforeDate = (date: string, days: number) => new Date(new Date(`${date}T00:00:00`).getTime() - days * DAY)

/** The wording key of a task: a room request reads as more or fewer rooms. */
export function todoTextKey(x: Pick<Todo, 'kind' | 'from' | 'to'>): string {
  if (x.kind !== 'roomRequest') return x.kind
  return x.from && x.to && roomDiff(x.from, x.to).some((d) => d.delta > 0) ? 'roomRequestUp' : 'roomRequestDown'
}

/** Overdue, due before the end of today, or later. */
export function todoLevel(todo: Pick<Todo, 'due'>, now = new Date()): TodoLevel {
  if (todo.due.getTime() < now.getTime()) return 'overdue'
  const end = new Date(now)
  end.setHours(23, 59, 59, 999)
  return todo.due.getTime() <= end.getTime() ? 'today' : 'later'
}

/** Groups operations still work on: not cancelled, not back yet. */
const live = (r: Reservation, now: Date) => r.status !== 'cancelled' && daysUntil(r.checkOut, now) >= 0

export function buildTodos(reservations: Reservation[], hotelById: (id?: string) => Hotel | undefined, now = new Date()): Todo[] {
  const out: Todo[] = []
  for (const r of reservations) {
    if (!live(r, now)) continue
    const stays = getStays(r)
    const groups = groupStaysByHotel(stays, hotelById).filter((g) => g.hotel)
    const ownerOf = (s: Stay[]) => s.find((x) => x.owner)?.owner
    const group = (kind: TodoKind, due: Date, extra: Partial<Todo> = {}) =>
      out.push({ key: `${r.id}:${kind}`, kind, scope: 'group', r, owner: r.assignee, due, ...extra })

    // The agency asked to cancel: the hotels must be told.
    if (r.cancelRequest?.status === 'open') group('cancelRequest', at(r.cancelRequest.requestedAt, REQUEST_HOURS.increase))

    // Room change: each hotel asked, then its answer recorded.
    if (hasOpenRoomChange(r)) {
      const c = r.roomChange!
      const tasks = new Map(hotelTasks(r, groups, now).map((x) => [x.key, x]))
      for (const g of groups) {
        const task = tasks.get(g.key)
        if (!task || task.step === 'accepted') continue
        out.push({
          key: `${r.id}:room:${g.key}`,
          kind: task.step === 'todo' ? 'roomRequest' : 'roomReply',
          scope: 'hotel',
          r,
          hotel: g.hotel,
          stay: g.stays[0],
          owner: ownerOf(g.stays),
          due: task.due ?? at(c.requestedAt),
          from: c.from,
          to: c.to,
        })
      }
    } else {
      // A change closed without being applied: the rooms still differ from the latest count.
      const drift = ruleDrift(r)
      if (drift) {
        const kind = roomDiff(r.rooms, drift.target).some((d) => d.delta > 0) ? 'increase' : 'decrease'
        group('ruleDrift', at(drift.version.at, REQUEST_HOURS[kind]), { from: r.rooms, to: drift.target })
      }
    }

    // Edits made before any hotel was contacted were applied at once: the booking already reads them, so
    // only edits to a booking already with the hotels are work.
    const unseen = unseenRevisions(r).filter((rev) => rev.status)
    if (unseen.length) group('revision', at(unseen[0].at, REQUEST_HOURS.increase), { count: unseen.length })
    const proposal = pendingProposal(r)
    if (proposal && !unseen.length) group('proposal', at(proposal.at, REQUEST_HOURS.decrease))

    const conds = openConditions(r, hotelById, stays)
    if (conds.length) {
      // Two days from the booking, and never later than a week before departure.
      const due = Math.min(at(r.createdAt, 48).getTime(), beforeDate(r.checkIn, 7).getTime())
      group('condition', new Date(due), { count: conds.length })
    }

    for (const stay of stays) {
      const hotel = hotelById(stay.hotelId)
      const n = r.negotiation?.[stay.id]
      if (!hotel || !n) continue
      const owner = stay.owner
      const hotelTodo = (kind: TodoKind, due: Date) =>
        out.push({ key: `${r.id}:${kind}:${stay.id}`, kind, scope: 'hotel', r, hotel, stay, owner, due })
      const blocked = n.steps.includes('optionHeld')
      if (blocked && !n.release && daysUntil(stay.checkOut, now) >= 0)
        hotelTodo('releaseTerms', at(n.checks?.optionHeld?.at ?? r.createdAt, 24))
      // The invoice was attached without its total being checked against the system.
      if (n.steps.includes('invoiceReceived') && n.checks?.invoiceReceived?.invoice?.total == null)
        hotelTodo('invoiceTotal', at(n.checks?.invoiceReceived?.at ?? r.createdAt, 24))
      if (blocked && priceGaps(hotel).length) hotelTodo('hotelPrice', beforeDate(stay.checkIn, 14))
    }

    // The final rooming list: asked from two weeks before, due a week before departure.
    const d = daysUntil(r.checkIn, now)
    if (!r.roomingList && !r.roomsFinal && d >= 0 && d <= 14) group('rooming', beforeDate(r.checkIn, 7))
    // Nobody on a group a month before departure: the manager's.
    if (!r.assignee && d <= 30) out.push({ key: `${r.id}:unassigned`, kind: 'unassigned', scope: 'group', r, due: beforeDate(r.checkIn, 30) })
  }
  // The nearest departure first; within a group, the earliest due.
  return out.sort((a, b) => a.r.checkIn.localeCompare(b.r.checkIn) || a.due.getTime() - b.due.getTime())
}

/** The tasks of one person; the manager also gets those with nobody on them. */
export function todosOf(todos: Todo[], me: { id: string; role: string }) {
  return todos.filter((x) => (x.owner ? x.owner.id === me.id : me.role === 'admin'))
}

export interface StaffLoad {
  owner?: StaffRef
  total: number
  overdue: number
  today: number
  oldest?: Todo
}

/** Per person (and "nobody"): how much is left, how much is late, and the longest-waiting task. */
export function staffLoads(todos: Todo[], now = new Date()): StaffLoad[] {
  const map = new Map<string, StaffLoad>()
  for (const x of todos) {
    const id = x.owner?.id ?? ''
    const load = map.get(id) ?? { owner: x.owner, total: 0, overdue: 0, today: 0 }
    load.total++
    const level = todoLevel(x, now)
    if (level === 'overdue') load.overdue++
    if (level === 'today') load.today++
    if (!load.oldest || x.due < load.oldest.due) load.oldest = x
    map.set(id, load)
  }
  return [...map.values()].sort((a, b) => b.overdue - a.overdue || b.total - a.total)
}

