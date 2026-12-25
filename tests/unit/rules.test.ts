// Business rules that also exist in the database (supabase/migrations). Run: pnpm test:unit
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { canonicalCity, cityNeedsReview, resolveCity, suggestCities } from '@/lib/city-match'
import { legacyProofStays, proofState, proofSummary, sharedProof } from '@/lib/client-proof'
import { quoteKey, recordFiles } from '@/lib/hotel-approval'
import { byHotelName, hotelGaps, hotelInfoGaps, ibanValid, priceGaps } from '@/lib/hotel-terms'
import { cityLabel, cityOptions, dictionaries } from '@/lib/i18n'
import { buildEmail } from '@/lib/notification-email'
import { notificationTitle } from '@/lib/notifications'
import type { Hotel, Reservation } from '@/lib/types'
import { unassignedSoon } from '@/lib/assignee'

const completeHotel = {
  id: 'h1',
  nameEs: 'Hotel Uno',
  city: 'Madrid',
  stars: 4,
  address: 'Calle 1',
  phone: '+34 600 000 000',
  contacts: [{ id: 'c', name: 'Ana', email: 'ana@hotel.es', phone: '' }],
  bank: { bankName: 'Banco', holder: 'Hotel Uno SL', iban: 'ES91 2100 0418 4502 0005 1332', bic: '' },
  feeRate: 3,
  busParking: true,
  notes: '',
} as unknown as Hotel

test('IBAN: country length and check digits', () => {
  assert.equal(ibanValid('ES91 2100 0418 4502 0005 1332'), true)
  assert.equal(ibanValid('es91-2100-0418-4502-0005-1332'), true)
  assert.equal(ibanValid('ES76 2100 0418 4502 0005 1332'), false, 'wrong check digits')
  assert.equal(ibanValid('ES91 2100 0418 4502 0005'), false, 'too short for Spain')
  assert.equal(ibanValid('PT50000201231234567890154'), true)
  assert.equal(ibanValid(''), false)
})

test('hotel completeness: address, phone, contact email, bank, valid IBAN', () => {
  assert.deepEqual(hotelGaps(completeHotel), [])
  assert.deepEqual(hotelGaps({ ...completeHotel, address: ' ', phone: '' }), ['address', 'phone'])
  assert.deepEqual(hotelGaps({ ...completeHotel, contacts: [{ id: 'c', name: 'x', email: '', phone: '' }] }), ['email'])
  assert.deepEqual(hotelGaps({ ...completeHotel, bank: { ...completeHotel.bank!, iban: 'ES00 1234' } }), ['iban'])
  assert.deepEqual(hotelGaps({ ...completeHotel, bank: undefined } as unknown as Hotel), ['bank'])
})

test('hotel sheet: "정보 입력 필요" lists every empty field and goes away when all are filled', () => {
  // An imported hotel: name, city and stars only (stars guessed).
  const imported = { id: 'h', nameEs: 'X', city: 'Madrid', stars: 4, contacts: [], feeRate: 3, busParking: true, notes: '', unverified: ['stars'] } as Hotel
  assert.deepEqual(hotelInfoGaps(imported), [
    'stars', 'address', 'phone', 'email', 'bank', 'rates', 'ratesSeason', 'ratesBasis', 'payment', 'release', 'cancellation', 'cityTax', 'vat', 'foc', 'bus',
  ])
  // The price terms: without them no block is secured.
  assert.deepEqual(priceGaps(imported), ['rates', 'ratesBasis', 'cityTax', 'vat', 'foc'])
  const full: Hotel = {
    ...completeHotel,
    rates: { twin: 100 },
    ratesValidFrom: '2027-01-01',
    ratesValidTo: '2027-12-31',
    ratesIncludeBreakfast: true,
    paymentDaysBefore: 30,
    releaseDays: 0,
    cancellationPolicy: 'Sin gastos hasta 15 dias antes',
    cityTax: { amount: 0 }, // no city tax here: still counts as filled in
    ratesIncludeVat: true,
    focNone: true, // no FOC: a choice, it counts as filled in
    busAccess: 'yes',
  }
  assert.deepEqual(hotelInfoGaps(full), [])
  assert.deepEqual(priceGaps({ ...full, focNone: undefined }), ['foc'])
  assert.deepEqual(hotelInfoGaps({ ...full, unverified: ['city'] }), ['city'])
})

test('hotel pick lists: A–Z by name, accents and case ignored', () => {
  const names = ['VINCCI SALAMANCA', 'ábaco', 'Hotel 10', 'Hotel 9', 'catalonia Plaza', 'Barceló Imagine']
  assert.deepEqual(
    names.map((nameEs) => ({ nameEs })).sort(byHotelName).map((h) => h.nameEs),
    ['ábaco', 'Barceló Imagine', 'catalonia Plaza', 'Hotel 9', 'Hotel 10', 'VINCCI SALAMANCA'],
  )
})

const evidence = { name: 'hotel.png', size: 1, path: 'evidence/hotel.png' }
const clientCopy = { name: 'copy.png', size: 1, path: 'evidence/copy.png' }

function booking(extra: Partial<Reservation> = {}): Reservation {
  return {
    id: 'R1',
    agencyId: 'a',
    groupName: 'G',
    checkIn: '2027-01-10',
    checkOut: '2027-01-11',
    city: 'Madrid',
    stays: [{ id: 's1', city: 'Madrid', checkIn: '2027-01-10', checkOut: '2027-01-11', stars: 4, hotelId: 'h1' }],
    rooms: { single: 0, twin: 10, triple: 0 },
    breakfast: true,
    requestTags: [],
    requests: '',
    status: 'in_progress',
    paid: false,
    createdAt: '2026-12-01',
    ...extra,
  } as Reservation
}

test('shared hotel confirmation: client copy wins unless older than the latest block confirmation', () => {
  const held = { at: '2026-12-02T00:00:00Z', byId: 'u', byName: 'u', evidence }
  assert.equal(sharedProof({ steps: ['optionHeld'], checks: { optionHeld: held } } as never), undefined, 'private by default')
  assert.equal(
    sharedProof({ steps: [], checks: { optionHeld: held }, clientProof: { shareOriginal: true } } as never)?.path,
    evidence.path,
  )
  const fresh = { file: clientCopy, sharedAt: '2026-12-03T00:00:00Z' }
  assert.equal(sharedProof({ steps: [], checks: { optionHeld: held }, clientProof: fresh } as never)?.path, clientCopy.path)
  const stale = { file: clientCopy, sharedAt: '2026-12-01T00:00:00Z' }
  assert.equal(sharedProof({ steps: [], checks: { optionHeld: held }, clientProof: stale } as never), undefined)
})

test('agency check: counts only for the file shared now', () => {
  const negotiation = {
    s1: { steps: ['optionHeld'], checks: { optionHeld: { at: '2026-12-02', byId: 'u', byName: 'u', evidence } }, clientProof: { shareOriginal: true } },
  } as never
  const ack = { status: 'ok' as const, path: evidence.path, at: '2026-12-03', byId: 'a', byName: 'a' }
  assert.equal(proofState(booking({ negotiation }), 's1'), 'awaiting')
  assert.equal(proofSummary(booking({ negotiation, proofAcks: { s1: ack } })).allOk, true)
  assert.equal(proofState(booking({ negotiation, proofAcks: { s1: { ...ack, path: 'evidence/old.png' } } }), 's1'), 'awaiting')
  assert.equal(proofState(booking({ negotiation, proofAcks: { s1: { ...ack, status: 'issue', note: 'x' } } }), 's1'), 'issue')
  assert.equal(proofSummary(booking({ stays: [] })).allOk, false, 'nothing to check is not "all checked"')
})

test('one agency-visible email: the quote\'s conditions capture, checked by confirming the hotel', () => {
  const quoteFile = { path: 'evidence/conditions.png', name: 'conditions.png', size: 1, type: 'image/png' }
  const held = { at: '2026-12-02', byId: 'u', byName: 'u', evidence }
  const neg = (steps: string[]) =>
    ({ s1: { steps, checks: { optionHeld: held }, clientProof: { shareOriginal: true }, quote: { evidence: quoteFile, at: '2026-12-02', byId: 'u', byName: 'u' } } }) as never
  // The quote's capture wins over a capture shared before quotes existed.
  assert.equal(sharedProof((neg(['optionHeld']) as Record<string, never>).s1)?.path, quoteFile.path)
  const stays = [{ id: 's1', city: 'Madrid', checkIn: '2027-03-01', checkOut: '2027-03-02', hotelId: 'h1' }] as never
  const r = booking({ stays, negotiation: neg(['optionHeld']) })
  assert.equal(proofState(r, 's1'), 'awaiting')
  assert.deepEqual(legacyProofStays(r), [], 'checked in the hotel column, not the review dialog')
  const approval = { hotelId: 'h1', quotePath: quoteFile.path, at: '2026-12-03', byId: 'a', byName: 'a' } as never
  assert.equal(proofState(booking({ stays, negotiation: neg(['optionHeld']), hotelApprovals: { s1: approval } }), 's1'), 'ok')
  const old = { hotelId: 'h1', quotePath: 'evidence/old.png', at: '2026-12-03', byId: 'a', byName: 'a' } as never
  assert.equal(proofState(booking({ stays, negotiation: neg(['optionHeld']), hotelApprovals: { s1: old } }), 's1'), 'awaiting')
  const no = { hotelId: 'h1', quotePath: quoteFile.path, note: 'x', at: '2026-12-03', byId: 'a', byName: 'a' } as never
  assert.equal(proofState(booking({ stays, negotiation: neg(['optionHeld']), hotelRejections: { s1: no } }), 's1'), 'issue')
})

test('a quote with several screenshots: the agency answers the whole set', () => {
  const f = (path: string) => ({ name: path, size: 1, path })
  assert.equal(quoteKey({ evidence: f('a') }), 'a', 'one file: its path, as answers already given store it')
  assert.equal(quoteKey({ evidence: f('a'), extra: [f('b'), { name: 'x', size: 1 }, f('c')] }), 'a|b|c')
  assert.equal(quoteKey({ extra: [f('b')] }), undefined)
  assert.deepEqual(recordFiles({ evidence: f('a'), extra: [f('b')] }).map((x) => x.path), ['a', 'b'])
  const stays = [{ id: 's1', city: 'Madrid', checkIn: '2027-03-01', checkOut: '2027-03-02', hotelId: 'h1' }] as never
  const held = { at: '2026-12-02', byId: 'u', byName: 'u', evidence }
  const neg = (extra?: unknown[]) =>
    ({ s1: { steps: ['optionHeld'], checks: { optionHeld: held }, quote: { evidence: f('a'), extra, at: '2026-12-02', byId: 'u', byName: 'u' } } }) as never
  const approval = { hotelId: 'h1', quotePath: 'a', at: '2026-12-03', byId: 'a', byName: 'a' } as never
  assert.equal(proofState(booking({ stays, negotiation: neg(), hotelApprovals: { s1: approval } }), 's1'), 'ok')
  // A screenshot added after the answer: asked again.
  assert.equal(proofState(booking({ stays, negotiation: neg([f('b')]), hotelApprovals: { s1: approval } }), 's1'), 'awaiting')
})

test('cities: any spelling resolves to the same city; look-alikes need review', () => {
  assert.equal(resolveCity('sevilla'), resolveCity('Séville'))
  assert.equal(resolveCity('세비야'), resolveCity('Seville'))
  assert.equal(canonicalCity('  ronda  '), resolveCity('Ronda') ?? 'Ronda')
  assert.equal(canonicalCity('san sebastian de los reyes'), 'San Sebastian de los Reyes')
  assert.ok(suggestCities('Granda').length > 0)
  assert.equal(cityNeedsReview('Granda'), true)
  assert.equal(cityNeedsReview('Granada'), false)
})

test('city lists: Spanish alphabetical, Korean 가나다', () => {
  const es = cityOptions('es').map((o) => o.label)
  assert.deepEqual(es, [...es].sort((a, b) => a.localeCompare(b, 'es', { sensitivity: 'base' })))
  const ko = cityOptions('ko').map((o) => o.label)
  assert.deepEqual(ko, [...ko].sort((a, b) => a.localeCompare(b, 'ko', { sensitivity: 'base' })))
  assert.equal(cityLabel('Madrid', 'es'), 'Madrid', 'no brackets when the English spelling is the same')
})

test('notifications: every kind the database writes has a title in both languages', () => {
  const kinds = [
    'new_reservation', 'confirmed', 'cancelled', 'cancelled_by_agency', 'cancel_requested', 'cancel_rejected',
    'room_change_requested', 'room_change_done', 'change_requested', 'agency_edited', 'change_approved',
    'change_rejected', 'proof_shared', 'proof_ok', 'proof_issue', 'voucher_ready', 'assigned',
  ]
  for (const kind of kinds) {
    for (const lang of ['ko', 'es'] as const) assert.notEqual(notificationTitle(kind, dictionaries[lang]), kind, `${lang}:${kind}`)
  }
})

test('notification email: agency in Korean, operations bilingual, user text escaped', () => {
  const row = { id: 1, email: 'x@y.z', full_name: null, reservation_id: 'R1', kind: 'proof_issue', detail: { group: 'A<b>', note: '<script>' } }
  const agency = buildEmail({ ...row, role: 'client' }, 'https://app.example')
  assert.match(agency.subject, /호텔 확정 메일에 문제/)
  assert.doesNotMatch(agency.subject, /problema/)
  const ops = buildEmail({ ...row, role: 'admin' }, 'https://app.example')
  assert.match(ops.subject, /problema.*\/.*문제/)
  assert.doesNotMatch(ops.html, /<script>|A<b>/)
  assert.match(ops.html, /&lt;script&gt;/)
  for (const mail of [agency, ops]) {
    assert.doesNotMatch(mail.subject + mail.text, /R1/, 'our booking code never goes out by email')
    assert.match(mail.subject, /A<b>/, 'the group name is the reference')
  }
})

test('agency billing details: required fields, Latin letters, Korean business number check digit', async () => {
  const { billingProblems, billingStatus, krBusinessNoValid, formatBusinessNo } = await import('@/lib/agency-billing')
  assert.equal(krBusinessNoValid('123-45-67891'), true)
  assert.equal(krBusinessNoValid('123-45-67890'), false, 'wrong check digit')
  assert.equal(krBusinessNoValid('12345678'), false)
  assert.equal(formatBusinessNo('1234567891'), '123-45-67891')
  const ok = { legalName: 'TEST TRAVEL CO., LTD.', taxId: '1234567891', address: '1 Jongno, Seoul, Korea', phone: '+82 2 1234 5678', billingEmail: 'bill@test.kr' }
  assert.deepEqual(billingProblems(ok), [])
  assert.deepEqual(billingProblems({ ...ok, legalName: '테스트여행사', address: '서울 종로구' }), ['legalNameLatin', 'addressLatin'])
  assert.deepEqual(billingProblems({ ...ok, phone: '123', billingEmail: 'bill' }), ['phone', 'billingEmail'])
  assert.equal(billingStatus({}), 'missing')
  assert.equal(billingStatus({ billingPending: { ...ok, at: 'x', byId: 'u' } }), 'pending')
  assert.equal(billingStatus({ billingPending: { ...ok, at: 'x', byId: 'u', rejected: { at: 'y' } } }), 'rejected')
  assert.equal(billingStatus({ billing: ok }), 'verified')
  assert.equal(billingStatus({ billing: ok, billingPending: { ...ok, at: 'x', byId: 'u' } }), 'pending', 'an update waits for a check')
})

test('agency billing details: a Spanish company gives its CIF (or NIF/NIE), checked and labelled CIF in hotel emails', async () => {
  const { billingProblems, esTaxIdValid, normalizeTaxId, formatBusinessNo } = await import('@/lib/agency-billing')
  const { billingLines } = await import('@/lib/hotel-emails')
  assert.equal(esTaxIdValid('B56729213'), true)
  assert.equal(esTaxIdValid('B56729214'), false, 'wrong control digit')
  assert.equal(esTaxIdValid('12345678Z'), true)
  assert.equal(esTaxIdValid('X1234567L'), true)
  assert.equal(normalizeTaxId('b-5672 9213'), 'B56729213')
  assert.equal(normalizeTaxId('123-45-67891'), '1234567891')
  assert.equal(formatBusinessNo('B56729213'), 'B56729213')
  const es = { legalName: 'TON EURASIA S.L.', taxId: 'B56729213', address: 'Costanilla de los Ángeles 2, 28013 Madrid', phone: '+34 91 326 95 10', billingEmail: 'info@toneurasia.com' }
  assert.deepEqual(billingProblems(es), [])
  assert.deepEqual(billingProblems({ ...es, taxId: 'B5672921' }), ['taxId'])
  const lines = billingLines({ name: es.legalName, billing: es }).join('\n')
  assert.match(lines, /• Razón social: TON EURASIA S\.L\.\n• CIF: B56729213\n/)
  assert.doesNotMatch(lines, /Corea/)
})

test('hotel emails: on behalf of TON TOUR, fixed payment lines with the invoicing details, Outlook signature after', async () => {
  const { buildSpanishEmail, buildCancellationEmail, buildRoomChangeEmail, buildTransferEmail, buildInvoiceRequestEmail, requestSignature } = await import(
    '@/lib/hotel-emails'
  )
  const { buildInquiryEmail, buildReleaseEmail } = await import('@/lib/inquiries')
  const r = booking({ id: 'SPM-2611-108', groupName: 'TON 1001 13 ML' })
  const group = { key: 'h1', hotel: completeHotel, stays: r.stays! }
  const billing = { legalName: 'TON EURASIA', taxId: '8438702051', address: 'C/ Mayor 1\n28013 MADRID', phone: '+34 913 000 000', billingEmail: 'admin@ton.test' }
  const mails = [
    buildSpanishEmail(r, group, billing),
    buildCancellationEmail(r, group, billing),
    buildRoomChangeEmail(r, group, r.rooms, { ...r.rooms, twin: 12 }, billing),
    buildTransferEmail(r, group, booking({ id: 'SPM-2611-200', groupName: 'KCT 0108 LM' }), r.stays![0], [], billing),
    buildInquiryEmail(completeHotel as Hotel, [{ r, stay: r.stays![0] }], billing),
    buildInvoiceRequestEmail(r, group, billing),
  ]
  const fixed = 'Facturación y pago: directamente TON TOUR, como siempre.\nTarifas netas, sin comisión para Like Local.\n\nDatos de facturación de la agencia:\n• Razón social: TON EURASIA'
  for (const mail of mails) {
    const all = `${mail.subject}\n${mail.body}`
    assert.doesNotMatch(all, /SPM-/, 'our booking code never goes to a hotel')
    assert.match(mail.body, /^Estimados:\n\nDe parte de TON TOUR/, 'on behalf of TON TOUR, first line')
    assert.ok(mail.body.includes(fixed), 'fixed lines, then the invoicing details as registered')
    assert.match(mail.body, /Dirección fiscal: C\/ Mayor 1, 28013 MADRID/)
    assert.match(mail.body, /Un cordial saludo,\n\n\n$/, 'the Outlook signature follows after a gap')
    assert.doesNotMatch(all, /Marruecos|Maroc|SPAIN HOTEL DESK/, 'the body never mentions Morocco')
  }
  const [request, , , transfer] = mails
  // The invoice request asks, set apart, for an invoice without the city tax; the other emails do not.
  const invoice = mails[5]
  assert.match(invoice.subject, /\/ FACTURA$/)
  assert.match(invoice.body, /\n\n\*\*\* IMPORTANTE – FACTURA SIN TASA TURÍSTICA \*\*\*\nPor favor, emitan la factura SIN incluir la tasa turística \(city tax\)/)
  assert.doesNotMatch(request.body, /TASA TURÍSTICA/)
  assert.equal(request.subject, `${r.stays![0].city} / ${['JAN','FEB','MAR','APR','MAY','JUN','JUL','AUG','SEP','OCT','NOV','DEC'][Number(r.stays![0].checkIn.slice(5, 7)) - 1]} / ${completeHotel.nameEs} / TON 1001 13 ML`)
  assert.match(request.body, /^Estimados:\n\nDe parte de TON TOUR, les solicitamos cotización para el siguiente grupo:/)
  assert.match(request.body, /TON 1001 13 ML {5}IN: \d\d\/[A-Z][a-z]{2} {5}OUT: \d\d\/[A-Z][a-z]{2} {5}REG: (AD|SA) {5}PAX: /)
  assert.match(transfer.subject, /TON 1001 13 ML → KCT 0108 LM/)
  // Not checked yet: the two lines only, no invoicing block.
  const unchecked = buildSpanishEmail(r, group).body
  assert.doesNotMatch(unchecked, /Datos de facturación/)
  assert.match(unchecked, /sin comisión para Like Local\.\n\nUn cordial saludo,/)
  // The release note is a thank-you: closing only.
  const release = buildReleaseEmail(completeHotel as Hotel, [{ r, stay: r.stays![0] }]).body
  assert.match(release, /Un cordial saludo,\n\n\n$/)
  assert.doesNotMatch(release, /Facturación/)

  // Helpers: month, day/month, rooms, and a subject without the group when several groups share one email.
  const { dayMonth, paxLine, hotelEmailSubject } = await import('@/lib/hotel-emails')
  assert.equal(dayMonth('2027-01-27'), '27/Jan')
  assert.equal(paxLine({ single: 3, twin: 10, triple: 0 }), '10 TWN + 3 SGL')
  assert.equal(hotelEmailSubject('Valencia', '2027-01-27', 'Hotel X', ['TON 0126 26 OZR']), 'Valencia / JAN / Hotel X / TON 0126 26 OZR')
  assert.equal(hotelEmailSubject('Valencia', '2027-01-27', 'Hotel X', ['A', 'B']), 'Valencia / JAN / Hotel X')

  // The "email changed since sent" check follows the booking's facts, not the wording or the agency details.
  const sig = requestSignature(r, group)
  assert.equal(requestSignature({ ...r, rooms: { ...r.rooms } }, group), sig)
  assert.notEqual(requestSignature({ ...r, rooms: { ...r.rooms, twin: 11 } }, group), sig)
})

test('weekly status sheet: twins = guests / 2 + 2 spare; more any time, fewer only from 32 days before departure', async () => {
  const { statusSheetProposal } = await import('@/lib/pax-files')
  const block = { single: 3, twin: 15, triple: 0 }
  // 22 guests → 11 + 2 = 13 twins: far away the block is kept, from 32 days before it is reduced.
  assert.deepEqual(statusSheetProposal(block, 22, 60), { action: 'hold', needed: { single: 3, twin: 13, triple: 0 }, rooms: block, apply: false })
  assert.equal(statusSheetProposal(block, 22, 33).action, 'hold')
  assert.equal(statusSheetProposal(block, 22, 32).action, 'decrease')
  assert.deepEqual(statusSheetProposal(block, 22, 30).rooms, { single: 3, twin: 13, triple: 0 })
  // 33 guests → 17 + 2 = 19 twins: increase whenever it is.
  assert.equal(statusSheetProposal(block, 33, 120).action, 'increase')
  assert.equal(statusSheetProposal(block, 33, 120).rooms.twin, 19)
  // 26 guests → 13 + 2 = 15: nothing to do.
  assert.equal(statusSheetProposal(block, 26, 10).action, 'none')
  assert.equal(statusSheetProposal(block, 0, 10).action, 'zero')
  assert.equal(statusSheetProposal(block, 0, 10).apply, false)
  // 출확 (departure confirmed): the head count is final, so the block follows it even 41 days out.
  assert.equal(statusSheetProposal(block, 7, 41).action, 'hold')
  assert.deepEqual(statusSheetProposal(block, 7, 41, true).rooms, { single: 3, twin: 6, triple: 0 })
  assert.deepEqual(statusSheetProposal(block, 20, 38, true).rooms, { single: 3, twin: 12, triple: 0 })
  assert.equal(statusSheetProposal(block, 33, 60, true).rooms.twin, 19)
})

test('a status-sheet range pasted from Excel: with or without the header row', async () => {
  const { parsePastedStatus } = await import('@/lib/pax-files')
  const header = 'NO\t출발일\tTOUR REF NO.\t\tTOUR NAME\tIN-OUT\t항공\tPAX\t\t"보유\n좌석"\tCLIENT\tLOCAL\t출확여부\t지역\tREMARK'
  const rows = '36\t2026-10-02\t1002\t57\t스포 9일 TW\tBCN-BCN\tTW\t22\t0\t\tMD\tEURASIA\t●\tS\t하드\r\n36\t2026-10-03\t1003\t58\t스포 9일 TW\tBCN-BCN\tTW\t18\t0\t\tMD\tEURASIA\t\tS\t\r\n'
  const withHeader = parsePastedStatus(`${header}\r\n${rows}`)!
  assert.deepEqual(withHeader.rows.map((r) => [r.ref, r.pax]), [['100257', 22], ['100358', 18]])
  const bare = parsePastedStatus(rows)!
  assert.deepEqual(bare.rows.map((r) => [r.ref, r.pax]), [['100257', 22], ['100358', 18]])
  // Plain text has no colours: a ● may be black, so it is not taken as 출확, and the screen says why.
  assert.deepEqual(bare.rows.map((r) => r.confirmed), [false, false])
  assert.equal(bare.colorUnknown, true)
  assert.equal(parsePastedStatus('hello'), null)
})

test('출확 is a RED circle only: colours from the clipboard HTML of Excel and Google Sheets', async () => {
  const { parsePastedStatus, isRedColor } = await import('@/lib/pax-files')
  assert.ok(isRedColor('red') && isRedColor('#FF0000') && isRedColor('FFFF0000') && isRedColor('#C00000') && isRedColor('rgb(230, 0, 18)'))
  assert.ok(!isRedColor('black') && !isRedColor('#000000') && !isRedColor('windowtext') && !isRedColor('#FF9900') && !isRedColor(undefined))

  const line = (no: number, mmdd: string, seq: string, pax: number, mark: string) =>
    `<tr><td>${no}</td><td>2027-01-19</td><td>${mmdd}</td><td>${seq}</td><td>스포 9일 OZ</td><td>MAD-BCN</td><td>OZ</td><td>${pax}</td><td>1</td><td></td><td>MD</td><td>EURASIA</td>${mark}<td>S</td><td></td></tr>`
  // Excel: colours come from classes in a <style> block, from <font color> or from the cell's style.
  const html = `<html><head><style><!--
td {color:windowtext;}
.xl66 {color:red; font-weight:700;}
.xl67 {color:black;}
.xl68 {color:#FF0000;}
--></style></head><body><table>
${line(5, '0119', '96', 7, '<td class=xl66>●</td>')}
${line(6, '0115', '93', 20, '<td class="xl67">●</td>')}
${line(7, '0117', '25', 10, '<td><font color="#FF0000">○</font></td>')}
${line(8, '0118', '94', 15, '<td style="color:#000000">●</td>')}
${line(9, '0113', '95', 15, '<td>🔴</td>')}
${line(10, '0120', '11', 12, '<td class=xl68>O</td>')}
${line(11, '0121', '12', 12, '<td>O</td>')}
</table></body></html>`
  const text = html.replace(/<[^>]+>/g, '\t')
  const pasted = parsePastedStatus(text, html)!
  assert.equal(pasted.colorUnknown, false)
  assert.deepEqual(
    pasted.rows.map((r) => [r.ref, r.pax, r.confirmed]),
    [['011996', 7, true], ['011593', 20, false], ['011725', 10, true], ['011894', 15, false], ['011395', 15, true], ['012011', 12, true], ['012112', 12, false]],
  )

  // Google Sheets: inline styles, and a header row copied too (merged cells come as colspan).
  const gs = `<table><tr><td>NO</td><td>출발일</td><td colspan="2">TOUR REF NO.</td><td>TOUR NAME</td><td>IN-OUT</td><td>항공</td><td>PAX</td><td></td><td>보유<br>좌석</td><td>CLIENT</td><td>LOCAL</td><td>출확여부</td><td>지역</td><td>REMARK</td></tr>
${line(5, '0119', '96', 7, '<td style="color:#ff0000;font-size:10pt">●</td>')}
${line(6, '0115', '93', 20, '<td style="color:#000000;">●</td>')}</table>`
  assert.deepEqual(parsePastedStatus('', gs)!.rows.map((r) => [r.ref, r.confirmed]), [['011996', true], ['011593', false]])
})

test('groups named with the departure date only (KCT 0111 LM) are matched by date and route', async () => {
  const { matchStatusRows, parsePastedStatus } = await import('@/lib/pax-files')
  type R = import('@/lib/types').Reservation
  const booking = (id: string, groupName: string, checkIn: string) => ({ id, groupName, checkIn }) as R
  const bookings = [
    booking('A', 'TON 0119 96 OZR', '2027-01-19'),
    booking('B', 'KCT 0111 LM', '2027-01-11'),
    booking('C', 'KCT 0330 ML', '2027-03-30'),
    booking('D', 'KCT 0322 LM', '2027-03-23'),
    booking('E', 'KCT 0329 LM', '2027-03-29'),
    booking('F', 'KCT 0329 LM', '2027-03-29'),
    booking('G', 'KCT 0125 LM', '2027-01-25'),
  ]
  const tab = (cells: (string | number)[]) => cells.join('\t')
  const line = (mmdd: string, seq: string, date: string, inOut: string, pax: number, name = 'KCT 스포 9일') =>
    tab([1, date, mmdd, seq, name, inOut, 'KE', pax, 1, '', 'MD', 'EURASIA', '', 'S', ''])
  const text = [
    line('0119', '96', '2027-01-19', 'MAD-BCN', 7, 'TON 스포 9일 OZ'),
    line('0111', '97', '2027-01-11', 'LIS-MAD', 22), // KCT with a number on the sheet
    line('0330', '', '2027-03-30', 'MAD-LIS', 18), // KCT without a number
    line('0322', '12', '2027-03-22', 'LIS-MAD', 25), // hotel check-in the day after departure
    line('0329', '13', '2027-03-29', 'LIS-MAD', 20), // two KCT bookings that day: not guessed
    line('0125', '55', '2027-01-25', 'LIS-MAD', 30, 'TON 스포 10일'), // a TON line not in the system, same date
  ].join('\r\n')
  const { rows } = parsePastedStatus(text)!
  const { pairs, unmatched, ambiguous } = matchStatusRows(rows, bookings)
  assert.deepEqual(
    pairs.map((p) => [p.reservation.id, p.row.ref, p.byDate]),
    [['A', '011996', false], ['B', '011197', true], ['C', '0330', true], ['D', '032212', true]],
  )
  assert.deepEqual(ambiguous.map((r) => r.ref), ['032913'])
  assert.deepEqual(unmatched.map((r) => r.ref), ['012555'])

  // The route letters must agree: LM is LIS-MAD, not MAD-LIS.
  const wrongRoute = matchStatusRows(parsePastedStatus(line('0111', '97', '2027-01-11', 'MAD-LIS', 22))!.rows, bookings)
  assert.equal(wrongRoute.pairs.length, 0)
})

test('product link from the order file stays out of every hotel email', async () => {
  const { buildSpanishEmail, buildCancellationEmail, buildRoomChangeEmail } = await import('@/lib/hotel-emails')
  const r = booking({ id: 'SPM-2611-108', groupName: 'TON 1001 13 ML', productUrl: 'https://www.modetour.com/package/105918757' })
  const group = { key: 'h1', hotel: completeHotel, stays: r.stays! }
  for (const mail of [
    buildSpanishEmail(r, group),
    buildCancellationEmail(r, group),
    buildRoomChangeEmail(r, group, r.rooms, { ...r.rooms, twin: 12 }),
  ]) {
    assert.doesNotMatch(mail.body, /modetour|https?:\/\//)
  }
  assert.doesNotMatch(buildSpanishEmail(r, group).body, /Observaciones/, 'nothing else to note')
})

test('Outlook compose link: prefilled draft, body left out when the link would be too long', async () => {
  const { outlookCompose, OUTLOOK_COMPOSE, OUTLOOK_MAX_URL } = await import('@/lib/outlook')
  const short = outlookCompose({ to: ['a@hotel.es', ' b@hotel.es '], subject: 'Madrid / MAR / Hotel', body: 'Buenos dias,\n\nPAX: 30 & más' })
  assert.equal(short.bodyIncluded, true)
  const url = new URL(short.url)
  assert.equal(`${url.origin}${url.pathname}`, OUTLOOK_COMPOSE)
  assert.equal(url.searchParams.get('to'), 'a@hotel.es,b@hotel.es')
  assert.equal(url.searchParams.get('subject'), 'Madrid / MAR / Hotel')
  assert.equal(url.searchParams.get('body'), 'Buenos dias,\n\nPAX: 30 & más')
  const long = outlookCompose({ to: ['a@hotel.es'], subject: 'S', body: 'x'.repeat(OUTLOOK_MAX_URL) })
  assert.equal(long.bodyIncluded, false)
  assert.equal(new URL(long.url).searchParams.get('body'), null)
  assert.equal(new URL(long.url).searchParams.get('subject'), 'S')

  // Other ways of opening the draft carry the same fields.
  const draft = { to: ['a@hotel.es'], subject: 'Madrid / MAR', body: 'Hola\n& adiós' }
  const viaMailto = new URL(outlookCompose(draft, 'mailtouri').url)
  assert.equal(`${viaMailto.origin}${viaMailto.pathname}`, OUTLOOK_COMPOSE)
  const mailto = new URL(viaMailto.searchParams.get('mailtouri')!)
  assert.equal(mailto.protocol, 'mailto:')
  assert.equal(mailto.pathname, 'a@hotel.es')
  assert.equal(mailto.searchParams.get('subject'), 'Madrid / MAR')
  assert.equal(mailto.searchParams.get('body'), 'Hola\n& adiós')
  const box0 = new URL(outlookCompose(draft, 'mailbox0').url)
  assert.equal(box0.pathname, '/mail/0/deeplink/compose')
  assert.equal(box0.searchParams.get('body'), 'Hola\n& adiós')

  // The staff member's own mailbox goes along as the sign-in hint, in every way of opening.
  for (const method of ['deeplink', 'mailtouri', 'mailbox0'] as const) {
    const u = new URL(outlookCompose({ ...draft, account: 'reservas6@toneurasia.com' }, method).url)
    assert.equal(u.searchParams.get('login_hint'), 'reservas6@toneurasia.com')
  }
  assert.equal(new URL(outlookCompose(draft).url).searchParams.get('login_hint'), null)
})

test('a booking with no assignee within 30 days of check-in is urgent', () => {
  const today = new Date(2026, 11, 13)
  const r = (checkIn: string, extra: Partial<Reservation> = {}) => ({ status: 'in_progress', checkIn, ...extra }) as Reservation
  assert.equal(unassignedSoon(r('2027-01-12'), today), true)
  assert.equal(unassignedSoon(r('2027-01-13'), today), false)
  assert.equal(unassignedSoon(r('2027-01-12', { assignee: { id: 'x', name: 'X' } }), today), false)
  assert.equal(unassignedSoon(r('2027-01-12', { status: 'cancelled' }), today), false)
})

test('special dates: Easter, stays and the model answer', async () => {
  const { easterSunday, recurringDates, appliesToCity, overlapsStay, specialDatesFor, holidayRows, parseEventCandidates } =
    await import('@/lib/special-dates')
  assert.equal(easterSunday(2027), '2027-03-28')
  assert.equal(easterSunday(2026), '2026-04-05')
  const santa = recurringDates(2027).find((d) => d.sourceKey.includes('semana-santa'))!
  assert.deepEqual([santa.startDate, santa.endDate], ['2027-03-21', '2027-03-28'])

  // Regional holidays only for cities in that region; city events only for that city.
  assert.equal(appliesToCity({ country: 'ES', region: 'ES-AN', city: null }, 'Sevilla'), true)
  assert.equal(appliesToCity({ country: 'ES', region: 'ES-AN', city: null }, 'Madrid'), false)
  assert.equal(appliesToCity({ country: 'ES', region: null, city: null }, 'Lisboa'), false)
  assert.equal(appliesToCity({ country: 'ES', region: null, city: 'Sevilla' }, 'sevilla'), true)

  // The check-out day is not a night.
  assert.equal(overlapsStay({ startDate: '2027-04-25', endDate: '2027-04-25' }, '2027-04-24', '2027-04-25'), false)
  assert.equal(overlapsStay({ startDate: '2027-04-25', endDate: '2027-04-25' }, '2027-04-25', '2027-04-26'), true)

  const base = { id: 1, status: 'approved' as const, region: null, impact: 'high' as const, source: 'ai' as const, sourceUrl: null }
  const final = { ...base, sourceKey: 'a', country: 'ES', city: 'Sevilla', startDate: '2027-04-24', endDate: '2027-04-24', titleKo: '국왕컵 결승', titleEs: 'Final', kind: 'sport' as const }
  const r = { id: 'R', status: 'pending', city: 'Madrid', checkIn: '2027-04-20', checkOut: '2027-04-22', stays: [
    { id: 's1', city: 'Madrid', checkIn: '2027-04-20', checkOut: '2027-04-22' },
    { id: 's2', city: 'Sevilla', checkIn: '2027-04-23', checkOut: '2027-04-25' },
  ] } as unknown as Reservation
  assert.deepEqual(specialDatesFor(r, [final]).map((h) => h.stayId), ['s2'])
  assert.equal(specialDatesFor(r, [{ ...final, status: 'candidate' }]).length, 0)
  assert.equal(specialDatesFor({ ...r, status: 'cancelled' } as Reservation, [final]).length, 0)

  const rows = holidayRows([
    { date: '2027-02-28', localName: 'Día de Andalucía', name: '', countryCode: 'ES', global: false, counties: ['ES-AN'] },
    { date: '2027-10-12', localName: 'Fiesta Nacional', name: '', countryCode: 'ES', global: true, counties: null },
  ])
  assert.deepEqual(rows.map((d) => d.region), ['ES-AN', null])

  const text = 'Here: [{"city":"Sevilla","start":"2027-04-24","end":"2027-04-24","title_es":"Final Copa del Rey","title_ko":"국왕컵 결승","kind":"sport","impact":"high","url":"https://rfef.es"},' +
    '{"city":"Paris","start":"2027-05-01","end":"2027-05-01","title_es":"X"},' +
    '{"city":"Madrid","start":"2027-05-01","end":"2027-04-01","title_es":"Backwards"},' +
    '{"city":"Madrid","start":"2029-01-01","end":"2029-01-01","title_es":"Too far"}]'
  const found = parseEventCandidates(text, ['Sevilla', 'Madrid'], '2026-12-14', '2028-12-31')
  assert.equal(found.length, 1)
  assert.equal(found[0].impact, 'high')
  assert.equal(parseEventCandidates('no json', ['Sevilla'], '2026-12-14', '2028-12-31').length, 0)
})

test('city owners: hotel work by city, the booking by its assignee', async () => {
  const { canHandle, canHandleStay, canWork, otherOwners } = await import('@/lib/assignee')
  const yasmine = { id: 'y', name: 'Yasmine' }
  const said = { id: 's', name: 'Said' }
  const r = {
    id: 'R',
    status: 'in_progress',
    assignee: yasmine,
    stays: [
      { id: 's1', city: 'Barcelona', checkIn: '2027-05-01', checkOut: '2027-05-03', stars: 4, owner: yasmine },
      { id: 's2', city: 'Madrid', checkIn: '2027-05-03', checkOut: '2027-05-05', stars: 4, owner: said },
      { id: 's3', city: 'Roma', checkIn: '2027-05-05', checkOut: '2027-05-06', stars: 4 },
    ],
  } as unknown as Reservation
  const asSaid = { id: 's', role: 'staff' as const }
  const asYasmine = { id: 'y', role: 'staff' as const }
  assert.equal(canHandle(r, asSaid), false)
  assert.equal(canWork(r, asSaid), true)
  assert.deepEqual(r.stays!.map((s) => canHandleStay(r, s, asSaid)), [false, true, false])
  // A city nobody owns falls to the booking's assignee.
  assert.deepEqual(r.stays!.map((s) => canHandleStay(r, s, asYasmine)), [true, false, true])
  assert.equal(canWork(r, { id: 'x', role: 'admin' }), false)
  assert.equal(canHandleStay(r, r.stays![1], { id: 's', role: 'client' }), false)
  assert.deepEqual(otherOwners(r), [{ owner: said, cities: ['Madrid'] }])
})

test('hotel inquiries: a yes places the group and counts the request as sent', async () => {
  const { acceptPatch, openStays, belowStars } = await import('@/lib/inquiries')
  const h = { ...completeHotel, id: 'h1', rates: { twin: 90 } } as Hotel
  const r = {
    id: 'R', status: 'pending', groupName: 'G', agencyId: 'a', breakfast: true, requests: '',
    rooms: { single: 1, twin: 10, triple: 0 },
    stays: [{ id: 's1', city: 'Madrid', checkIn: '2027-03-10', checkOut: '2027-03-12', stars: 4 }],
  } as unknown as Reservation
  assert.equal(openStays([r]).length, 1)
  const patch = acceptPatch(r, 's1', h, (id) => (id === 'h1' ? h : undefined), { id: 'u', name: 'U' }, '2026-12-15T00:00:00Z')
  assert.equal(patch.status, 'in_progress')
  assert.equal(patch.stays?.[0].hotelId, 'h1')
  assert.deepEqual(patch.negotiation?.s1.steps, ['quoteRequested', 'quoteReceived'])
  assert.equal(patch.negotiation?.s1.rates?.twin, 90)
  assert.ok(patch.negotiation?.s1.emailSignature?.startsWith('v2:'))
  // Placed but not secured: still open, so other hotels can be asked if it only has some of the nights.
  const placed = { ...r, ...patch } as Reservation
  assert.equal(openStays([placed]).length, 1)
  const secured = { ...placed, negotiation: { s1: { ...placed.negotiation!.s1, steps: [...placed.negotiation!.s1.steps, 'optionHeld'] } } } as Reservation
  assert.equal(openStays([secured]).length, 0)
  assert.equal(belowStars({ stars: 3 }, { stars: 4 }), true)
})

test('hotel inquiries: the email is split by month of arrival, numbers running on', async () => {
  const { buildInquiryEmail } = await import('@/lib/inquiries')
  const h = { ...completeHotel, id: 'h1', nameEs: 'Hotel Uno' } as Hotel
  const item = (id: string, checkIn: string, checkOut: string) => ({
    r: { id, groupName: id, breakfast: true, requests: '', rooms: { single: 1, twin: 10, triple: 0 } } as unknown as Reservation,
    stay: { id: `${id}-s`, city: 'Madrid', checkIn, checkOut, stars: 4 },
    agency: { name: 'Agencia' },
  })
  const { subject, body } = buildInquiryEmail(h, [item('C', '2027-04-02', '2027-04-04'), item('A', '2027-03-10', '2027-03-12'), item('B', '2027-03-20', '2027-03-21')])
  assert.equal(subject, 'Madrid / MAR-APR / Hotel Uno / 3 GRUPOS')
  const marzo = body.indexOf('=== MARZO 2027 (2 grupos) ===')
  const abril = body.indexOf('=== ABRIL 2027 (1 grupo) ===')
  assert.ok(marzo > 0 && abril > marzo)
  assert.ok(body.indexOf('1. A ') > marzo && body.indexOf('2. B ') > marzo && body.indexOf('3. C ') > abril)
})

test('staff preview lets reads through and stops every write', async () => {
  const { isReadRequest, guardedFetch, setPreviewReadOnly } = await import('../../lib/preview-guard')
  const base = 'https://x.supabase.co'
  assert.equal(isReadRequest(`${base}/rest/v1/reservations?select=*`), true)
  assert.equal(isReadRequest(`${base}/rest/v1/rpc/visible_hotels`, 'POST'), true)
  assert.equal(isReadRequest(`${base}/auth/v1/token?grant_type=refresh_token`, 'POST'), true)
  assert.equal(isReadRequest(`${base}/storage/v1/object/sign/attachments/a.pdf`, 'POST'), true)
  for (const [url, method] of [
    [`${base}/rest/v1/hotel_inquiries`, 'POST'],
    [`${base}/rest/v1/reservations?id=eq.1`, 'PATCH'],
    [`${base}/rest/v1/rpc/clock_in`, 'POST'],
    [`${base}/storage/v1/object/attachments/a.pdf`, 'POST'],
    ['/api/notifications/email', 'POST'],
  ]) assert.equal(isReadRequest(url, method), false, `${method} ${url}`)

  let blocked = 0
  setPreviewReadOnly(true, () => blocked++)
  const res = await guardedFetch(`${base}/rest/v1/hotel_inquiries`, { method: 'POST' })
  assert.equal(res.status, 403)
  assert.equal(blocked, 1)
  setPreviewReadOnly(false)
})

test('a booking is final only with every hotel invoice; the counter-offer is optional', async () => {
  const { blockProgress, negotiationProgress, hasInvoice } = await import('../../lib/format')
  const file = { name: 'x.pdf', size: 1, path: 'evidence/x.pdf' }
  const rec = (path?: string) => ({ at: '2027-01-01T00:00:00Z', byId: 'u', byName: 'U', ...(path ? { evidence: { ...file, path } } : {}) })
  const base = {
    id: 'R',
    stays: [{ id: 's1', city: 'Madrid', checkIn: '2027-03-10', checkOut: '2027-03-12', stars: 4, hotelId: 'h' }],
    negotiation: { s1: { steps: ['quoteRequested', 'quoteReceived', 'optionHeld'], checks: { optionHeld: rec('evidence/b.png') } } },
  } as unknown as Reservation
  assert.equal(blockProgress(base).ready, false)
  assert.equal(hasInvoice(base, 's1'), false)
  const withInvoice = {
    ...base,
    negotiation: { s1: { steps: ['quoteRequested', 'quoteReceived', 'optionHeld', 'invoiceReceived'], checks: { optionHeld: rec('evidence/b.png'), invoiceReceived: rec('evidence/i.pdf') } } },
  } as unknown as Reservation
  assert.equal(blockProgress(withInvoice).ready, true)
  // Ticked without its file does not count.
  const noFile = { ...withInvoice, negotiation: { s1: { ...withInvoice.negotiation!.s1, checks: { optionHeld: rec('evidence/b.png'), invoiceReceived: rec() } } } } as Reservation
  assert.equal(blockProgress(noFile).ready, false)
  // An optional counter-offer adds nothing to the progress.
  const counter = { ...withInvoice, negotiation: { s1: { ...withInvoice.negotiation!.s1, steps: [...withInvoice.negotiation!.s1.steps, 'counterOffer'] } } } as Reservation
  assert.equal(negotiationProgress(counter).done, negotiationProgress(withInvoice).done)
})

test("a hotel's invoice goes when the stay moves to another hotel", async () => {
  const { assignHotelPatch } = await import('../../lib/inquiries')
  const r = {
    id: 'R',
    stays: [{ id: 's1', city: 'Madrid', checkIn: '2027-03-10', checkOut: '2027-03-12', stars: 4, hotelId: 'h1' }],
    negotiation: { s1: { steps: ['invoiceReceived'], checks: { invoiceReceived: { at: 'x', byId: 'u', byName: 'U', evidence: { name: 'i', size: 1, path: 'evidence/i.pdf' } } } } },
  } as unknown as Reservation
  const patch = assignHotelPatch(r, 's1', 'h2', () => undefined)
  assert.deepEqual(patch.negotiation?.s1.steps, [])
  assert.equal(patch.negotiation?.s1.checks?.invoiceReceived, undefined)
  // Same hotel again: kept.
  assert.deepEqual(assignHotelPatch(r, 's1', 'h1', () => undefined).negotiation?.s1.steps, ['invoiceReceived'])
})

test("another hotel starts again from step 4: the old block, its proof and what the agency saw go", async () => {
  const { assignHotelPatch } = await import('../../lib/inquiries')
  const rec = (path: string) => ({ at: 'x', byId: 'u', byName: 'U', evidence: { name: 'c', size: 1, path } })
  const r = {
    id: 'R',
    stays: [{ id: 's1', city: 'Madrid', checkIn: '2027-03-10', checkOut: '2027-03-12', stars: 4, hotelId: 'h1' }],
    negotiation: {
      s1: {
        steps: ['quoteRequested', 'quoteReceived', 'counterOffer', 'optionHeld'],
        checks: { quoteRequested: rec('a'), quoteReceived: rec('b'), counterOffer: rec('c'), optionHeld: rec('evidence/block.png') },
        clientProof: { file: { name: 'p', size: 1, path: 'p' } },
        confirmBy: '2027-02-01',
        ratesSource: 'candidate',
      },
    },
  } as unknown as Reservation
  const n = assignHotelPatch(r, 's1', 'h2', () => undefined).negotiation!.s1
  assert.deepEqual(n.steps, ['quoteRequested', 'quoteReceived'])
  assert.deepEqual(Object.keys(n.checks ?? {}), ['quoteRequested', 'quoteReceived'])
  assert.equal(n.clientProof, undefined)
  assert.equal(n.confirmBy, undefined)
  assert.equal(n.ratesSource, undefined)
  // Same hotel: nothing goes.
  assert.ok(assignHotelPatch(r, 's1', 'h1', () => undefined).negotiation!.s1.steps.includes('optionHeld'))
})

test('hotel notice: Spain and Portugal only, one email per address, sent once every hotel of it is marked', async () => {
  const { noticeGroups } = await import('@/lib/hotel-notice')
  const h = (id: string, city: string, emails: string[], notice?: { sentAt: string; sentBy: string }) =>
    ({ id, nameEs: id, city, stars: 4, contacts: emails.map((email, i) => ({ id: `${id}${i}`, name: '', email, phone: '' })), feeRate: 0, busParking: true, notes: '', notice }) as never
  const groups = noticeGroups([
    h('A', 'Lisboa', ['central@chain.pt']),
    h('B', 'Porto', ['Central@chain.pt ', 'b@b.pt']),
    h('C', 'Madrid', ['c@c.es'], { sentAt: '2026-12-15T10:00:00Z', sentBy: 'Said' }),
    h('D', 'Tanger', ['d@d.ma']),
    h('E', 'Madrid', ['not an email']),
    h('F', 'Fatima', ['grupos@lusanova.pt']),
    h('G', 'Fatima', ['g@g.pt', 'grupos@lusanova.pt']),
  ])
  assert.deepEqual(
    groups.map((g) => [g.hotels.map((x: { id: string }) => x.id), g.emails, g.shared, g.sent]),
    // G has a LUSANOVA contact: a wholesaler handles it, so it gets no email at all.
    [
      [['A'], ['central@chain.pt'], 1, false],
      [['C'], ['c@c.es'], 0, true],
      [['B'], ['central@chain.pt', 'b@b.pt'], 1, false],
    ],
  )
})

test('hotel notice months: every hotel of a group counts in its departure month; an open stay brings its city hotels of the asked stars', async () => {
  const { hotelMonths } = await import('@/lib/hotel-notice')
  const r = (id: string, status: string, stays: { id: string; checkIn: string; hotelId?: string; city?: string }[]) =>
    ({ id, status, stays: stays.map((s) => ({ city: 'Madrid', stars: 4, ...s })) }) as never
  const months = hotelMonths(
    [
      r('R1', 'in_progress', [
        { id: 's1', checkIn: '2027-01-30', hotelId: 'A' },
        { id: 's2', checkIn: '2027-01-31' },
        { id: 's5', checkIn: '2027-02-02', hotelId: 'F', city: 'Granada' },
        { id: 's6', checkIn: '2027-02-03', city: 'Sevilla' },
      ]),
      r('R2', 'cancelled', [{ id: 's3', checkIn: '2027-01-10', hotelId: 'C' }]),
      r('R3', 'pending', [{ id: 's4', checkIn: '2027-03-02', hotelId: 'A' }]),
    ],
    [{ hotelId: 'B', stayId: 's2' }, { hotelId: 'D', stayId: 's3' }, { hotelId: 'E', stayId: 'gone' }],
    [
      { id: 'M1', city: 'Madrid', stars: 4 },
      { id: 'M3', city: 'Madrid', stars: 3 },
      { id: 'S1', city: 'Sevilla', stars: 4 },
      { id: 'G1', city: 'Granada', stars: 4 },
    ],
  )
  assert.deepEqual(
    Object.fromEntries([...months].map(([k, v]) => [k, [...v].sort()])),
    { A: ['2027-01', '2027-03'], B: ['2027-01'], F: ['2027-01'], M1: ['2027-01'], S1: ['2027-01'] },
  )
})
