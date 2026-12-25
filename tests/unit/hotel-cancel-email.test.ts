// Cancellation email to a hotel the team moves away from. Run: pnpm test:unit
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { buildHotelCancelEmail } from '@/lib/hotel-emails'

const r = { id: 'SPM-1', groupName: 'TON 0118 94 EKM', rooms: { single: 2, twin: 10, triple: 0 } } as never
const stay = (city: string) => ({ id: 's1', city, checkIn: '2027-01-19', checkOut: '2027-01-20', stars: 4 }) as never
const hotel = { id: 'h1', nameEs: 'Hotel Uno' } as never

test('Moroccan hotels get the email in French, with the reason the staff member wrote', () => {
  const m = buildHotelCancelEmail(r, { key: 'h1', hotel, stays: [stay('Casablanca')] }, '  Le client a changé le programme.  ', 'fr')
  assert.match(m.subject, /ANNULATION$/)
  assert.match(m.body, /^Bonjour,/)
  assert.match(m.body, /Motif : Le client a changé le programme\.\n/)
  assert.match(m.body, /arrivée 19\/01\/2027 – départ 20\/01\/2027 \(1 nuit\)/)
  assert.match(m.body, /Chambres : 12/)
  assert.doesNotMatch(m.body, /Marruecos|Maroc|Morocco/i)
})

test('Other hotels get it in Spanish', () => {
  const m = buildHotelCancelEmail(r, { key: 'h1', hotel, stays: [stay('Madrid')] }, 'El cliente cambió el circuito.', 'es')
  assert.match(m.subject, /CANCELACION$/)
  assert.match(m.body, /Motivo: El cliente cambió el circuito\./)
  assert.match(m.body, /Habitaciones: 12/)
})
