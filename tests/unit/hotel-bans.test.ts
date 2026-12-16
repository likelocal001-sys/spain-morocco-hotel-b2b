// Hotels an agency does not allow, by the brand and product code in the group name. Run: pnpm test:unit
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { banChanges, banFor, groupBrand, groupCode, parseCodes } from '@/lib/hotel-bans'

test('bans: brand and code come from the group name', () => {
  assert.equal(groupBrand('TON 0305 02 TW'), 'TON')
  assert.equal(groupCode('TON 0305 02 TW'), 'TW')
  assert.equal(groupBrand('kct 0319 LM'), 'KCT')
  assert.equal(groupCode('KCT 0319 LM'), 'LM')
  assert.equal(groupCode('TON 0305 02'), '')
  assert.equal(groupBrand('0305'), '')
})

test('bans: a ban applies to its brand only, minus the excepted codes', () => {
  const hotel = { bans: [{ brand: 'TON', except: ['TW'] }, { brand: 'KCT' }] }
  assert.ok(banFor(hotel, 'TON 0322 30 KTW'))
  assert.equal(banFor(hotel, 'TON 0322 12 TW'), undefined)
  assert.ok(banFor(hotel, 'KCT 0330 ML'))
  assert.equal(banFor({ bans: [{ brand: 'KCT' }] }, 'TON 0322 12 TW'), undefined)
  assert.equal(banFor({}, 'TON 0322 12 TW'), undefined)
  assert.equal(banFor(undefined, 'TON 0322 12 TW'), undefined)
})

test('bans: codes typed as "TON TW, ky" are read as TW and KY', () => {
  assert.deepEqual(parseCodes('TON TW, ky ; KTW', 'TON'), ['TW', 'KY', 'KTW'])
  assert.deepEqual(parseCodes('', 'TON'), [])
})

test('bans: setting, changing and lifting are recorded', () => {
  const at = '2026-12-16T10:00:00Z'
  const got = banChanges([{ brand: 'TON' }, { brand: 'KCT' }], [{ brand: 'TON', except: ['TW'] }, { brand: 'XYZ' }], at, 'Ops')
  assert.deepEqual(
    got.map((c) => `${c.brand}:${c.action}`),
    ['TON:edit', 'XYZ:ban', 'KCT:lift'],
  )
})
