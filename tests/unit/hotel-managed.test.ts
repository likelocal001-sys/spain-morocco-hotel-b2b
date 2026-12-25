// Hotels a wholesaler (HOTUSA, LUSANOVA) handles get no direct email. Run: pnpm test:unit
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { directMailBlocked, hotelMailRecipients, hotelManager, managedFromMark, managedMailMark, managerOfEmail, managerOfEmails } from '@/lib/hotel-managed'
import { noticeGroups } from '@/lib/hotel-notice'
import type { Hotel } from '@/lib/types'

const base = {
  id: 'h1',
  nameEs: 'Hotel Uno',
  city: 'Madrid',
  stars: 4,
  contacts: [{ id: 'c1', name: 'Reservas', email: ' reservas@uno.test ', phone: '' }],
  feeRate: 3,
  busParking: true,
  notes: '',
} as Hotel

test('managed: only known wholesalers block mail', () => {
  assert.equal(hotelManager(base), undefined)
  assert.equal(directMailBlocked(base), false)
  assert.deepEqual(hotelMailRecipients(base), ['reservas@uno.test'])
  const hotusa = { ...base, managedBy: 'HOTUSA' } as Hotel
  assert.equal(hotelManager(hotusa), 'HOTUSA')
  assert.equal(directMailBlocked(hotusa), true)
  assert.deepEqual(hotelMailRecipients(hotusa), [])
  assert.equal(hotelManager({ managedBy: 'OTHER' } as unknown as Hotel), undefined)
  assert.equal(hotelManager(null), undefined)
})

test('managed: held-back receipts are marked and read back', () => {
  assert.equal(managedFromMark(managedMailMark('LUSANOVA')), 'LUSANOVA')
  assert.equal(managedFromMark('reservas@uno.test'), undefined)
  assert.equal(managedFromMark('managed:OTHER'), undefined)
  assert.equal(managedFromMark(null), undefined)
})

test('managed: the Like Local notice skips wholesaler hotels', () => {
  const other = { ...base, id: 'h2', nameEs: 'Hotel Dos', managedBy: 'LUSANOVA' } as Hotel
  assert.deepEqual(
    noticeGroups([base, other]).map((g) => g.key),
    ['h1'],
  )
})

test('wholesaler domains are recognised', () => {
  assert.equal(managerOfEmail('grupos@hotusagroups.com'), 'HOTUSA')
  assert.equal(managerOfEmail('x@grupohotusa.com'), 'HOTUSA')
  assert.equal(managerOfEmail('reservas@eurostarshotels.com'), 'HOTUSA')
  assert.equal(managerOfEmail('info@exetartessos.com'), 'HOTUSA')
  assert.equal(managerOfEmail('a@hotelexecampus.com'), 'HOTUSA')
  assert.equal(managerOfEmail('grupos@lusanova.pt'), 'LUSANOVA')
  assert.equal(managerOfEmail('info@hotelmadrid.com'), undefined)
  assert.equal(managerOfEmail(''), undefined)
  assert.equal(managerOfEmails(['a@hotel.es', 'b@lusanova.pt']), 'LUSANOVA')
})

test('a hotel is blocked by its setting or by a contact address', () => {
  assert.equal(hotelManager({ managedBy: 'HOTUSA' }), 'HOTUSA')
  assert.equal(hotelManager({ contacts: [{ email: 'g@eurostarsaliados.com' }] } as never), 'HOTUSA')
  assert.equal(directMailBlocked({ contacts: [{ email: 'info@hotelmadrid.com' }] } as never), false)
})
