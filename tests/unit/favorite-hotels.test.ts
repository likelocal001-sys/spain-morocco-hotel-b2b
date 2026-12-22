// The ⭐ hotels: the most used 30% of each city's used hotels. Run: pnpm test:unit
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { favoriteHotels } from '@/lib/favorite-hotels'
import type { Inquiry } from '@/lib/inquiries'
import type { Reservation } from '@/lib/types'

const madrid = Array.from({ length: 10 }, (_, i) => ({ id: `m${i}`, city: 'Madrid' }))
const hotels = [...madrid, { id: 'b0', city: 'Barcelona' }, { id: 'b1', city: 'Barcelona' }, { id: 'unused', city: 'Madrid' }]
const ask = (hotelId: string, reservationId: string, status: Inquiry['status'] = 'asked') => ({ hotelId, reservationId, status })
const booked = (id: string, hotelId: string, status: Reservation['status'] = 'in_progress') =>
  ({
    id,
    status,
    stays: [{ id: `${id}-s`, city: 'Madrid', checkIn: '2027-01-01', checkOut: '2027-01-02', stars: 4, hotelId }],
    negotiation: { [`${id}-s`]: { steps: ['optionHeld'] } },
  }) as unknown as Reservation

test('favourites: per city, the top 30% of the hotels used; a booking weighs more than questions', () => {
  // Madrid: 10 hotels asked once each → 3 favourites. m9 has a booking, m8 answered twice, m7 was asked about 2 groups.
  const inquiries = [
    ...madrid.map((h) => ask(h.id, 'R0')),
    ask('m8', 'R1', 'accepted'),
    ask('m8', 'R2', 'negotiating'),
    ask('m7', 'R3'),
    ask('b0', 'R0'),
  ]
  const fav = favoriteHotels(hotels, [booked('R9', 'm9')], inquiries)
  assert.deepEqual([...fav].filter((id) => id.startsWith('m')).sort(), ['m7', 'm8', 'm9'])
  // Barcelona: one hotel used → it is the favourite; a hotel nobody used never is.
  assert.ok(fav.has('b0'))
  assert.ok(!fav.has('b1') && !fav.has('unused'))
})

test('favourites: a cancelled booking does not count', () => {
  const fav = favoriteHotels(hotels, [booked('R9', 'm9', 'cancelled')], [ask('m1', 'R1')])
  assert.deepEqual([...fav], ['m1'])
})
