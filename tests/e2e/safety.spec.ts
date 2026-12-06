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

test.describe('language', () => {
  test('a new visitor sees the login screen in Spanish and can switch to Korean', async ({ page }) => {
    await page.goto('/auth/login')
    await expect(page.getByRole('heading', { name: 'Iniciar sesión' })).toBeVisible()
    await expect(page.getByLabel('Contraseña')).toBeVisible()
    await page.waitForLoadState('networkidle')
    await page.getByRole('radio', { name: '한국어' }).click()
    await expect(page.getByRole('heading', { name: '로그인' })).toBeVisible()
    await page.reload()
    await expect(page.getByRole('heading', { name: '로그인' })).toBeVisible()
  })

  test('the urgent pop-up follows the screen language, and the choice is kept', async ({ page, context }) => {
    await signIn(context, 'admin')
    await page.goto('/')
    // The saved language (Korean) is applied once the page is live.
    await expect(page.getByRole('radio', { name: '한국어' })).toBeChecked()
    await page.getByRole('radio', { name: 'Español' }).click()
    await expect(page.getByRole('tab', { name: /Usuarios/ })).toBeVisible()

    // An agency asks to cancel while the screen is open.
    await mock('/__edit', { id: 'E2E-2', patch: { cancelRequest: { status: 'open', requestedAt: '2026-12-06T10:00:00Z', reason: 'x' } } })
    const toast = page.locator('[data-sonner-toast]')
    await expect
      .poll(async () => {
        await page.evaluate(() => window.dispatchEvent(new Event('focus')))
        return toast.count()
      }, { timeout: 20_000 })
      .toBe(1)
    await expect(toast).toContainText('Cancelación solicitada +1')
    await expect(toast).toContainText('Ha llegado una nueva solicitud')
    await expect(toast.getByRole('button', { name: 'Ver' })).toBeVisible()

    await page.getByRole('radio', { name: '한국어' }).click()
    await expect(toast).toContainText('취소 요청 +1')
    await expect(toast.getByRole('button', { name: '보기' })).toBeVisible()

    await page.getByRole('radio', { name: 'Español' }).click()
    await page.reload()
    await expect(page.getByRole('tab', { name: /Usuarios/ })).toBeVisible()
  })
})

test.describe('agency company details', () => {
  test('agency submits, operations check and approve; only then they are used', async ({ browser }) => {
    const agencyContext = await browser.newContext()
    await signIn(agencyContext, 'agency')
    const agency = await agencyContext.newPage()
    await agency.goto('/')
    await agency.getByRole('button', { name: /회사 정보를 입력해 주세요/ }).click()

    const dialog = agency.getByRole('dialog')
    await dialog.getByLabel(/정식 상호/).fill('테스트여행사')
    await dialog.getByLabel(/사업자등록번호/).fill('123-45-67890')
    await dialog.getByLabel(/사업장 주소/).fill('1 Jongno, Seoul, Republic of Korea')
    await dialog.getByLabel(/대표 전화번호/).fill('+82 2 1234 5678')
    await dialog.getByLabel(/청구 담당자 이메일/).fill('Bill@Test.kr')
    await dialog.getByRole('button', { name: '운영팀 확인 요청' }).click()
    await expect(dialog.getByText('상호는 영문으로 입력해 주세요')).toBeVisible()
    await expect(dialog.getByText('사업자등록번호 10자리가 올바르지 않습니다')).toBeVisible()

    await dialog.getByLabel(/정식 상호/).fill('TEST TRAVEL CO., LTD.')
    await dialog.getByLabel(/사업자등록번호/).fill('1234567891')
    await dialog.getByRole('button', { name: '운영팀 확인 요청' }).click()
    await expect(agency.getByText('제출했습니다. 운영팀이 확인하면 적용됩니다.')).toBeVisible()
    let state = await mock('/__state')
    expect(state.agencies[0].billing_pending).toMatchObject({ legalName: 'TEST TRAVEL CO., LTD.', taxId: '1234567891', billingEmail: 'bill@test.kr' })
    expect(state.agencies[0].billing).toBeNull()

    const opsContext = await browser.newContext()
    await signIn(opsContext, 'admin')
    const ops = await opsContext.newPage()
    await ops.goto('/')
    await ops.getByRole('tab', { name: /회원 관리/ }).click()
    const card = ops.getByTestId('billing-ag-1')
    await expect(card.getByText('운영팀 확인 대기')).toBeVisible()
    await expect(card.getByText('123-45-67891')).toBeVisible()
    await card.getByRole('button', { name: '확인 · 승인' }).click()
    await expect(card.getByText('확인 완료')).toBeVisible()
    state = await mock('/__state')
    expect(state.agencies[0].billing).toMatchObject({ legalName: 'TEST TRAVEL CO., LTD.', verifiedBy: 'Ops Uno' })
    expect(state.agencies[0].billing_pending).toBeNull()

    await agencyContext.close()
    await opsContext.close()
  })
})
