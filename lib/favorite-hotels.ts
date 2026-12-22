// "즐겨쓰는 호텔": in each city, the hotels operations use most, marked ⭐ and listed first wherever a hotel is
// picked. Use is counted from what the system knows: groups booked there (block secured or booking confirmed),
// groups the hotel answered about, and groups asked of it.
import { getStays } from './format'
import type { Inquiry } from './inquiries'
import type { Hotel, Reservation } from './types'

/** Share of a city's used hotels marked as favourites. */
export const FAVORITE_SHARE = 0.3
const WEIGHT = { booked: 5, answered: 2, asked: 1 }
const ANSWERED: Inquiry['status'][] = ['accepted', 'negotiating', 'to_release', 'released']

export function favoriteHotels(
  hotels: Pick<Hotel, 'id' | 'city'>[],
  reservations: Reservation[],
  inquiries: Pick<Inquiry, 'hotelId' | 'reservationId' | 'status'>[],
): Set<string> {
  const groups = { booked: new Map<string, Set<string>>(), answered: new Map<string, Set<string>>(), asked: new Map<string, Set<string>>() }
  const add = (kind: keyof typeof groups, hotelId: string, reservationId: string) =>
    groups[kind].set(hotelId, (groups[kind].get(hotelId) ?? new Set()).add(reservationId))
  for (const r of reservations) {
    if (r.status === 'cancelled') continue
    for (const s of getStays(r)) {
      if (!s.hotelId) continue
      const booked = r.status === 'confirmed' || r.negotiation?.[s.id]?.steps.includes('optionHeld')
      if (booked) add('booked', s.hotelId, r.id)
    }
  }
  for (const i of inquiries) {
    add('asked', i.hotelId, i.reservationId)
    if (ANSWERED.includes(i.status)) add('answered', i.hotelId, i.reservationId)
  }
  const score = (id: string) =>
    (Object.keys(WEIGHT) as (keyof typeof WEIGHT)[]).reduce((sum, k) => sum + WEIGHT[k] * (groups[k].get(id)?.size ?? 0), 0)
  const byCity = new Map<string, { id: string; score: number; booked: number }[]>()
  for (const h of hotels) {
    const s = score(h.id)
    if (s <= 0) continue
    byCity.set(h.city, [...(byCity.get(h.city) ?? []), { id: h.id, score: s, booked: groups.booked.get(h.id)?.size ?? 0 }])
  }
  const out = new Set<string>()
  for (const used of byCity.values()) {
    used.sort((a, b) => b.score - a.score || b.booked - a.booked || a.id.localeCompare(b.id))
    for (const u of used.slice(0, Math.ceil(used.length * FAVORITE_SHARE))) out.add(u.id)
  }
  return out
}
