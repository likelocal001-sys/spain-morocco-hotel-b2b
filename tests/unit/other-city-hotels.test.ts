// Hotels of another city for a stay (the group sleeps elsewhere). Run: pnpm test:unit
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { listedCity, otherHotelCities } from '@/components/admin/other-city-hotels'

const h = (id: string, city: string) => ({ id, city }) as never

test('other cities in the same currency only', () => {
  const hotels = [h('a', 'Casablanca'), h('b', 'Fes'), h('c', 'Fes'), h('d', 'Madrid'), h('e', 'Tanger')]
  assert.deepEqual(otherHotelCities(hotels, 'Casablanca'), ['Fes', 'Tanger'])
  assert.deepEqual(otherHotelCities(hotels, 'Madrid'), [])
})

test('the list follows the chosen city, else the current hotel, else the stay', () => {
  assert.equal(listedCity('Casablanca', null), 'Casablanca')
  assert.equal(listedCity('Casablanca', null, h('b', 'Fes')), 'Fes')
  assert.equal(listedCity('Casablanca', 'Tanger', h('b', 'Fes')), 'Tanger')
})
