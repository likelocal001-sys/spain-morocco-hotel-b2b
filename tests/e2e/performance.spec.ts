import { expect, test } from '@playwright/test'
import { ADMIN_ID, mock, resetMock, signIn } from './helpers'

test.beforeEach(async () => {
  await resetMock()
})

test('the manager sees hotels secured per staff member and day, and each month\'s progress; staff do not', async ({ browser }) => {
  const now = new Date().toISOString()
  const next = new Date(Date.now() + 40 * 86400_000).toISOString().slice(0, 10)
  await mock('/__edit', {
    id: 'E2E-3',
    patch: {
      status: 'in_progress',
      groupName: 'TON 0310 PERF',
      stays: [
        { id: 'E2E-3-s1', city: 'Madrid', checkIn: next, checkOut: next, stars: 4, hotelId: 'h-e2e' },
        { id: 'E2E-3-s2', city: 'Sevilla', checkIn: next, checkOut: next, stars: 4 },
      ],
      negotiation: { 'E2E-3-s1': { steps: ['quoteRequested', 'optionHeld'], checks: { optionHeld: { at: now, byId: ADMIN_ID, byName: 'Ops Uno' } } } },
    },
  })
  const context = await browser.newContext({ deviceScaleFactor: 1 })
  await signIn(context, 'admin')
  const page = await context.newPage()
  await page.goto('/')
  await page.getByRole('tab', { name: '실적' }).click()
  const row = page.getByRole('row').filter({ has: page.getByRole('rowheader', { name: 'Ops Uno' }) })
  await expect(row.getByRole('button', { name: /Ops Uno .* 1건/ })).toBeVisible()
  await row.getByRole('button', { name: /Ops Uno .* 1건/ }).click()
  await expect(page.getByText('TON 0310 PERF')).toBeVisible()
  const month = page.getByTestId('month-progress').filter({ hasText: '블록 확보' }).filter({ hasText: /2곳 중 1곳|중 1곳/ }).first()
  await expect(month).toBeVisible()
  await context.close()

  const staff = await browser.newContext({ deviceScaleFactor: 1 })
  await signIn(staff, 'staff')
  const sp = await staff.newPage()
  await sp.goto('/')
  // The clock-in reminder comes up first for staff: put off.
  const later = sp.getByRole('dialog', { name: '아직 출근을 누르지 않았습니다', includeHidden: true }).getByRole('button', { name: /나중에/, includeHidden: true })
  await later.waitFor()
  await later.dispatchEvent('click')
  await expect(sp.getByRole('tab', { name: '근태 관리' })).toBeVisible()
  await expect(sp.getByRole('tab', { name: '실적' })).toHaveCount(0)
  await staff.close()
})
