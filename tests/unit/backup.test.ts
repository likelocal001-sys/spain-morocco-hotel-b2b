// Daily backups: the last 30 days and each month's first day are kept. Run: pnpm test:unit
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { expired } from '@/lib/backup'

const f = (date: string) => ({ name: `${date}.json.gz`, date })

test('backup: old daily files go, the 1st of each month stays', () => {
  const files = [f('2027-03-01'), f('2027-02-15'), f('2027-02-14'), f('2027-02-01'), f('2027-01-20')]
  // 30 days before 2027-03-16 is 2027-02-14: that one is still kept.
  assert.deepEqual(expired(files, '2027-03-16'), ['2027-01-20.json.gz'])
  assert.deepEqual(expired(files, '2027-03-17'), ['2027-02-14.json.gz', '2027-01-20.json.gz'])
  assert.deepEqual(expired([f('2027-03-10')], '2027-03-16'), [])
})
