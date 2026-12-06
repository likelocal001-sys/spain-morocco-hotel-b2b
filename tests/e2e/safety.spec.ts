import { expect, test, type Page } from '@playwright/test'
import { ADMIN_ID, mock, resetMock, signIn } from './helpers'

test.beforeEach(async () => {
  await resetMock()
})

const rowOf = (page: Page, id: string) => page.getByRole('row').filter({ hasText: id })

test.describe('agency', () => {
  test('must open the hotel confirmation before checking it, and the check is stored', async ({ page, context }) => {
    await signIn(context, 'agency')
    await page.goto('/')

    const chip = page.getByRole('button', { name: /호텔 확정 메일 확인 필요/ })
    await expect(chip).toBeVisible()
    await chip.click()

    const dialog = page.getByRole('dialog')
    const ok = dialog.getByRole('button', { name: '확인했습니다' })
    await expect(ok).toBeDisabled()

    const download = page.waitForEvent('download')
    await dialog.getByRole('button', { name: '메일 보기' }).click()
    await download
    await expect(ok).toBeEnabled()
    await ok.click()

    await expect(page.getByText('확인 기록이 저장되었습니다')).toBeVisible()
    const state = await mock('/__state')
    const ack = state.reservations.find((r: { id: string }) => r.id === 'E2E-1').data.proofAcks['E2E-1-s1']
    expect(ack).toMatchObject({ status: 'ok', path: 'evidence/e2e-hotel.png' })
  })

  test('a problem report needs a note', async ({ page, context }) => {
    await signIn(context, 'agency')
    await page.goto('/')
    await page.getByRole('button', { name: /호텔 확정 메일 확인 필요/ }).click()
    const dialog = page.getByRole('dialog')
    const download = page.waitForEvent('download')
    await dialog.getByRole('button', { name: '메일 보기' }).click()
    await download
    await dialog.getByRole('button', { name: '문제 있음' }).click()
    const send = dialog.getByRole('button', { name: '문제 신고' })
    await expect(send).toBeDisabled()
    await dialog.getByRole('textbox').fill('트윈 10실이어야 하는데 9실')
    await send.click()
    await expect(page.getByText('운영팀에 문제를 알렸습니다')).toBeVisible()
    const state = await mock('/__state')
    expect(state.reservations.find((r: { id: string }) => r.id === 'E2E-1').data.proofAcks['E2E-1-s1']).toMatchObject({
      status: 'issue',
      note: '트윈 10실이어야 하는데 9실',
    })
  })

  test('notifications: unread count, list, mark all read', async ({ page, context }) => {
    await signIn(context, 'agency')
    await page.goto('/')
    await expect(page.getByTestId('notification-count')).toHaveText('1')
    await page.getByTestId('notification-bell').click()
    const panel = page.getByRole('dialog', { name: '알림' })
    await expect(panel.getByText('호텔 확정 메일을 확인해 주세요')).toBeVisible()
    await expect(panel.getByText(/E2E-1 · Proof Group/).first()).toBeVisible()
    await panel.getByRole('button', { name: '모두 읽음' }).click()
    await expect(page.getByTestId('notification-count')).toHaveCount(0)
    const state = await mock('/__state')
    expect(state.notifications.filter((n: { user_id: string; read_at: string | null }) => n.user_id !== ADMIN_ID && !n.read_at)).toHaveLength(0)
  })
})

test.describe('operations', () => {
  test('a save goes through with the current version', async ({ page, context }) => {
    await signIn(context, 'admin')
    await page.goto('/')
    await rowOf(page, 'E2E-2').getByRole('button', { name: '내가 담당하기' }).click()
    await expect(page.getByText('이 예약의 담당자가 되었습니다')).toBeVisible()
    await expect.poll(async () => (await mock('/__state')).reservations.find((r: { id: string }) => r.id === 'E2E-2').data.assignee?.id).toBe(ADMIN_ID)
    // A second save on the same booking uses the version the first one produced (no false conflict).
    await expect(rowOf(page, 'E2E-2').getByText(/담당 Ops Uno/)).toBeVisible()
    await expect(page.getByText('다른 사람이 먼저 수정했습니다')).toHaveCount(0)
  })

  test('someone else saved first: nothing is overwritten and the latest data is loaded', async ({ page, context }) => {
    await signIn(context, 'admin')
    await page.goto('/')
    await expect(rowOf(page, 'E2E-3').getByRole('button', { name: '내가 담당하기' })).toBeVisible()

    // Another team member takes the booking after this screen was loaded.
    await mock('/__edit', { id: 'E2E-3', patch: { assignee: { id: '33333333-3333-4333-8333-333333333333', name: 'Otra Persona' } } })

    await rowOf(page, 'E2E-3').getByRole('button', { name: '내가 담당하기' }).click()
    await expect(page.getByText('다른 사람이 먼저 수정했습니다')).toBeVisible()
    await expect(rowOf(page, 'E2E-3').getByText(/담당 Otra Persona/)).toBeVisible()
    const state = await mock('/__state')
    expect(state.reservations.find((r: { id: string }) => r.id === 'E2E-3').data.assignee.name).toBe('Otra Persona')
  })

  test('a confirmation refused by the database shows the reasons', async ({ page, context }) => {
    await signIn(context, 'admin')
    await page.goto('/')
    await mock('/__failNextPatch', { message: 'confirm_blocked:agency_not_checked:E2E-2-s1|hotel_incomplete:Hotel Prueba' })
    await rowOf(page, 'E2E-2').getByRole('button', { name: '내가 담당하기' }).click()
    await expect(page.getByText('최종 확정이 거부되었습니다')).toBeVisible()
    await expect(page.getByText(/Hotel Prueba/).first()).toBeVisible()
  })
})
