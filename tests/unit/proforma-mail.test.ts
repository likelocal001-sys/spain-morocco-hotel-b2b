import assert from 'node:assert/strict'
import { test } from 'node:test'
import { buildProformaMail, mailList, proformaAmount } from '../../lib/proforma-mail'

test('finance mailbox: the finance address wins, else the billing email; bad parts are dropped', () => {
  assert.deepEqual(mailList('Finance@Agency.com', 'billing@agency.com'), ['finance@agency.com'])
  assert.deepEqual(mailList(null, 'billing@agency.com'), ['billing@agency.com'])
  assert.deepEqual(mailList('', 'nope'), [])
  assert.deepEqual(mailList('a@x.com; b@y.com, a@x.com'), ['a@x.com', 'b@y.com'])
})

test('proforma email: group, hotel, amount without city tax, attachments listed', () => {
  assert.equal(proformaAmount(1655, 'porto'), '1655,00 EUR'.replace('1655', (1655).toLocaleString('es-ES')))
  const mail = buildProformaMail(
    { id: 1, hotel_name: 'Hotel <B>', group_name: 'KCT 0108', reservation_id: 'SPM-1', check_in: '2027-01-08', city: 'porto', amount: '1655', note: 'FOC 1', decided_by_name: 'AMY' },
    'https://app.test',
    ['proforma.pdf'],
    ['big.zip'],
  )
  assert.match(mail.subject, /^\[PROFORMA\] KCT 0108 · Hotel <B> · 2027-01-08 · /)
  assert.match(mail.text, /시티택스 별도/)
  assert.match(mail.text, /최종 확인: AMY/)
  assert.match(mail.text, /첨부: proforma\.pdf/)
  assert.match(mail.text, /첨부하지 못한 파일\(앱에서 확인\): big\.zip/)
  assert.match(mail.html, /Hotel &lt;B&gt;/)
  assert.doesNotMatch(mail.html, /<B>/)
})
