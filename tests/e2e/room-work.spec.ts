import { expect, test } from '@playwright/test'
import { USERS } from './fixtures.mjs'
import { MOCK, mock, resetMock, signIn } from './helpers'

// A room change within 30 days of departure stops the person in charge until each hotel is asked and answers;
// the hotel's answer carries its release terms, and a penalty reaches the agency at once.
test.beforeEach(async () => {
  await resetMock()
})

const state = async () => (await fetch(`${MOCK}/__state`)).json()
const iso = (days: number) => {
  const d = new Date()
  d.setDate(d.getDate() + days)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
const png = (name: string) => ({ name, mimeType: 'image/png', buffer: Buffer.from('89504e47', 'hex') })

test('an urgent room change cannot be skipped; the hotel answer with a penalty reaches the agency', async ({ browser }) => {
  const said = { id: USERS.staff.id, name: 'Said' }
  const proof = { at: '2026-12-02T10:00:00Z', byId: said.id, byName: 'Said', evidence: { name: 'bloqueo.png', size: 3, path: 'evidence/b.png' } }
  await mock('/__edit', {
    id: 'E2E-2',
    patch: {
      groupName: 'KCT 0108 LM',
      status: 'in_progress',
      checkIn: iso(16),
      checkOut: iso(18),
      assignee: said,
      rooms: { single: 3, twin: 10, triple: 0 },
      stays: [{ id: 'E2E-2-s1', city: 'Madrid', checkIn: iso(16), checkOut: iso(18), stars: 4, hotelId: 'h-e2e', owner: said }],
      negotiation: { 'E2E-2-s1': { steps: ['optionHeld'], checks: { optionHeld: proof }, release: { days: 21, policy: '21 días', at: proof.at, byName: 'Said' } } },
      // Asked for ten hours ago: more rooms are asked the same working day, so it is already late.
      roomChange: {
        status: 'open',
        requestedAt: new Date(Date.now() - 10 * 3_600_000).toISOString(),
        requestedBy: 'agency',
        source: 'status',
        from: { single: 3, twin: 10, triple: 0 },
        to: { single: 3, twin: 14, triple: 0 },
        pax: 24,
        hotelUpdated: {},
      },
    },
  })

  // The manager sees who is late on the task list.
  const managerCtx = await browser.newContext({ deviceScaleFactor: 1 })
  await signIn(managerCtx, 'admin')
  await managerCtx.addInitScript(() => sessionStorage.setItem('ops-tab', 'todo'))
  const manager = await managerCtx.newPage()
  await manager.goto('/')
  await expect(manager.getByRole('alert').filter({ hasText: '기한 지난 일' })).toContainText('Said')
  await managerCtx.close()

  // The city owner finds it first on the task list (no pop-up in the way) and opens the work from it.
  const staffCtx = await browser.newContext({ deviceScaleFactor: 1 })
  await signIn(staffCtx, 'staff')
  await staffCtx.addInitScript(() => sessionStorage.setItem('ops-tab', 'todo'))
  const page = await staffCtx.newPage()
  await page.goto('/')
  await later(page)
  await expect(page.getByRole('dialog', { name: /객실 변경 \d+건/ })).toHaveCount(0)
  const task = page.getByRole('region', { name: /^내 할 일/ }).getByRole('listitem').filter({ hasText: 'KCT 0108 LM' })
  await expect(task).toContainText('증실 메일 보내기')
  await task.getByRole('button', { name: '변경 메일 쓰기' }).click()

  // 1. The change email, with the sent email attached.
  const dialog = page.getByRole('dialog', { name: /객실 수량 변경/ })
  await expect(dialog).toContainText('1. 호텔에 요청 전')
  const chooser = page.waitForEvent('filechooser')
  await dialog.getByRole('checkbox', { name: /호텔에 변경 요청 보냄/ }).click()
  await (await chooser).setFiles(png('enviado.png'))
  await expect(dialog).toContainText('2. 호텔 회신 대기')

  // 2. The hotel's answer: its email, the release terms written in it, and a penalty.
  await dialog.getByRole('button', { name: '2. 호텔 회신 입력' }).click()
  const reply = page.getByRole('dialog', { name: '호텔 회신 입력' })
  await reply.getByRole('button', { name: '회신 저장' }).click()
  await expect(reply.getByRole('alert')).toContainText('릴리스 기한·취소 규정')
  await reply.getByRole('radio', { name: '호텔 수락' }).click()
  const replyChooser = page.waitForEvent('filechooser')
  await reply.getByRole('checkbox', { name: /호텔 회신 메일/ }).click()
  await (await replyChooser).setFiles(png('respuesta.png'))
  await reply.getByLabel('릴리스 기한', { exact: true }).fill('14')
  // The hotel's saved terms are shown with the email to compare; nothing to type when they are the same.
  await expect(reply.getByText('Sin gastos hasta 15 dias antes')).toBeVisible()
  await expect(reply.getByRole('button', { name: '메일 열기' })).toBeVisible()
  await expect(reply.getByLabel('취소 · 위약금 규정', { exact: true })).toHaveCount(0)
  await reply.screenshot({ path: 'test-results/terms-saved.png' })
  await reply.getByRole('button', { name: '회신 저장' }).click()
  await expect(reply.getByRole('checkbox', { name: /위 규정과 같음을 확인/ })).toHaveAttribute('aria-invalid', 'true')
  await reply.getByRole('checkbox', { name: /위 규정과 같음을 확인/ }).click()
  await reply.getByRole('checkbox', { name: '위약금 발생' }).click()
  await reply.getByLabel(/위약금 금액/).fill('320')
  await reply.getByLabel('위약금 사유').fill('추가 4실 요금 인상분')
  await reply.getByRole('button', { name: '회신 저장' }).click()
  await expect(reply).toBeHidden()
  // The only hotel said yes: the change is done by itself, no button to press.
  await expect(dialog).toBeHidden()
  await expect
    .poll(async () => (await state()).reservations.find((r: { id: string }) => r.id === 'E2E-2').data)
    .toMatchObject({ rooms: { single: 3, twin: 14, triple: 0 } })
  expect((await state()).reservations.find((r: { id: string }) => r.id === 'E2E-2').data.roomChange).toBeUndefined()
  expect((await state()).reservations.find((r: { id: string }) => r.id === 'E2E-2').data.negotiation['E2E-2-s1'].release).toMatchObject({ days: 14 })

  await expect
    .poll(async () => (await state()).reservations.find((r: { id: string }) => r.id === 'E2E-2').data.penalties?.[0])
    .toMatchObject({ amount: 320, currency: 'EUR', hotelId: 'h-e2e', reason: '추가 4실 요금 인상분' })
  expect(JSON.stringify((await state()).reservations.find((r: { id: string }) => r.id === 'E2E-2').data.roomWork)).toContain('Sin gastos hasta 15 dias antes')
  const hotel = (await state()).hotels.find((h: { id: string }) => h.id === 'h-e2e').data
  // The hotel's usual release follows the email; its own terms sheet is kept.
  expect(hotel).toMatchObject({ releaseDays: 14, cancellationPolicy: 'Sin gastos hasta 15 dias antes' })

  await staffCtx.close()

  // The agency is told at once, sees the penalty on its booking, and never operations' work.
  const agencyCtx = await browser.newContext({ deviceScaleFactor: 1 })
  await signIn(agencyCtx, 'agency')
  const agency = await agencyCtx.newPage()
  const loaded = agency.waitForResponse((r) => r.url().includes('visible_reservations'))
  await agency.goto('/')
  expect(JSON.stringify(await (await loaded).json())).not.toContain('roomWork')
  await expect(agency.getByRole('alertdialog').filter({ hasText: '호텔 위약금 1건' })).toContainText('추가 4실 요금 인상분')
  await expect(agency.getByRole('row').filter({ hasText: 'KCT 0108 LM' })).toContainText(/호텔 위약금 · Hotel Prueba \(마드리드\) · €320/)
  await agencyCtx.close()
})

test("a Moroccan hotel's penalty is the manager's alone", async ({ browser }) => {
  const s = await state()
  const row = s.reservations.find((r: { id: string }) => r.id === 'E2E-2')
  await mock('/__edit', {
    id: 'E2E-2',
    patch: {
      stays: [...row.data.stays, { id: 'E2E-2-ma', city: 'Tanger', checkIn: '2027-03-12', checkOut: '2027-03-13', stars: 4, hotelId: 'h-e2e' }],
    },
  })
  // Recorded by operations: the agency's copy never has it.
  await mock('/__edit', {
    id: 'E2E-2',
    patch: { penalties: [{ id: 'pm', at: '2026-12-23T10:00:00Z', byName: 'Said', hotelId: 'h-e2e', hotelName: 'Riad', city: 'Tanger', stayIds: ['E2E-2-ma'], amount: 900, currency: 'MAD', reason: 'release' }] },
  })
  const agencyCtx = await browser.newContext({ deviceScaleFactor: 1 })
  await signIn(agencyCtx, 'agency')
  const agency = await agencyCtx.newPage()
  const loaded = agency.waitForResponse((r) => r.url().includes('visible_reservations'))
  await agency.goto('/')
  const body = JSON.stringify(await (await loaded).json())
  expect(body).not.toContain('Riad')
  expect(body).not.toContain('900')
  await agencyCtx.close()
})

test('a block secured without release terms asks its owner to type them from the hotel email', async ({ browser }) => {
  const said = { id: USERS.staff.id, name: 'Said' }
  const before = await state()
  const hotelBefore = before.hotels.find((h: { id: string }) => h.id === 'h-e2e').data
  await mock('/__set', {
    hotels: before.hotels.map((h: { id: string; data: object }) =>
      h.id === 'h-e2e' ? { ...h, data: { ...h.data, releaseSeasons: [{ from: '2027-03-01', to: '2027-03-31', days: 45, label: 'Semana Santa' }] } } : h,
    ),
  })
  const proof = { at: '2026-12-02T10:00:00Z', byId: said.id, byName: 'Said', evidence: { name: 'bloqueo.png', size: 3, path: 'evidence/b.png' } }
  await mock('/__edit', {
    id: 'E2E-3',
    patch: {
      status: 'in_progress',
      stays: [{ id: 'E2E-3-s1', city: 'Madrid', checkIn: '2027-03-10', checkOut: '2027-03-12', stars: 4, hotelId: 'h-e2e', owner: said }],
      negotiation: { 'E2E-3-s1': { steps: ['quoteRequested', 'optionHeld'], checks: { optionHeld: proof } } },
    },
  })
  const ctx = await browser.newContext({ deviceScaleFactor: 1 })
  await signIn(ctx, 'staff')
  const page = await ctx.newPage()
  await page.goto('/')
  await later(page)
  // On the owner's task list; its button opens the form with the hotel's email next to it.
  await page.getByRole('tab', { name: /^내 할 일/ }).click()
  const banner = page.getByRole('region', { name: /^내 할 일/ }).getByRole('listitem').filter({ hasText: '릴리스·취소 규정 입력' })
  await expect(banner).toContainText('Conflict Group')
  await banner.getByRole('button', { name: '조건 입력' }).click()
  const dialog = page.getByRole('dialog', { name: /릴리스 기한 · 취소 규정/ })
  await expect(dialog.getByRole('button', { name: '이 구간의 호텔 메일' })).toBeVisible()
  await dialog.getByRole('button', { name: '저장' }).click()
  await expect(dialog).toBeVisible()
  // The hotel's season table gives this arrival's release: filled in, to check against the email.
  const days = dialog.getByLabel('릴리스 기한', { exact: true })
  await expect(days).toHaveValue('45')
  await expect(dialog).toContainText('호텔 기간표 기준 D-45 (Semana Santa)')
  // Penalties step by step; the wording pasted whole, however long.
  await dialog.getByRole('button', { name: '위약금 단계 추가' }).click()
  await dialog.getByLabel('1단계 며칠 전').fill('7')
  await dialog.getByLabel('1단계 위약금').fill('100')
  const sheet = `Release en temporada alta, Puentes y Semana Santa: 45 días\n${'Condiciones de cancelación del grupo. '.repeat(30)}`
  await dialog.getByRole('button', { name: /이 메일은 규정이 다름/ }).click()
  await dialog.getByLabel('취소 · 위약금 규정', { exact: true }).fill(sheet)
  await dialog.getByRole('button', { name: '저장', exact: true }).click()
  await expect(banner).toBeHidden()
  await expect
    .poll(async () => (await state()).reservations.find((r: { id: string }) => r.id === 'E2E-3').data.negotiation['E2E-3-s1'].release)
    .toMatchObject({ days: 45, policy: sheet.trim(), stages: [{ daysBefore: 7, kind: 'percent', value: 100 }], byName: 'Said' })
  // The hotel keeps its usual release (the 45 is a season's) and its own sheet.
  expect((await state()).hotels.find((h: { id: string }) => h.id === 'h-e2e').data.releaseDays).toBe(hotelBefore.releaseDays)
  await ctx.close()
})

test("each person's warning closes once their own hotels are done, whatever others still have to do", async ({ browser }) => {
  const said = { id: USERS.staff.id, name: 'Said' }
  const other = { id: '55555555-5555-4555-8555-555555555555', name: 'Yasmine' }
  const s = await state()
  await mock('/__set', {
    hotels: [...s.hotels, { id: 'h-bcn', data: { ...s.hotels[0].data, id: 'h-bcn', nameEs: 'Hotel Barcelona', city: 'Barcelona' }, version: 0, updated_at: '2026-11-01T00:00:00Z' }],
  })
  const work = { steps: ['optionHeld'], release: { days: 21, policy: '21 días', at: '2026-12-02T10:00:00Z', byName: 'Said' } }
  await mock('/__edit', {
    id: 'E2E-2',
    patch: {
      status: 'in_progress',
      checkIn: iso(16),
      checkOut: iso(18),
      rooms: { single: 3, twin: 10, triple: 0 },
      stays: [
        { id: 'E2E-2-s1', city: 'Madrid', checkIn: iso(16), checkOut: iso(17), stars: 4, hotelId: 'h-e2e', owner: said },
        { id: 'E2E-2-s2', city: 'Barcelona', checkIn: iso(17), checkOut: iso(18), stars: 4, hotelId: 'h-bcn', owner: other },
      ],
      negotiation: { 'E2E-2-s1': work, 'E2E-2-s2': work },
      roomChange: { status: 'open', requestedAt: new Date(Date.now() - 3_600_000).toISOString(), requestedBy: 'agency', source: 'status', from: { single: 3, twin: 10, triple: 0 }, to: { single: 3, twin: 14, triple: 0 }, hotelUpdated: {} },
    },
  })
  const ctx = await browser.newContext({ deviceScaleFactor: 1 })
  await signIn(ctx, 'staff')
  const page = await ctx.newPage()
  await page.goto('/')
  await later(page)
  await page.getByRole('tab', { name: /^내 할 일/ }).click()
  const list = page.getByRole('region', { name: /^내 할 일/ })
  // Only Said's hotel is on Said's list.
  const task = list.getByRole('listitem').filter({ hasText: '증실 메일 보내기' })
  await expect(task).toContainText('Hotel Prueba')
  await expect(list).not.toContainText('Hotel Barcelona')
  await task.getByRole('button', { name: '변경 메일 쓰기' }).click()
  const dialog = page.getByRole('dialog', { name: /객실 수량 변경/ })
  const chooser = page.waitForEvent('filechooser')
  await dialog.getByRole('listitem').filter({ hasText: 'Hotel Prueba' }).getByRole('checkbox', { name: /호텔에 변경 요청 보냄/ }).click()
  await (await chooser).setFiles(png('enviado.png'))
  await expect(dialog.getByRole('listitem').filter({ hasText: 'Hotel Prueba' })).toContainText('2. 호텔 회신 대기')
  // Said's part is done: told so, with who still has to act, and the window closes; dropping the whole
  // request is the manager's only.
  await expect(dialog.getByRole('status')).toContainText('남은 호텔: Hotel Barcelona (Yasmine)')
  await expect(dialog.getByRole('button', { name: '요청 닫기' })).toHaveCount(0)
  await dialog.getByRole('button', { name: '창 닫기' }).click()
  // Yasmine's Barcelona hotel is still to do, but Said's task is now the hotel's answer.
  await expect(list.getByRole('listitem').filter({ hasText: '증실 메일 보내기' })).toHaveCount(0)
  await expect(list.getByRole('listitem').filter({ hasText: '호텔 회신 기록' })).toContainText('Hotel Prueba')
  await ctx.close()
})

test('a room change closed unapplied is flagged until reopened; closing it needs a reason', async ({ browser }) => {
  const proof = { at: '2026-12-02T10:00:00Z', byId: USERS.staff.id, byName: 'Said', evidence: { name: 'bloqueo.png', size: 3, path: 'evidence/b.png' } }
  // 20 guests: 12 twins by the rule, but the booking still holds 15 (the change was closed).
  await mock('/__edit', {
    id: 'E2E-2',
    patch: {
      status: 'in_progress',
      checkIn: '2027-03-10',
      checkOut: '2027-03-12',
      pax: 20,
      rooms: { single: 3, twin: 15, triple: 0 },
      stays: [{ id: 'E2E-2-s1', city: 'Madrid', checkIn: '2027-03-10', checkOut: '2027-03-12', stars: 4, hotelId: 'h-e2e' }],
      negotiation: { 'E2E-2-s1': { steps: ['optionHeld'], checks: { optionHeld: proof }, release: { days: 21, policy: '21 días', at: proof.at, byName: 'Said' } } },
      roomHistory: [{ at: '2026-12-23T11:52:10.631Z', source: 'status', pax: 20, rooms: { single: 3, twin: 12, triple: 0 }, fileName: '붙여넣은 모객현황표' }],
    },
  })
  const ctx = await browser.newContext({ deviceScaleFactor: 1 })
  await signIn(ctx, 'admin')
  const page = await ctx.newPage()
  await page.goto('/')
  const row = page.getByRole('row').filter({ hasText: 'E2E-2' })
  // Operations read the rooms as 3S / 15D, at the group and at each booked hotel.
  await expect(row.getByText('3S / 15D').first()).toBeVisible()
  await expect(row.getByTitle('이 호텔에 예약된 객실')).toHaveText('3S / 15D')
  const alert = row.getByRole('alert').filter({ hasText: '규칙과 다름' })
  await expect(alert).toContainText('규칙 객실 3S / 12D · 지금 예약 3S / 15D')
  await alert.getByRole('button', { name: '변경 요청 다시 열기' }).click()
  // Reopened, it is a room change like any other.
  await expect(alert).toBeHidden()
  await expect(row.getByTitle('이 호텔에 예약된 객실')).toHaveText('3S / 15D → 3S / 12D 요청 중')
  await expect
    .poll(async () => (await state()).reservations.find((r: { id: string }) => r.id === 'E2E-2').data.roomChange)
    .toMatchObject({ status: 'open', from: { twin: 15 }, to: { twin: 12 } })

  // The manager may close it unapplied, only with a reason; then it is settled, not flagged.
  // Nobody owns the city: the change is on the manager's task list, which opens it.
  await page.getByRole('tab', { name: /^내 할 일/ }).click()
  await page.getByRole('region', { name: /할 일/ }).getByRole('listitem').filter({ hasText: 'Claim Group' }).getByRole('button', { name: '변경 메일 쓰기' }).click()
  const dialog = page.getByRole('dialog', { name: /객실 수량 변경/ })
  await dialog.getByRole('button', { name: '내가 담당하기' }).click()
  await dialog.getByRole('button', { name: '요청 닫기' }).click()
  await expect(dialog.getByRole('button', { name: '적용하지 않고 닫기' })).toBeDisabled()
  await dialog.getByLabel('닫는 이유 (필수 · 기록에 남습니다)').fill('고객사가 15실 유지 요청')
  await dialog.getByRole('button', { name: '적용하지 않고 닫기' }).click()
  await expect(dialog).toBeHidden()
  await page.getByRole('tab', { name: /예약 파이프라인/ }).click()
  await expect(row.getByRole('alert').filter({ hasText: '규칙과 다름' })).toHaveCount(0)
  const history = (await state()).reservations.find((r: { id: string }) => r.id === 'E2E-2').data.roomHistory
  expect(history.at(-1)).toMatchObject({ source: 'dismissed', note: '고객사가 15실 유지 요청', rooms: { twin: 12 } })
  // Not applied: the booking holds what the hotel holds again.
  expect((await state()).reservations.find((r: { id: string }) => r.id === 'E2E-2').data.rooms).toEqual({ single: 3, twin: 15, triple: 0 })
  await ctx.close()
})

/** The attendance reminder can sit under the urgent warning: its "later" button is pressed directly. */
async function later(page: import('@playwright/test').Page) {
  // Under a modal it is aria-hidden: found with hidden elements included.
  const button = page.getByRole('dialog', { name: '아직 출근을 누르지 않았습니다', includeHidden: true }).getByRole('button', { name: /나중에/, includeHidden: true })
  await button.waitFor()
  await button.dispatchEvent('click')
}

test('a room change further than 30 days out is on the hotel owner\'s task list', async ({ browser }) => {
  const said = { id: USERS.staff.id, name: 'Said' }
  await mock('/__edit', {
    id: 'E2E-2',
    patch: {
      status: 'in_progress',
      checkIn: iso(33),
      checkOut: iso(35),
      rooms: { single: 3, twin: 10, triple: 0 },
      stays: [{ id: 'E2E-2-s1', city: 'Madrid', checkIn: iso(33), checkOut: iso(35), stars: 4, hotelId: 'h-e2e', owner: said }],
      negotiation: { 'E2E-2-s1': { steps: ['optionHeld'], release: { days: 21, policy: '21 días', at: '2026-12-02T10:00:00Z', byName: 'Said' } } },
      roomChange: { status: 'open', requestedAt: new Date().toISOString(), requestedBy: 'agency', source: 'status', from: { single: 3, twin: 10, triple: 0 }, to: { single: 3, twin: 11, triple: 0 }, hotelUpdated: {} },
    },
  })
  const ctx = await browser.newContext({ deviceScaleFactor: 1 })
  await signIn(ctx, 'staff')
  const page = await ctx.newPage()
  await page.goto('/')
  await later(page)
  await page.getByRole('tab', { name: /^내 할 일/ }).click()
  const task = page.getByRole('region', { name: /^내 할 일/ }).getByRole('listitem').filter({ hasText: 'Claim Group' })
  await expect(task).toContainText('증실 메일 보내기')
  await ctx.close()
})
