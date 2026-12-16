// Office-only clocking: when staff are reminded, and the addresses the manager allows. Run: pnpm test:unit
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { DEFAULT_SETTINGS, attendanceReminder, deviceLabel, isMobileAgent, msUntilWorkEnd, networkFor, parseNetworks } from '@/lib/attendance'

const settings = { ...DEFAULT_SETTINGS, timezone: 'Europe/Madrid', workEnd: '18:00', workdays: [1, 2, 3, 4, 5] }
// Wednesday 16 Dec 2026, Madrid is UTC+1.
const at = (hhmm: string) => Date.parse(`2026-12-16T${hhmm}:00+01:00`)

test('attendance: remind to clock in on a workday until it is done', () => {
  assert.equal(attendanceReminder(null, settings, at('08:50')), 'in')
  assert.equal(attendanceReminder({ checkIn: null, checkOut: null, kind: 'work' }, settings, at('11:00')), 'in')
  assert.equal(attendanceReminder({ checkIn: 'x', checkOut: null, kind: 'work' }, settings, at('11:00')), null)
  assert.equal(attendanceReminder({ checkIn: null, checkOut: null, kind: 'leave' }, settings, at('11:00')), null)
  // Saturday: no reminder.
  assert.equal(attendanceReminder(null, settings, Date.parse('2026-12-19T10:00:00+01:00')), null)
})

test('attendance: remind to clock out once the day is over', () => {
  const inOnly = { checkIn: 'x', checkOut: null, kind: 'work' as const }
  assert.equal(attendanceReminder(inOnly, settings, at('17:59')), null)
  assert.equal(attendanceReminder(inOnly, settings, at('18:00')), 'out')
  assert.equal(attendanceReminder({ ...inOnly, checkOut: 'y' }, settings, at('19:00')), null)
})

test('attendance: the clock-out window is timed to the end of work exactly', () => {
  assert.equal(msUntilWorkEnd(settings, at('17:59')), 60_000)
  assert.equal(msUntilWorkEnd(settings, at('18:00')), undefined)
  assert.equal(msUntilWorkEnd(settings, at('19:00')), undefined)
})

test('attendance: office addresses typed one per line, and the range allowed from a refused address', () => {
  assert.deepEqual(parseNetworks(' 41.92.115.23\n2c0e:6042:270:148d::/64, 41.92.115.23 \n\n'), ['41.92.115.23', '2c0e:6042:270:148d::/64'])
  assert.equal(networkFor('41.92.115.216'), '41.92.115.0/24')
  assert.equal(networkFor('2c0e:6042:270:148d:e5ce:b6e:4590:7c45'), '2c0e:6042:270:148d::/64')
  assert.equal(networkFor('2c0e:6042::1'), '2c0e:6042:0:0::/64')
})

test('attendance: device names and phones', () => {
  const win = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36'
  const iphone = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Version/17.0 Mobile/15E148 Safari/604.1'
  assert.equal(deviceLabel(win), 'Windows PC · Chrome')
  assert.equal(deviceLabel(iphone), 'iPhone · Safari')
  assert.equal(isMobileAgent(iphone), true)
  assert.equal(isMobileAgent(win), false)
})
