import { expect, test } from '@playwright/test'
import { USERS } from './fixtures.mjs'
import { MOCK, mock, resetMock, signIn } from './helpers'

// Each person's tasks in one list: hotel work for the city owner, group work for the booking's assignee,
// the manager sees who is behind. A task goes only once the system sees it done.
test.beforeEach(async () => {
  await resetMock()
})

const state = async () => (await fetch(`${MOCK}/__state`)).json()
const said = { id: USERS.staff.id, name: 'Said' }
const proof = { at: '2026-12-02T10:00:00Z', byId: said.id, byName: 'Said', evidence: { name: 'bloqueo.png', size: 3, path: 'evidence/b.png' } }
const release = { days: 21, policy: '21 días', at: proof.at, byName: 'Said' }

test('staff start on their own tasks; the manager sees who is late', async ({ browser }) => {
  // Fewer rooms asked two days ago: the hotel should have been written to within a day.
  await mock('/__edit', {
    id: 'E2E-2',
    patch: {
      status: 'in_progress',
      checkIn: '2027-03-10',
      checkOut: '2027-03-12',
      assignee: said,
      rooms: { single: 3, twin: 15, triple: 0 },
      stays: [{ id: 'E2E-2-s1', city: 'Madrid', checkIn: '2027-03-10', checkOut: '2027-03-12', stars: 4, hotelId: 'h-e2e', owner: said }],
      negotiation: { 'E2E-2-s1': { steps: ['optionHeld'], checks: { optionHeld: proof }, release } },
      roomChange: {
        status: 'open',
        requestedAt: new Date(Date.now() - 48 * 3_600_000).toISOString(),
        requestedBy: 'agency',
        source: 'status',
        from: { single: 3, twin: 15, triple: 0 },
        to: { single: 3, twin: 12, triple: 0 },
        pax: 20,
        hotelUpdated: {},
      },
    },
  })
  // A change closed without being applied: the group's rooms differ from the latest status sheet.
  await mock('/__edit', {
    id: 'E2E-3',
    patch: {
      status: 'in_progress',
      checkIn: '2027-03-20',
      checkOut: '2027-03-22',
      assignee: said,
      pax: 20,
      rooms: { single: 3, twin: 15, triple: 0 },
      stays: [{ id: 'E2E-3-s1', city: 'Madrid', checkIn: '2027-03-20', checkOut: '2027-03-22', stars: 4, hotelId: 'h-e2e', owner: said }],
      negotiation: { 'E2E-3-s1': { steps: ['optionHeld'], checks: { optionHeld: proof }, release } },
      roomHistory: [{ at: '2026-12-20T10:00:00Z', source: 'status', pax: 20, rooms: { single: 3, twin: 12, triple: 0 } }],
    },
  })

  const staffCtx = await browser.newContext({ deviceScaleFactor: 1 })
  await signIn(staffCtx, 'staff')
  await staffCtx.addInitScript(() => sessionStorage.setItem('ops-tab', 'todo'))
  const page = await staffCtx.newPage()
  await page.goto('/')
  const list = page.getByRole('region', { name: /^내 할 일/ })
  await expect(page.getByRole('heading', { name: /^내 할 일 \d+건/ })).toBeVisible()
  // The late room change still comes up as a warning first; lowered, the list is there.
  const lower = async () => page.getByRole('dialog', { name: /^객실 변경 \d+건/ }).getByRole('button', { name: /아래로 내리기/ }).click()
  await lower()
  await later(page)
  const items = list.getByRole('list', { name: '전체' }).getByRole('listitem')
  // Nearest departure first: Claim Group (03.10) before Conflict Group (03.20).
  await expect(items.first()).toContainText('Claim Group')
  const reduce = items.filter({ hasText: 'Claim Group' })
  await expect(reduce).toContainText(/감실 메일 보내기\s*· 3S \/ 15D → 3S \/ 12D/)
  await expect(reduce).toContainText('Hotel Prueba')
  await expect(reduce).toContainText(/\d+(일|시간) 지남/)
  const drift = list.getByRole('listitem').filter({ hasText: 'Conflict Group' })
  await expect(drift).toContainText('객실이 규칙과 다름')

  // Reopened, the change becomes a hotel task like any other.
  await drift.getByRole('button', { name: '변경 요청 다시 열기' }).click()
  await lower()
  await expect(list.getByRole('listitem').filter({ hasText: 'Conflict Group' })).toContainText('감실 메일 보내기')
  await expect
    .poll(async () => (await state()).reservations.find((r: { id: string }) => r.id === 'E2E-3').data.roomChange)
    .toMatchObject({ status: 'open', to: { twin: 12 } })

  // The task's button opens the work itself.
  await reduce.getByRole('button', { name: '변경 메일 쓰기' }).click()
  await expect(page.getByRole('dialog', { name: /객실 수량 변경/ })).toBeVisible()
  await staffCtx.close()

  // The manager: who is behind, and that person's list.
  const managerCtx = await browser.newContext({ deviceScaleFactor: 1 })
  await signIn(managerCtx, 'admin')
  await managerCtx.addInitScript(() => sessionStorage.setItem('ops-tab', 'todo'))
  const manager = await managerCtx.newPage()
  await manager.goto('/')
  await expect(manager.getByRole('alert').filter({ hasText: '기한 지난 일' })).toContainText('Said')
  const board = manager.getByRole('table', { name: '직원별 남은 일' })
  const row = board.getByRole('row').filter({ hasText: 'Said' })
  await row.getByRole('button', { name: '할 일 보기' }).click()
  await expect(manager.getByRole('heading', { name: /^Said의 할 일 \d+건/ })).toBeVisible()
  // The pipeline row carries one chip for it all, opened into who has what.
  await manager.getByRole('tab', { name: /예약 파이프라인/ }).click()
  const chip = manager.getByRole('row').filter({ hasText: 'E2E-2' }).getByRole('button', { name: /^할 일 \d+/ })
  await expect(chip).toContainText('기한 지남')
  await chip.click()
  await expect(manager.getByRole('row').filter({ hasText: 'E2E-2' })).toContainText('Said · 감실 메일 보내기 (Hotel Prueba)')
  await managerCtx.close()
})

/** The clock-in reminder can sit under the warning: its "later" button is pressed directly. */
async function later(page: import('@playwright/test').Page) {
  const button = page.getByRole('dialog', { name: '아직 출근을 누르지 않았습니다', includeHidden: true }).getByRole('button', { name: /나중에/, includeHidden: true })
  await button.waitFor()
  await button.dispatchEvent('click')
}
