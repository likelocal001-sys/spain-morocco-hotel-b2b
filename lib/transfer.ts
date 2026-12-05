import { getStays, totalRooms } from './format'
import type { Hotel, Reservation, RoomCounts, RoomType, Stay } from './types'

/**
 * When a booking is cancelled, the rooms already blocked at a hotel may suit another group that
 * stays in the same city on the same dates. This finds those groups and compares them.
 */

const ROOM_TYPES: RoomType[] = ['single', 'twin', 'triple']

function nightDates(checkIn: string, checkOut: string) {
  const out: string[] = []
  const d = new Date(`${checkIn}T00:00:00Z`)
  const end = new Date(`${checkOut}T00:00:00Z`)
  while (d < end) {
    out.push(d.toISOString().slice(0, 10))
    d.setUTCDate(d.getUTCDate() + 1)
  }
  return out
}

/** Rate per room type for a stay: per-type rate, else the flat rate. */
export function stayRates(r: Reservation, stayId: string): Partial<Record<RoomType, number>> {
  const n = r.negotiation?.[stayId]
  const out: Partial<Record<RoomType, number>> = {}
  for (const k of ROOM_TYPES) {
    const v = n?.rates?.[k] ?? n?.rate
    if (v != null) out[k] = v
  }
  return out
}

/** Cost of one night for `rooms` at `rates`; undefined when a booked room type has no rate. */
export function nightlyCost(rooms: RoomCounts, rates: Partial<Record<RoomType, number>>) {
  let sum = 0
  for (const k of ROOM_TYPES) {
    if (!rooms[k]) continue
    const rate = rates[k]
    if (rate == null) return undefined
    sum += rate * rooms[k]
  }
  return sum
}

export type CandidateKind = 'open' | 'negotiating' | 'confirmed'

export interface TransferCandidate {
  reservation: Reservation
  stay: Stay
  kind: CandidateKind
  alreadyAtHotel: boolean
  /** Nights of the candidate stay that the cancelled block covers. */
  overlapNights: string[]
  /** Every night of the candidate stay is covered. */
  fullOverlap: boolean
  /** Nights of the cancelled block the candidate would not use (to release at the hotel). */
  unusedNights: string[]
  roomsFreed: number
  roomsNeeded: number
  /** Room types where the candidate needs more rooms than the cancelled block has. */
  roomShortfall: { type: RoomType; need: number; have: number }[]
  starsOk: boolean
  currentHotel?: Hotel
  /** Per night for the candidate's rooms: at the cancelled block's rates, and at its current rates. */
  costAtBlock?: number
  costCurrent?: number
  /** Positive: the cancelled block is cheaper by this much per night. */
  savingPerNight?: number
  /** The candidate's special conditions this hotel can satisfy. */
  conditionsMet: ('parador' | 'fiveStar')[]
  score: number
}

export function findTransferCandidates(
  source: Reservation,
  hotel: Hotel,
  sourceStays: Stay[],
  all: Reservation[],
  hotelById: (id?: string) => Hotel | undefined,
): TransferCandidate[] {
  const city = sourceStays[0]?.city
  const blockNights = new Map<string, Stay>()
  for (const s of sourceStays) for (const d of nightDates(s.checkIn, s.checkOut)) blockNights.set(d, s)
  const out: TransferCandidate[] = []

  for (const r of all) {
    if (r.id === source.id || r.status === 'cancelled') continue
    for (const stay of getStays(r)) {
      if (stay.city !== city) continue
      // A confirmed booking switched to this hotel (after the confirmation edit) stays listed so it can be marked as transferred.
      const alreadyAtHotel = stay.hotelId === hotel.id
      if (alreadyAtHotel && r.status !== 'confirmed') continue
      const nights = nightDates(stay.checkIn, stay.checkOut)
      const overlapNights = nights.filter((d) => blockNights.has(d))
      if (!overlapNights.length) continue

      const kind: CandidateKind = r.status === 'confirmed' ? 'confirmed' : stay.hotelId ? 'negotiating' : 'open'
      const roomShortfall = ROOM_TYPES.filter((k) => (r.rooms[k] ?? 0) > (source.rooms[k] ?? 0)).map((k) => ({
        type: k,
        need: r.rooms[k],
        have: source.rooms[k] ?? 0,
      }))
      const sourceStay = blockNights.get(overlapNights[0])!
      const costAtBlock = nightlyCost(r.rooms, stayRates(source, sourceStay.id))
      const costCurrent = stay.hotelId ? nightlyCost(r.rooms, stayRates(r, stay.id)) : undefined
      const savingPerNight = costAtBlock != null && costCurrent != null ? costCurrent - costAtBlock : undefined
      const conditionsMet = (r.specialConditions ?? [])
        .filter((c) => (!c.cities.length || c.cities.includes(city)) && ((c.kind === 'parador' && hotel.parador) || (c.kind === 'fiveStar' && hotel.stars >= 5)))
        .map((c) => c.kind as 'parador' | 'fiveStar')
      const fullOverlap = overlapNights.length === nights.length
      const starsOk = hotel.stars >= stay.stars
      const unusedNights = [...blockNights.keys()].filter((d) => !nights.includes(d))

      const score =
        (fullOverlap ? 40 : 20 * (overlapNights.length / nights.length)) +
        (roomShortfall.length ? 0 : 25) +
        (starsOk ? 15 : 0) +
        (savingPerNight != null && savingPerNight > 0 ? 10 : 0) +
        conditionsMet.length * 10 +
        (kind === 'open' ? 5 : 0)

      out.push({
        reservation: r,
        stay,
        kind,
        alreadyAtHotel,
        overlapNights,
        fullOverlap,
        unusedNights,
        roomsFreed: totalRooms(source.rooms),
        roomsNeeded: totalRooms(r.rooms),
        roomShortfall,
        starsOk,
        currentHotel: hotelById(stay.hotelId),
        costAtBlock,
        costCurrent,
        savingPerNight,
        conditionsMet,
        score,
      })
    }
  }
  return out.sort((a, b) => b.score - a.score)
}
