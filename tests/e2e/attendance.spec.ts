import { expect, test, type Browser } from '@playwright/test'
import { MOCK, mock, resetMock, signIn } from './helpers'

// Staff are asked to clock in as soon as the system opens, and clocking works only from the office network
// and a registered PC. The manager approves a new device or allows a new office address in one click.
test.beforeEach(async () => {
  await resetMock()
})

const state = async () => (await fetch(`${MOCK}/__state`)).json()
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1'

async function managerPage(browser: Browser) {
  const context = await browser.newContext()
  await signIn(context, 'admin')
  const page = await context.newPage()
  await page.goto('/')
  await page.getByRole('tab', { name: '근태 관리' }).click()
  return page
}

test('staff are asked to clock in when the system opens; the first office PC is registered', async ({ page, context }) => {
  await signIn(context, 'staff')
  await page.goto('/')
  const dialog = page.getByRole('dialog', { name: '아직 출근을 누르지 않았습니다' })
  await expect(dialog).toBeVisible()
  // "Later" hides it for now.
  await dialog.getByRole('button', { name: /나중에/ }).click()
  await expect(dialog).toBeHidden()
  // Back on the next visit, and clocking in closes it.
  await page.evaluate(() => sessionStorage.clear())
  await page.reload()
  await page.getByRole('dialog', { name: '아직 출근을 누르지 않았습니다' }).getByRole('button', { name: '출근하기' }).click()
  await expect(page.getByText('출근이 기록되었습니다.')).toBeVisible()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  const s = await state()
  expect(s.attendance).toHaveLength(1)
  expect(s.attendance[0].check_in_ip).toBe('41.92.115.23')
  expect(s.attendance_devices.map((d: { status: string }) => d.status)).toEqual(['approved'])
})

test('outside the office network clocking is refused; the manager can allow the new office address', async ({ page, context, browser }) => {
  await mock('/__set', { clientIp: '41.92.115.216' })
  await signIn(context, 'staff')
  await page.goto('/')
  await page.getByRole('dialog').getByRole('button', { name: '출근하기' }).click()
  await expect(page.getByText(/사무실 인터넷에서만 출퇴근할 수 있습니다/)).toBeVisible()
  expect((await state()).attendance).toHaveLength(0)

  const manager = await managerPage(browser)
  const refused = manager.getByRole('list', { name: '거절된 출퇴근 시도' })
  await expect(refused).toContainText('Said')
  await expect(refused).toContainText('사무실 밖 인터넷')
  await refused.getByRole('button', { name: '이 주소 허용' }).click()
  await expect(manager.getByText('사무실 주소에 추가했습니다.')).toBeVisible()
  expect((await state()).attendance_settings[0].allowed_networks).toEqual(['41.92.115.23/32', '41.92.115.216/32'])

  await page.getByRole('dialog').getByRole('button', { name: '출근하기' }).click()
  await expect(page.getByText('출근이 기록되었습니다.')).toBeVisible()
})

test('a phone on the office wifi is not registered by itself: it waits for the manager', async ({ browser }) => {
  const phone = await browser.newContext({ userAgent: IPHONE, viewport: { width: 390, height: 844 } })
  await signIn(phone, 'staff')
  const page = await phone.newPage()
  await page.goto('/')
  await page.getByRole('dialog').getByRole('button', { name: '출근하기' }).click()
  await expect(page.getByText(/등록된 사무실 PC에서만 출퇴근할 수 있습니다/)).toBeVisible()
  expect((await state()).attendance).toHaveLength(0)

  const manager = await managerPage(browser)
  const devices = manager.getByRole('list', { name: '출퇴근 기기' })
  await expect(devices.getByRole('listitem')).toContainText(['Said'])
  await expect(devices).toContainText('iPhone · Safari')
  await expect(devices).toContainText('승인 대기')
  await devices.getByRole('button', { name: '승인' }).click()
  await expect(devices).toContainText('사용 중')

  await page.getByRole('dialog').getByRole('button', { name: '출근하기' }).click()
  await expect(page.getByText('출근이 기록되었습니다.')).toBeVisible()
})

test('the manager is never asked to clock in, and sees the office settings', async ({ page, context }) => {
  await signIn(context, 'admin')
  await page.goto('/')
  await page.getByRole('tab', { name: '근태 관리' }).click()
  await expect(page.getByRole('region', { name: '사무실 출퇴근 제한' })).toContainText('41.92.115.23/32')
  await expect(page.locator('[data-attendance-reminder]')).toHaveCount(0)
  await page.getByRole('button', { name: '근무 기준 설정' }).click()
  await expect(page.getByLabel('사무실 인터넷 주소 (한 줄에 하나)')).toHaveValue('41.92.115.23/32')
})
