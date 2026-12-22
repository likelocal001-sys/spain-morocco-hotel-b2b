import { test } from 'node:test'
import assert from 'node:assert/strict'
import { noDepositGroup } from '@/lib/hotel-deposit'

test('CHECKIN group hotels take no deposit from operations', () => {
  for (const nameEs of ['CHECKIN MONTSERRAT', 'Checkin Camino de Granada', 'HTL CHECKIN URBAN NEVADA', 'Hotel Checkin Catalonia', '2 CHEKIN HOTELS', 'Check-in Madrid'])
    assert.equal(noDepositGroup({ nameEs, notes: '' }), 'CHECKIN', nameEs)
  assert.equal(noDepositGroup({ nameEs: 'DWO URBAN GRANADA', notes: 'Lista hoteles: Grupo Checkin Hotel Group' }), 'CHECKIN')
})

test('other hotels, and notes that only mention check-in times, keep the deposit', () => {
  assert.equal(noDepositGroup({ nameEs: 'Eurostars Madrid Foro', notes: 'Check-in a partir de las 14:00' }), undefined)
  assert.equal(noDepositGroup({ nameEs: 'Hotel Checkpoint', notes: '' }), undefined)
  assert.equal(noDepositGroup(undefined), undefined)
})
