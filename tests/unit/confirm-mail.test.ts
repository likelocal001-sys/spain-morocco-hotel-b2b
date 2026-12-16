// The agency's confirmation schedule (D-40 / D-32 / D-30) and the D-32 request email. Run: pnpm test:unit
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { buildConfirmMail, confirmSchedule, mailboxAllowed, pickSender } from '@/lib/confirm-mail'
import { confirmDeadline } from '@/lib/hotel-approval'
import type { Hotel, Reservation, Stay } from '@/lib/types'

const yas = { id: 'y', email: 'reservas6@toneurasia.com', name: 'Yasmine Benyahya' }
const ily = { id: 'i', email: 'reservas8@toneurasia.com', name: 'Ilyass Tamsamani' }
const sai = { id: 's', email: 'reservas7@toneurasia.com', name: 'Bouguidou Said' }
const stay = (id: string, city: string, checkIn: string, checkOut: string, owner?: { id: string; name: string }, hotelId?: string) =>
  ({ id, city, checkIn, checkOut, stars: 4, hotelId, owner }) as Stay

test('schedule: dates count back from the first check-in; January departures skip the 40-day target', () => {
  const march = confirmSchedule({ checkIn: '2027-03-08', stays: [stay('b', 'Madrid', '2027-03-10', '2027-03-11'), stay('a', 'Barcelona', '2027-03-08', '2027-03-10')] })
  assert.deepEqual(march, { departure: '2027-03-08', blockBy: '2027-01-27', requestOn: '2027-02-04', autoOn: '2027-02-06', auto: true })
  const jan = confirmSchedule({ checkIn: '2027-01-20', stays: [stay('a', 'Lisboa', '2027-01-20', '2027-01-21')] })
  assert.equal(jan.blockBy, undefined)
  assert.equal(jan.auto, true)
  // Already within 32 days when the schedule started: the agency confirms by hand.
  assert.equal(confirmSchedule({ checkIn: '2027-01-16', stays: [stay('a', 'Lisboa', '2027-01-16', '2027-01-17')] }).auto, false)
})

test('schedule: on it, the agency answers by D-30 whatever date was typed; otherwise by the typed date', () => {
  const r = {
    checkIn: '2027-03-08',
    stays: [stay('a', 'Barcelona', '2027-03-08', '2027-03-10')],
    negotiation: { a: { steps: [], confirmBy: '2027-02-20' } },
  } as unknown as Reservation
  assert.deepEqual(confirmDeadline(r, 'a'), { date: '2027-02-06', auto: true })
  const old = { ...r, checkIn: '2027-01-10', stays: [stay('a', 'Barcelona', '2027-01-10', '2027-01-12')] } as Reservation
  assert.deepEqual(confirmDeadline(old, 'a'), { date: '2027-02-20', auto: false })
})

test('sender: the staff member with most of the group stays, among the mailboxes that can send', () => {
  const stays = [
    stay('1', 'Barcelona', '2027-03-08', '2027-03-09', yas),
    stay('2', 'Granada', '2027-03-09', '2027-03-10', sai),
    stay('3', 'Sevilla', '2027-03-10', '2027-03-11', ily),
    stay('4', 'Lisboa', '2027-03-11', '2027-03-12', ily),
  ]
  const all = () => true
  assert.equal(pickSender(stays, [yas, ily, sai], all)?.id, 'i')
  // A tie goes to the owner of the earlier stay.
  assert.equal(pickSender(stays.slice(0, 2), [yas, ily, sai], all)?.id, 'y')
  // Ilyass cannot send: the next one does.
  assert.equal(pickSender(stays, [yas, ily, sai], (e) => e !== ily.email)?.id, 'y')
  assert.equal(pickSender(stays, [yas, ily, sai], () => false), undefined)
  assert.equal(mailboxAllowed('Reservas6@toneurasia.com', { MAIL_SENDER_DOMAIN: 'toneurasia.com' }), true)
  assert.equal(mailboxAllowed('x@gmail.com', { MAIL_SENDER_DOMAIN: 'toneurasia.com' }), false)
  assert.equal(mailboxAllowed('reservas7@toneurasia.com', { MAIL_SENDERS: 'reservas6@toneurasia.com, reservas8@toneurasia.com' }), false)
  assert.equal(mailboxAllowed('anyone@toneurasia.com', {}), false)
})

test('request email: hotels, rates and deposits in Korean, the D-30 date, nothing internal', () => {
  const hotels = [
    { id: 'h1', nameEs: 'Hotel Uno', stars: 4, city: 'Barcelona', feeRate: 0.12, rates: { single: 90, twin: 110 }, contacts: [] },
    { id: 'h2', nameEs: 'Hotel Dos', stars: 3, city: 'Granada', feeRate: 0.15, rates: { single: 70, twin: 80 }, contacts: [] },
  ] as unknown as Hotel[]
  const r = {
    id: 'SPM-1',
    groupName: 'TON 0308 30 TW',
    checkIn: '2027-03-08',
    rooms: { single: 2, twin: 14, triple: 0 },
    stays: [stay('1', 'Barcelona', '2027-03-08', '2027-03-10', yas, 'h1'), stay('2', 'Granada', '2027-03-10', '2027-03-11', sai, 'h2')],
    negotiation: {
      '1': { steps: ['optionHeld'], rates: { single: 120, twin: 140 }, deposit: 30, note: 'net 98 internal' },
      '2': { steps: ['optionHeld'] },
    },
  } as unknown as Reservation
  const mail = buildConfirmMail(r, hotels, yas, 'https://hotel.likelocal.co.kr')
  assert.match(mail.subject, /TON 0308 30 TW/)
  assert.match(mail.subject, /02\.06까지/)
  assert.match(mail.text, /2월 6일\(토\)에 출발과 모든 호텔이 자동으로 확정/)
  assert.match(mail.text, /Hotel Uno ★★★★ · S €120 \/ T €140 · 디파짓 30%/)
  assert.match(mail.text, /Hotel Dos ★★★ · S €70 \/ T €80 · 디파짓 없음/)
  assert.match(mail.html, /시스템에서 확인·확정하기/)
  for (const body of [mail.text, mail.html]) {
    assert.doesNotMatch(body, /0\.12|feeRate|internal|Morocco|Maroc/)
  }
})
