import assert from 'node:assert/strict'
import { test } from 'node:test'
import { hotelTermsPatch, penaltyNow, releaseDaysFor, seasonFor, validSeason, validStage } from '@/lib/release-terms'
import type { Hotel } from '@/lib/types'

// The Abades Nevada Palace sheet: low season 30 days, high season, bridges and Easter 45.
const nevada = {
  releaseDays: 30,
  releaseSeasons: [
    { from: '2027-03-16', to: '2027-06-30', days: 45, label: 'Temporada alta' },
    { from: '2027-09-16', to: '2027-10-31', days: 45, label: 'Temporada alta' },
    { from: '2027-03-22', to: '2027-03-28', days: 45, label: 'Semana Santa' },
    { from: '2026-12-04', to: '2026-12-08', days: 45, label: 'Puente' },
  ],
}

test("a hotel's release follows the arrival date", () => {
  assert.equal(releaseDaysFor(nevada, '2027-01-15'), 30, 'low season: the usual release')
  assert.equal(releaseDaysFor(nevada, '2027-04-10'), 45)
  assert.equal(releaseDaysFor(nevada, '2026-12-06'), 45, 'a bridge')
  assert.equal(releaseDaysFor(nevada, '2027-06-30'), 45, 'dates are inclusive')
  assert.equal(seasonFor(nevada, '2027-03-25')?.days, 45)
  assert.equal(seasonFor(nevada, '2027-01-15'), undefined)
  assert.equal(releaseDaysFor({ releaseSeasons: [{ from: '2027-01-01', to: '2027-12-31', days: 21 }, { from: '2027-03-22', to: '2027-03-28', days: 60 }] }, '2027-03-24'), 60, 'the stricter one wins')
  assert.equal(releaseDaysFor({}, '2027-01-15'), undefined)
})

test('past the release, the penalty step that applies today', () => {
  const terms = { days: 30, stages: [{ daysBefore: 7, kind: 'percent' as const, value: 100 }, { daysBefore: 30, kind: 'percent' as const, value: 50 }] }
  const on = (iso: string) => new Date(`${iso}T09:00:00`)
  assert.deepEqual(penaltyNow(terms, '2027-02-10', on('2027-01-01')), { state: 'free', daysToRelease: 10 })
  assert.deepEqual(penaltyNow(terms, '2027-02-10', on('2027-01-20')), { state: 'penalty', stage: terms.stages[1] })
  assert.deepEqual(penaltyNow(terms, '2027-02-10', on('2027-02-05')), { state: 'penalty', stage: terms.stages[0] })
  assert.deepEqual(penaltyNow({ days: 30 }, '2027-02-10', on('2027-02-05')), { state: 'penalty', stage: undefined }, 'no steps: past release only')
})

test('rows are checked before they are saved', () => {
  assert.ok(validSeason({ from: '2027-03-16', to: '2027-06-30', days: 45 }))
  assert.ok(!validSeason({ from: '2027-06-30', to: '2027-03-16', days: 45 }))
  assert.ok(!validSeason({ from: '2027-03-16', days: 45 }))
  assert.ok(validStage({ daysBefore: 7, kind: 'percent', value: 100 }))
  assert.ok(!validStage({ daysBefore: 7, kind: 'percent', value: 150 }))
  assert.ok(!validStage({ daysBefore: 7, kind: 'nights', value: 1.5 }))
  assert.ok(validStage({ daysBefore: 3, kind: 'amount', value: 250 }))
})

test("a booking's terms keep the hotel's seasons and full sheet", () => {
  const base = { id: 'h', nameEs: 'X', city: 'Granada', stars: 4 } as Hotel
  assert.deepEqual(hotelTermsPatch(base, 30, 'Sin gastos hasta 30 días'), { releaseDays: 30, cancellationPolicy: 'Sin gastos hasta 30 días' })
  assert.equal(hotelTermsPatch({ ...base, ...nevada, cancellationPolicy: 'Release en temporada alta: 45 días…' }, 45, 'x'), null)
  assert.deepEqual(hotelTermsPatch({ ...base, releaseDays: 21, cancellationPolicy: 'hoja' }, 30, 'x'), { releaseDays: 30 })
})
