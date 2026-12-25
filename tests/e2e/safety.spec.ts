import { expect, test, type Page } from '@playwright/test'
import { USERS, tokenFor } from './fixtures.mjs'
import { ADMIN_ID, mock, resetMock, signIn, MOCK } from './helpers'

test.beforeEach(async () => {
  await resetMock()
})

const rowOf = (page: Page, id: string) => page.getByRole('row').filter({ hasText: id })

/** Fills this booking's quote (rates of these dates, deposit, the hotel's email) and saves it. */
async function fillQuote(
  page: Page,
  { single, twin, deposit, save = '저장' }: { single: string; twin: string; deposit?: number | { percent: number; due: string }[]; save?: string },
) {
  const q = page.getByRole('dialog', { name: /이번 예약 견적/ })
  await q.locator('#sq-single').fill(single)
  await q.locator('#sq-twin').fill(twin)
  await q.getByRole('radiogroup', { name: '이 견적 요금의 IVA (필수)' }).getByText('포함', { exact: true }).click()
  await q.getByRole('radiogroup', { name: '이 견적 요금의 식사 (필수)' }).getByText('조식 포함 (BB)', { exact: true }).click()
  const dep = q.getByRole('radiogroup', { name: '디파짓 (필수)' })
  if (deposit) {
    await dep.getByText('있음', { exact: true }).click()
    const parts = typeof deposit === 'number' ? [{ percent: deposit, due: '2027-01-10' }] : deposit
    for (const [i, p] of parts.entries()) {
      if (i > 0) await q.getByRole('button', { name: '납부 추가' }).click()
      await q.getByLabel(`${i + 1}차 디파짓 %`).fill(String(p.percent))
      await q.getByLabel(`${i + 1}차 납부 기한`).fill(p.due)
    }
  } else await dep.getByText('없음', { exact: true }).click()
  await q.getByLabel('고객사 확정 기한 (필수)').fill('2027-01-15')
  // The release date and cancellation terms of this email, typed every time.
  await q.getByLabel('릴리스 기한', { exact: true }).fill('21')
  // The email's terms differ from the hotel's saved ones: written as the email says.
  await q.getByRole('button', { name: /이 메일은 규정이 다름/ }).click()
  await q.getByLabel('취소 · 위약금 규정', { exact: true }).fill('21일 전까지 무료, 이후 1박 100%')
  await q.locator('input[type=file]').setInputFiles({ name: 'cotizacion.png', mimeType: 'image/png', buffer: Buffer.from('png') })
  await expect(q.getByRole('button', { name: 'cotizacion.png' })).toBeVisible()
  await q.getByRole('region', { name: /저장될 견적/ }).getByRole('checkbox').check()
  if (Array.isArray(deposit)) await q.getByRole('group', { name: '디파짓 납부 회차' }).screenshot({ path: 'test-results/deposit-parts.png' })
  await q.getByRole('button', { name: save, exact: true }).click()
  await expect(q).toBeHidden()
}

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

    // Pressed by mistake: the toast brings it back at once…
    await page.locator('[data-sonner-toast]').getByRole('button', { name: '되돌리기' }).click()
    await expect(page.getByTestId('notification-count')).toHaveText('1')
    await expect
      .poll(async () => (await mock('/__state')).notifications.filter((n: { user_id: string; read_at: string | null }) => n.user_id !== ADMIN_ID && !n.read_at).length)
      .toBe(1)
    // …and later, a read one can be set unread again from the list.
    await page.getByTestId('notification-bell').click()
    await page.getByRole('dialog', { name: '알림' }).getByRole('button', { name: '모두 읽음' }).click()
    await expect(page.getByTestId('notification-count')).toHaveCount(0)
    await page.getByRole('dialog', { name: '알림' }).getByRole('button', { name: '안 읽음으로' }).first().click()
    await expect(page.getByTestId('notification-count')).toHaveText('1')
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
    await expect(dialog.getByText('사업자등록번호 10자리 또는 스페인 CIF가 올바르지 않습니다')).toBeVisible()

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

test.describe('password reset', () => {
  test('a member who forgot the password asks for a link from the login screen', async ({ page }) => {
    await page.goto('/auth/login')
    await page.waitForLoadState('networkidle')
    await page.getByRole('link', { name: '¿Has olvidado tu contraseña?' }).click()
    await expect(page.getByRole('heading', { name: 'Restablecer contraseña' })).toBeVisible()
    await page.getByLabel('Email').fill('agency@test.local')
    await page.getByRole('button', { name: 'Enviar enlace' }).click()
    await expect(page.getByText(/te hemos enviado un enlace para restablecer/)).toBeVisible()
    const state = await mock('/__state')
    expect(state.recoveries).toHaveLength(1)
    expect(state.recoveries[0].email).toBe('agency@test.local')
    expect(state.recoveries[0].redirectTo).toMatch(/\/auth\/update-password$/)
  })

  test('the emailed link lets the member choose a new password; an old link is refused', async ({ page }) => {
    const token = tokenFor(USERS.agency)
    await page.goto(`/auth/update-password#access_token=${token}&refresh_token=e2e-refresh&expires_in=3600&token_type=bearer&type=recovery`)
    // The form appears once the link's session is in place; the tokens are then gone from the address bar.
    await expect(page.getByLabel('Nueva contraseña')).toBeVisible()
    expect(page.url()).not.toContain('access_token')
    await page.getByLabel('Nueva contraseña').fill('secret-123')
    await page.getByLabel('Repetir contraseña').fill('secret-124')
    await page.getByRole('button', { name: 'Cambiar contraseña' }).click()
    await expect(page.getByText('Las contraseñas no coinciden.')).toBeVisible()
    await page.getByLabel('Repetir contraseña').fill('secret-123')
    await page.getByRole('button', { name: 'Cambiar contraseña' }).click()
    await expect(page.getByRole('heading', { name: 'Contraseña cambiada' })).toBeVisible()
    const state = await mock('/__state')
    expect(state.passwordChanges).toEqual([{ id: USERS.agency.id, password: 'secret-123' }])

    await page.goto('about:blank')
    await page.goto('/auth/update-password#error=access_denied&error_code=otp_expired')
    await expect(page.getByText('El enlace ha caducado o ya se ha usado. Solicita uno nuevo.')).toBeVisible()
  })

  test('an admin sends a reset link from the members tab, and it is logged', async ({ page, context }) => {
    await signIn(context, 'admin')
    await page.goto('/')
    await page.getByRole('tab', { name: /회원 관리/ }).click()
    await page.getByRole('button', { name: 'agency@test.local 비밀번호 재설정' }).click()
    const dialog = page.getByRole('dialog')
    await expect(dialog).toContainText('관리자는 비밀번호를 보거나 정할 수 없으며')
    await dialog.getByRole('button', { name: '링크 보내기' }).click()
    await expect(page.getByText('재설정 링크를 보냈습니다')).toBeVisible()
    await expect(page.getByText('비밀번호 재설정 링크 발송')).toBeVisible()
    const state = await mock('/__state')
    expect(state.recoveries.map((r: { email: string }) => r.email)).toEqual(['agency@test.local'])
    expect(state.member_change_log[0]).toMatchObject({ member_email: 'agency@test.local', changed_by_email: 'ops@test.local', new_role: 'password_reset' })
  })
})

test.describe('negotiation checklist', () => {
  test('only the quote request can be ticked before a hotel is chosen; with a hotel the rest can', async ({ page, context }) => {
    const admin = { id: ADMIN_ID, name: 'Ops Uno' }
    await mock('/__edit', {
      id: 'E2E-2',
      patch: {
        assignee: admin,
        stays: [{ id: 'E2E-2-s1', city: 'Madrid', checkIn: '2027-03-10', checkOut: '2027-03-12', stars: 4 }],
        negotiation: { 'E2E-2-s1': { steps: [], rates: { twin: 15, single: 3 } } },
      },
    })
    await mock('/__edit', { id: 'E2E-3', patch: { assignee: admin } })
    await signIn(context, 'admin')
    await page.goto('/')

    await page.getByRole('button', { name: 'Claim Group' }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByRole('button', { name: '모두 펼치기' }).click()
    await expect(dialog.getByText('먼저 호텔을 선택해야 체크할 수 있습니다').first()).toBeVisible()
    // Quote requests go to many hotels at once: step 1 is ticked before one is chosen; step 2 waits for it.
    await expect(dialog.getByRole('checkbox', { name: /호텔 견적 수신/ })).toBeDisabled()
    await dialog.getByRole('checkbox', { name: /견적 요청 발송/ }).click()
    await expect
      .poll(async () => (await mock('/__state')).reservations.find((r: { id: string }) => r.id === 'E2E-2').data.negotiation['E2E-2-s1'].steps)
      .toContain('quoteRequested')
    await expect(dialog.getByRole('checkbox', { name: /바우처 발송/ })).toBeDisabled()
    await expect(dialog.getByText('모든 일정에 호텔을 배정한 뒤 체크할 수 있습니다')).toBeVisible()
    // No rates or estimate before the hotel: numbers typed earlier are not shown as a price.
    await expect(dialog.getByText('호텔을 선택하면 객실 요금과 예상 금액이 표시됩니다')).toBeVisible()
    await expect(dialog.getByText(/234/)).toHaveCount(0)
    await page.keyboard.press('Escape')

    // Same booking shape, but with its hotel: the steps can be ticked.
    await page.getByRole('button', { name: 'Conflict Group' }).click()
    await page.getByRole('dialog').getByRole('button', { name: '모두 펼치기' }).click()
    const step = page.getByRole('dialog').getByRole('checkbox', { name: /견적 요청 발송/ })
    await expect(step).toBeEnabled()
    await step.click()
    await expect
      .poll(async () => (await mock('/__state')).reservations.find((r: { id: string }) => r.id === 'E2E-3').data.negotiation?.['E2E-3-s1']?.steps)
      .toContain('quoteRequested')
  })

  test('a booking\'s rates, deposit and hotel email are entered together and checked', async ({ page, context }) => {
    await mock('/__edit', { id: 'E2E-3', patch: { assignee: { id: ADMIN_ID, name: 'Ops Uno' } } })
    await signIn(context, 'admin')
    await page.goto('/')
    await page.getByRole('button', { name: 'Conflict Group' }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByRole('button', { name: '모두 펼치기' }).click()
    await expect(dialog.getByText('이번 예약 견적이 아직 없습니다', { exact: false })).toBeVisible()
    await dialog.getByRole('button', { name: '견적 입력' }).click()
    const q = page.getByRole('dialog', { name: /이번 예약 견적/ })
    // The confirm-by date starts at D-30 (the automatic confirmation); nothing else is filled in for the booker.
    await expect(q.getByLabel('고객사 확정 기한 (필수)')).not.toHaveValue('')
    await q.getByLabel('고객사 확정 기한 (필수)').fill('')
    await q.getByRole('button', { name: '저장', exact: true }).click()
    const alert = q.getByRole('alert')
    await expect(alert).toContainText('싱글 요금')
    await expect(alert).toContainText('디파짓 있음/없음')
    await expect(alert).toContainText('호텔 메일 캡쳐')
    await expect(alert).toContainText('고객사 확정 기한')
    await expect(alert).toContainText('릴리스 기한 (체크인 며칠 전, 0~365)')
    await expect(alert).toContainText('취소 규정')
    // A room count typed as the price is refused.
    await q.locator('#sq-twin').fill('10')
    await q.locator('#sq-single').fill('90')
    await q.getByRole('button', { name: '저장', exact: true }).click()
    await expect(alert).toContainText('1실 1박 €25~€1,500 범위가 아닙니다')
    await q.getByRole('button', { name: '취소' }).click()

    await dialog.getByRole('button', { name: '견적 입력' }).click()
    await fillQuote(page, { single: '95', twin: '120', deposit: 30 })
    await expect
      .poll(async () => (await mock('/__state')).reservations.find((r: { id: string }) => r.id === 'E2E-3').data.negotiation['E2E-3-s1'])
      .toMatchObject({ rates: { single: 95, twin: 120 }, deposit: 30, quote: { byName: 'Ops Uno', evidence: { name: 'cotizacion.png' } } })
    await expect(dialog.getByText('디파짓 30%')).toBeVisible()
    await expect(dialog.getByRole('button', { name: '호텔 메일 보기' })).toBeVisible()
  })

  test('hotel quotes compared: typed by hand, cheapest first, one chosen; the agency never reads them', async ({ page, context }) => {
    await mock('/__edit', {
      id: 'E2E-3',
      patch: {
        assignee: { id: ADMIN_ID, name: 'Ops Uno' },
        rooms: { single: 1, twin: 10, triple: 0 },
        stays: [{ id: 'E2E-3-s1', city: 'Madrid', checkIn: '2027-03-10', checkOut: '2027-03-12', stars: 4 }],
        negotiation: {},
      },
    })
    await signIn(context, 'admin')
    await page.goto('/')
    await page.getByRole('button', { name: 'Conflict Group' }).click()
    const dialog = page.getByRole('dialog').first()
    await dialog.getByRole('button', { name: '모두 펼치기' }).click()
    const panel = dialog.getByRole('region', { name: '호텔 견적 비교' })
    await expect(panel).toContainText('아직 입력한 견적이 없습니다.')
    const add = page.getByRole('dialog', { name: '호텔 견적 추가' })

    // Hotel Segundo: everything from its email.
    await panel.getByRole('button', { name: '견적 추가' }).click()
    await add.getByRole('combobox', { name: '호텔' }).click()
    await page.getByRole('option', { name: /Hotel Segundo/ }).click()
    await add.locator('#cq-rate-single').fill('92')
    await add.locator('#cq-rate-twin').fill('115')
    await add.getByRole('radiogroup', { name: '식사' }).getByText('조식 포함 (BB)').click()
    await add.getByRole('radiogroup', { name: '세금 (IVA/TVA)' }).getByText('세금 포함').click()
    await add.getByLabel('무료 인원 수').fill('1')
    // Half the free-place rule is refused.
    await add.getByRole('button', { name: '저장', exact: true }).click()
    await expect(add.getByRole('alert')).toContainText('두 칸 모두 입력')
    await add.getByLabel('기준 인원').fill('25')
    await add.getByLabel('블록 가능 객실').fill('11')
    await add.getByLabel('디파짓 (%)').fill('30')
    await add.getByLabel('조건').fill('Cancelación gratuita hasta 30 días')
    await add.getByRole('button', { name: '저장', exact: true }).click()
    await expect(add).toBeHidden()
    await expect(panel.getByTestId('stay-quote')).toHaveCount(1)

    // Hotel Prueba: only the prices; it is the cheaper one and goes first.
    await panel.getByRole('button', { name: '견적 추가' }).click()
    await add.getByRole('combobox', { name: '호텔' }).click()
    await page.getByRole('option', { name: /Hotel Prueba/ }).click()
    await add.locator('#cq-rate-single').fill('80')
    await add.locator('#cq-rate-twin').fill('100')
    await add.getByRole('button', { name: '저장', exact: true }).click()
    await expect(add).toBeHidden()
    const rows = panel.getByTestId('stay-quote')
    await expect(rows.first()).toContainText('Hotel Prueba')
    await expect(rows.first()).toContainText('최저가')
    await expect(rows.nth(1)).toContainText('1/25')
    await expect(rows.nth(1)).toContainText('30%')

    await rows.first().getByRole('button', { name: '이 호텔로 선택' }).click()
    await expect(rows.first()).toContainText('선택됨')
    const n = (await mock('/__state')).reservations.find((r: { id: string }) => r.id === 'E2E-3').data
    expect(n.stays[0].hotelId).toBe('h-e2e')
    expect(n.negotiation['E2E-3-s1']).toMatchObject({ rates: { single: 80, twin: 100 }, ratesSource: 'candidate', steps: ['quoteRequested', 'quoteReceived'] })
    await expect(dialog.getByText('견적 비교에서 선택한 가격').first()).toBeVisible()

    // The block is secured and the agency asked to confirm; then a better answer comes: the hotel can still change,
    // with a reason the agency reads, and step 4 starts again for the new hotel's proof.
    const proof = { at: '2026-12-20T10:00:00Z', byId: ADMIN_ID, byName: 'Ops Uno', evidence: { name: 'bloqueo.png', size: 3, path: 'evidence/bloqueo.png' } }
    await mock('/__edit', {
      id: 'E2E-3',
      patch: {
        negotiation: {
          'E2E-3-s1': {
            ...n.negotiation['E2E-3-s1'],
            steps: ['quoteRequested', 'quoteReceived', 'optionHeld'],
            checks: { ...n.negotiation['E2E-3-s1'].checks, optionHeld: proof },
            quote: proof,
            deposit: 0,
          },
        },
      },
    })
    await page.reload()
    await page.getByRole('button', { name: 'Conflict Group' }).click()
    await dialog.getByRole('button', { name: '모두 펼치기' }).click()
    await expect(panel.getByText('블록이 확보된 상태입니다', { exact: false })).toBeVisible()
    await rows.nth(1).getByRole('button', { name: '이 호텔로 선택' }).click()
    const sw = page.getByRole('dialog', { name: '블록 확보된 호텔을 바꿉니다' })
    await expect(sw).toContainText('Hotel Prueba → Hotel Segundo')
    await expect(sw.getByRole('button', { name: '사유 남기고 호텔 변경' })).toBeDisabled()
    await sw.getByLabel('해제 사유').fill('조건이 더 좋은 호텔로 바꿉니다')
    await sw.getByRole('button', { name: '사유 남기고 호텔 변경' }).click()
    await expect(sw).toBeHidden()
    await expect
      .poll(async () => (await mock('/__state')).reservations.find((r: { id: string }) => r.id === 'E2E-3').data.stays[0].hotelId)
      .toBe('h-e2e-2')
    const moved = (await mock('/__state')).reservations.find((r: { id: string }) => r.id === 'E2E-3').data
    expect(moved.negotiation['E2E-3-s1'].steps).toEqual(['quoteRequested', 'quoteReceived'])
    expect(moved.negotiation['E2E-3-s1'].checks.optionHeld).toBeUndefined()
    expect(moved.negotiation['E2E-3-s1'].quote).toBeUndefined()
    expect(moved.negotiation['E2E-3-s1'].rates).toEqual({ single: 92, twin: 115 })
    expect(moved.hotelTalk.at(-1)).toMatchObject({ kind: 'unblock', text: '조건이 더 좋은 호텔로 바꿉니다' })

    // The agency never reads the quotes.
    const res = await fetch(`${MOCK}/rest/v1/stay_quotes?reservation_id=eq.E2E-3`, { headers: { Authorization: `Bearer ${tokenFor(USERS.agency)}` } })
    expect(await res.json()).toEqual([])
  })

  test('changing the hotel brings that hotel\'s prices; negotiated prices are kept', async ({ page, context }) => {
    await mock('/__edit', {
      id: 'E2E-3',
      patch: { assignee: { id: ADMIN_ID, name: 'Ops Uno' }, negotiation: { 'E2E-3-s1': { steps: [], rates: { twin: 15, single: 3 } } } },
    })
    await signIn(context, 'admin')
    await page.goto('/')
    await page.getByRole('button', { name: 'Conflict Group' }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByRole('button', { name: '모두 펼치기' }).click()
    const ratesOf = async () =>
      (await mock('/__state')).reservations.find((r: { id: string }) => r.id === 'E2E-3').data.negotiation['E2E-3-s1'].rates

    await dialog.getByLabel('협상 호텔').click()
    await page.getByRole('option', { name: /Hotel Segundo/ }).click()
    await expect.poll(ratesOf).toEqual({ single: 90, twin: 110, triple: 130 })

    // This hotel's quote for these dates; it goes away with the hotel.
    await dialog.getByRole('button', { name: '견적 입력' }).click()
    await expect(page.getByRole('dialog', { name: /이번 예약 견적/ }).getByText('DB 기본가 €110.00', { exact: false })).toBeVisible()
    await fillQuote(page, { single: '95', twin: '140' })
    await expect.poll(async () => (await ratesOf()).twin).toBe(140)
    await expect(dialog.getByText('수정됨', { exact: false }).first()).toBeVisible()
    await dialog.getByLabel('협상 호텔').click()
    await page.getByRole('option', { name: /Hotel Prueba/ }).click()
    await expect
      .poll(async () => (await mock('/__state')).reservations.find((r: { id: string }) => r.id === 'E2E-3').data.negotiation['E2E-3-s1'].quote)
      .toBeUndefined()
  })

  test('each special request is ticked as asked of the hotel before its answer; group check waits for all', async ({ page, context }) => {
    await mock('/__edit', {
      id: 'E2E-3',
      patch: {
        assignee: { id: ADMIN_ID, name: 'Ops Uno' },
        stays: [{ id: 'E2E-3-s1', city: 'Madrid', checkIn: '2027-03-10', checkOut: '2027-03-12', stars: 4, hotelId: 'h-e2e', requestTags: ['lateCheckout'] }],
      },
    })
    await signIn(context, 'admin')
    await page.goto('/')
    await page.getByRole('button', { name: 'Conflict Group' }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByRole('button', { name: '모두 펼치기' }).click()

    const accept = dialog.getByRole('radio', { name: '수락' })
    await expect(accept).toBeDisabled()
    await expect(dialog.getByRole('checkbox', { name: /특별 요청 호텔 전달/ })).toBeDisabled()
    await expect(dialog.getByText('호텔에 요청하지 않은 특별 요청이 있습니다')).toBeVisible()

    await dialog.getByRole('checkbox', { name: '레이트 체크아웃 · 호텔에 요청함' }).click()
    await expect(accept).toBeEnabled()
    await expect(dialog.getByRole('checkbox', { name: /특별 요청 호텔 전달/ })).toBeEnabled()
    await accept.click()
    await expect
      .poll(async () => {
        const n = (await mock('/__state')).reservations.find((r: { id: string }) => r.id === 'E2E-3').data.negotiation['E2E-3-s1']
        return [n.requestSent?.lateCheckout?.sig, n.requestReplies?.lateCheckout?.status]
      })
      .toEqual(['h-e2e|lateCheckout', 'accepted'])
  })
})

test.describe('special request refused by the hotel', () => {
  test('the agency asks for another alternative; operations get a new round to ask the hotel', async ({ browser }) => {
    const answered = { at: '2026-12-08T10:00:00.000Z', byId: ADMIN_ID, byName: 'Ops Uno' }
    await mock('/__edit', {
      id: 'E2E-2',
      patch: {
        assignee: { id: ADMIN_ID, name: 'Ops Uno' },
        stays: [{ id: 'E2E-2-s1', city: 'Madrid', checkIn: '2027-03-10', checkOut: '2027-03-12', stars: 4, hotelId: 'h-e2e', requestTags: ['lateCheckout'] }],
        negotiation: {
          'E2E-2-s1': {
            steps: [],
            requestSent: { lateCheckout: { sig: 'h-e2e|lateCheckout', ...answered } },
            requestReplies: { lateCheckout: { sig: 'h-e2e|lateCheckout', status: 'declined', note: 'Hotel lleno ese día', ...answered } },
          },
        },
      },
    })

    const agencyContext = await browser.newContext()
    await signIn(agencyContext, 'agency')
    const agency = await agencyContext.newPage()
    await agency.goto('/')
    await expect(agency.getByText('Hotel lleno ese día', { exact: false })).toBeVisible()
    await agency.getByRole('button', { name: '다른 대안 요청' }).click()
    await agency.getByPlaceholder('호텔에 대신 요청할 내용').fill('14시까지 짐 보관')
    await agency.getByRole('button', { name: '보내기' }).click()
    await expect(agency.getByText('다른 대안 요청함 · 호텔 답변 대기')).toBeVisible()
    const state = await mock('/__state')
    const followUps = state.reservations.find((r: { id: string }) => r.id === 'E2E-2').data.requestFollowUps['E2E-2-s1'].lateCheckout
    expect(followUps).toHaveLength(1)
    expect(followUps[0]).toMatchObject({ status: 'retry', note: '14시까지 짐 보관', forSig: 'h-e2e|lateCheckout' })
    await agencyContext.close()

    // Operations: the request is on a new round, so ① has to be ticked again and the agency's ask is shown.
    const opsContext = await browser.newContext()
    await signIn(opsContext, 'admin')
    const ops = await opsContext.newPage()
    await ops.goto('/')
    await ops.getByRole('button', { name: 'Claim Group' }).click()
    const dialog = ops.getByRole('dialog')
    await dialog.getByRole('button', { name: '모두 펼치기' }).click()
    await expect(dialog.getByText('여행사 추가 요청: 14시까지 짐 보관')).toBeVisible()
    await expect(dialog.getByRole('checkbox', { name: '레이트 체크아웃 · 호텔에 요청함' })).not.toBeChecked()
    await opsContext.close()
  })
})

test.describe('special requests on the lists', () => {
  test('agency and operations see the special requests in red on the booking row', async ({ browser }) => {
    await mock('/__edit', {
      id: 'E2E-2',
      patch: {
        specialConditions: [{ id: 'c1', kind: 'fiveStar', nights: 1, cities: [] }],
        stays: [{ id: 'E2E-2-s1', city: 'Madrid', checkIn: '2027-03-10', checkOut: '2027-03-12', stars: 4, requestTags: ['lateCheckout'] }],
        requests: 'http://ybt.gl/vru04a8l',
      },
    })
    for (const who of ['agency', 'admin'] as const) {
      const context = await browser.newContext({ deviceScaleFactor: 1 })
      await signIn(context, who)
      const page = await context.newPage()
      await page.goto('/')
      // Operations read it in the booking's workspace.
      if (who === 'admin') await page.getByRole('row').filter({ hasText: 'Claim Group' }).getByRole('button', { name: 'Claim Group' }).click()
      const box = page.getByRole('note', { name: '특별 요청 · 꼭 확인' })
      await expect(box).toBeVisible()
      await expect(box).toContainText('특별 요청 · 꼭 확인 3')
      await expect(box).toContainText('5성 호텔')
      await expect(box).toContainText('레이트 체크아웃')
      await expect(box).toContainText('http://ybt.gl/vru04a8l')
      if (who === 'agency') {
        // The order form shows the same box first, and the free-text requests right after the special conditions.
        await box.locator('xpath=ancestor::tr').getByRole('button', { name: /수정/ }).first().click()
        const dialog = page.getByRole('dialog')
        const formBox = dialog.getByRole('note', { name: '특별 요청 · 꼭 확인' })
        await expect(formBox).toContainText('특별 요청 · 꼭 확인 3')
        const top = async (l: import('@playwright/test').Locator) => (await l.boundingBox())!.y
        expect(await top(formBox)).toBeLessThan(await top(dialog.getByText('객실 타입별 수량')))
        expect(await top(dialog.getByLabel('기타 요청사항'))).toBeLessThan(await top(dialog.getByText('객실 타입별 수량')))
        await dialog.getByLabel('기타 요청사항').fill('')
        await expect(formBox).toContainText('특별 요청 · 꼭 확인 2')
      }
      await context.close()
    }
    // Spanish labels are longer: the box stays wide enough not to turn into a tall narrow column.
    for (const who of ['agency', 'admin'] as const) {
      const context = await browser.newContext({ deviceScaleFactor: 1, viewport: { width: 1400, height: 900 } })
      await context.addInitScript(() => localStorage.setItem('lang', 'es'))
      await signIn(context, who)
      const page = await context.newPage()
      await page.goto('/')
      if (who === 'admin') await page.getByRole('row').filter({ hasText: 'Claim Group' }).getByRole('button', { name: 'Claim Group' }).click()
      const box = page.getByRole('note', { name: 'Peticiones especiales · revisar' })
      await expect(box).toBeVisible()
      const size = (await box.boundingBox())!
      expect(size.width).toBeGreaterThanOrEqual(220)
      expect(size.height).toBeLessThan(150)
      await context.close()
    }
  })
})

test.describe('cancelling a confirmed booking', () => {
  test('the agency asks to cancel a confirmed, unpaid booking; operations get the cancel request', async ({ browser }) => {
    await mock('/__edit', { id: 'E2E-2', patch: { status: 'confirmed' } })
    const agencyContext = await browser.newContext({ deviceScaleFactor: 1 })
    await signIn(agencyContext, 'agency')
    const agency = await agencyContext.newPage()
    await agency.goto('/')
    const row = agency.getByRole('row').filter({ hasText: 'Claim Group' })
    await row.getByRole('button', { name: '취소 요청' }).click()
    const dialog = agency.getByRole('dialog')
    await expect(dialog).toContainText('확정된 예약입니다')
    await dialog.getByRole('textbox').fill('모객 미달로 출발 취소')
    await dialog.getByRole('checkbox').check()
    await dialog.getByRole('button', { name: '취소 요청 보내기' }).click()
    await expect(row.getByRole('button', { name: '취소 요청' })).toHaveCount(0)
    await agencyContext.close()

    const opsContext = await browser.newContext({ deviceScaleFactor: 1 })
    await signIn(opsContext, 'admin')
    const ops = await opsContext.newPage()
    await ops.goto('/')
    const opsRow = ops.getByRole('row').filter({ hasText: 'Claim Group' })
    // The action button stays locked for anyone but the assignee; the task list opens it.
    await expect(opsRow.getByRole('button', { name: '취소 요청 처리' })).toBeVisible()
    await ops.getByRole('tab', { name: /^내 할 일/ }).click()
    await ops.getByRole('region', { name: /할 일/ }).getByRole('listitem').filter({ hasText: 'Claim Group' }).filter({ hasText: '여행사 취소 요청 처리' }).getByRole('button', { name: '취소 요청 처리' }).click()
    await expect(ops.getByRole('dialog')).toContainText('고객사 취소 요청')
    await expect(ops.getByRole('dialog')).toContainText('모객 미달로 출발 취소')
    await opsContext.close()
  })
})

test.describe('cancelling a group entered by mistake', () => {
  test('in progress with no hotel blocked, the agency cancels it itself with a reason; with a block it can only ask', async ({ browser }) => {
    await mock('/__edit', { id: 'E2E-2', patch: { status: 'in_progress', negotiation: { 'E2E-2-s1': { steps: ['quoteRequested'] } } } })
    const agencyContext = await browser.newContext({ deviceScaleFactor: 1 })
    await signIn(agencyContext, 'agency')
    const agency = await agencyContext.newPage()
    await agency.goto('/')
    const row = agency.getByRole('row').filter({ hasText: 'Claim Group' })
    await row.getByRole('button', { name: '취소', exact: true }).click()
    const dialog = agency.getByRole('dialog')
    await expect(dialog).toContainText('운영팀이 호텔에 문의 중인 단체입니다')
    await dialog.getByRole('textbox').fill('잘못 넣은 주문')
    await dialog.getByRole('checkbox').check()
    await dialog.getByRole('button', { name: '예약 취소' }).click()
    await expect
      .poll(async () => (await mock('/__state')).reservations.find((x: { id: string }) => x.id === 'E2E-2').data)
      .toMatchObject({ status: 'cancelled', cancelReason: '잘못 넣은 주문' })
    await agencyContext.close()

    // A hotel already blocked: the agency can only ask operations to cancel.
    await mock('/__edit', { id: 'E2E-3', patch: { status: 'in_progress', negotiation: { 'E2E-3-s1': { steps: ['optionHeld'] } } } })
    const again = await browser.newContext({ deviceScaleFactor: 1 })
    await signIn(again, 'agency')
    const page = await again.newPage()
    await page.goto('/')
    const blocked = page.getByRole('row').filter({ hasText: 'Conflict Group' })
    await expect(blocked.getByRole('button', { name: '취소 요청' })).toBeVisible()
    await expect(blocked.getByRole('button', { name: '취소', exact: true })).toHaveCount(0)
    await again.close()
  })
})

test.describe('weekly status sheet and rooming lists', () => {
  async function xlsx(rows: (string | number | null)[][]) {
    const ExcelJS = (await import('exceljs')).default
    const wb = new ExcelJS.Workbook()
    const ws = wb.addWorksheet('10월')
    rows.forEach((r) => ws.addRow(r))
    return Buffer.from(await wb.xlsx.writeBuffer())
  }
  const iso = (days: number) => {
    const d = new Date()
    d.setDate(d.getDate() + days)
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
  }

  test('twins = guests / 2 + 2; more is always asked, fewer only from 32 days; rooming list per group', async ({ browser }) => {
    const block = { single: 3, twin: 15, triple: 0 }
    await mock('/__edit', { id: 'E2E-1', patch: { groupName: 'TON 100257 Far', rooms: block } })
    // Far from departure: more guests still add rooms.
    await mock('/__edit', { id: 'E2E-2', patch: { groupName: 'TON 100258 More', rooms: block } })
    const soon = iso(20)
    await mock('/__edit', {
      id: 'E2E-3',
      patch: {
        groupName: 'TON 100259 Soon',
        rooms: block,
        checkIn: soon,
        checkOut: iso(22),
        stays: [{ id: 'E2E-3-s1', city: 'Madrid', checkIn: soon, checkOut: iso(22), stars: 4, hotelId: 'h-e2e' }],
      },
    })
    const sheet = await xlsx([
      ['10월'],
      ['NO', '출발일', 'TOUR REF NO.', null, 'TOUR NAME', 'IN-OUT', '항공', 'PAX', 'T/C', 'CLIENT', '출확여부', 'REMARK'],
      [1, '1002', '1002', 57, '스포 9일 TW', 'BCN-BCN', 'TW', 22, 1, 'EURASIA', '', ''],
      [2, '1002', '1002', 58, '스포 9일 TW', 'BCN-BCN', 'TW', 33, 1, 'EURASIA', 'O', ''],
      [3, '1002', '1002', 59, '스포 9일 TW', 'BCN-BCN', 'TW', 22, 1, 'EURASIA', 'O', ''],
    ])

    const context = await browser.newContext({ deviceScaleFactor: 1 })
    await signIn(context, 'agency')
    const page = await context.newPage()
    await page.goto('/')
    await page.getByRole('button', { name: /모객현황표 올리기/ }).click()
    const dialog = page.getByRole('dialog')
    await dialog.locator('input[type=file]').setInputFiles({ name: 'status.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: sheet })
    const line = (name: string) => dialog.getByRole('row').filter({ hasText: name })
    await expect(line('TON 100257 Far')).toContainText('33일 이상 남아 블록 유지')
    await expect(line('TON 100257 Far').getByRole('checkbox')).not.toBeChecked()
    await expect(line('TON 100258 More').getByRole('checkbox')).toBeChecked()
    await expect(line('TON 100258 More')).toContainText('T +4')
    await expect(line('TON 100259 Soon').getByRole('checkbox')).toBeChecked()
    await expect(line('TON 100259 Soon')).toContainText('T -2')
    // The rule's numbers and choices are fixed: no box to tick or untick, no room inputs.
    for (const name of ['TON 100257 Far', 'TON 100258 More', 'TON 100259 Soon']) {
      await expect(line(name).getByRole('checkbox')).toBeDisabled()
      await expect(line(name).getByRole('spinbutton')).toHaveCount(0)
    }
    await dialog.getByRole('button', { name: '인원 3건 반영 · 객실 변경 2건' }).click()
    await expect(dialog).toBeHidden()

    const state = await (await fetch(`${MOCK}/__state`)).json()
    const data = (id: string) => state.reservations.find((r: { id: string }) => r.id === id).data
    expect(data('E2E-1').roomChange).toBeUndefined()
    expect(data('E2E-2').roomChange.to).toEqual({ single: 3, twin: 19, triple: 0 })
    expect(data('E2E-3').roomChange.to).toEqual({ single: 3, twin: 13, triple: 0 })
    // The booking follows the latest sheet at once; the hotels are then asked for it.
    expect(data('E2E-2').rooms).toEqual({ single: 3, twin: 19, triple: 0 })
    expect(data('E2E-3').rooms).toEqual({ single: 3, twin: 13, triple: 0 })

    // The final rooming list goes on the group's own row.
    const rooming = await xlsx([
      ['ROOMING LIST'],
      ['REF :', 'TON 100259'],
      ['NO.', 'ROOM TYPE', 'NAME'],
      [1, 'TWN - 1', 'KIM A'],
      [2, 'TWN - 1', 'LEE B'],
      [3, 'SGL - 1', 'PARK C'],
    ])
    await page.getByRole('row').filter({ hasText: 'TON 100259 Soon' }).getByRole('button', { name: '루밍리스트' }).click()
    const rd = page.getByRole('dialog')
    await expect(rd).toContainText('루밍리스트 올리기 · TON 100259 Soon')
    await rd.locator('input[type=file]').setInputFiles({ name: 'rooming.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: rooming })
    await expect(rd.getByRole('row').filter({ hasText: 'TON 100259 Soon' })).toBeVisible()
    await rd.getByRole('button', { name: /건 반영/ }).click()
    await expect(rd).toBeHidden()
    // The file is uploaded first, then the booking is saved.
    await expect
      .poll(async () => (await (await fetch(`${MOCK}/__state`)).json()).reservations.find((r: { id: string }) => r.id === 'E2E-3').data.roomChange.to)
      .toEqual({ single: 1, twin: 1, triple: 0 })

    // More than 32 days out a rooming list cannot reduce the twins held.
    await page.getByRole('row').filter({ hasText: 'TON 100257 Far' }).getByRole('button', { name: '루밍리스트' }).click()
    const far = page.getByRole('dialog')
    await far.locator('input[type=file]').setInputFiles({ name: 'rooming.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: rooming })
    await expect(far.getByRole('alert')).toContainText('출발 확정 전에는 출발 32일 전까지 트윈을 줄일 수 없습니다')
    await expect(far.getByRole('button', { name: /건 반영/ })).toBeDisabled()
    await page.keyboard.press('Escape')

    // Nor can the order form.
    await page.getByRole('row').filter({ hasText: 'TON 100257 Far' }).getByRole('button', { name: '수정' }).click()
    const form = page.getByRole('dialog')
    const twin = form.getByRole('spinbutton').nth(1)
    await twin.fill('12')
    await form.getByRole('button', { name: '수정 저장' }).click()
    await expect(form.getByRole('alert')).toContainText('출발 확정 전에는 출발 32일 전까지 트윈을 줄일 수 없습니다')
    await context.close()
  })
})

test.describe('status sheet pasted from Excel', () => {
  test('a copied range works like the file; the row buttons stay inside the table', async ({ browser }) => {
    await mock('/__edit', { id: 'E2E-2', patch: { groupName: 'TON 100258 More', rooms: { single: 3, twin: 15, triple: 0 } } })
    const context = await browser.newContext({ deviceScaleFactor: 1, viewport: { width: 1400, height: 900 } })
    await signIn(context, 'agency')
    const page = await context.newPage()
    await page.goto('/')

    // Every action button of a row fits in the visible table.
    const row = page.getByRole('row').filter({ hasText: 'TON 100258 More' })
    const table = await page.getByRole('table').first().boundingBox()
    const rooming = await row.getByRole('button', { name: '루밍리스트' }).boundingBox()
    expect(rooming!.x + rooming!.width).toBeLessThanOrEqual(table!.x + table!.width)

    await page.getByRole('button', { name: /모객현황표 올리기/ }).click()
    const dialog = page.getByRole('dialog')
    const text = 'NO\t출발일\tTOUR REF NO.\t\tTOUR NAME\tIN-OUT\t항공\tPAX\tT/C\r\n31\t2026-10-02\t1002\t58\t스포 9일 TW\tBCN-BCN\tTW\t33\t1\r\n'
    await dialog.getByLabel('또는 엑셀에서 복사해 붙여넣기').evaluate((el, value) => {
      const data = new DataTransfer()
      data.setData('text/plain', value)
      el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }))
    }, text)
    await expect(dialog).toContainText('붙여넣은 모객현황표')
    await expect(dialog.getByRole('row').filter({ hasText: 'TON 100258 More' })).toContainText('T +4')
    await dialog.getByRole('button', { name: '인원 1건 반영 · 객실 변경 1건' }).click()
    await expect(dialog).toBeHidden()
    const state = await (await fetch(`${MOCK}/__state`)).json()
    expect(state.reservations.find((r: { id: string }) => r.id === 'E2E-2').data.roomChange.to).toEqual({ single: 3, twin: 19, triple: 0 })
    await context.close()
  })
})

test.describe('출확 (departure confirmed) on the status sheet', () => {
  test('a circled group is reduced by the rule even far out, and both sides see that a deposit is fine', async ({ browser }) => {
    // E2E-2 departs 2027-03-10, far more than 32 days away.
    await mock('/__edit', { id: 'E2E-2', patch: { groupName: 'TON 0119 96 OZR', rooms: { single: 3, twin: 15, triple: 0 } } })
    await mock('/__edit', { id: 'E2E-1', patch: { groupName: 'TON 0117 25 OZR', rooms: { single: 3, twin: 15, triple: 0 }, pax: 12 } })
    const context = await browser.newContext({ deviceScaleFactor: 1, viewport: { width: 1400, height: 900 } })
    await signIn(context, 'agency')
    const page = await context.newPage()
    await page.goto('/')
    await page.getByRole('button', { name: /모객현황표 올리기/ }).click()
    const dialog = page.getByRole('dialog')
    const paste = (value: { text: string; html?: string }) =>
      dialog.getByLabel('또는 엑셀에서 복사해 붙여넣기').evaluate((el, v) => {
        const data = new DataTransfer()
        data.setData('text/plain', v.text)
        if (v.html) data.setData('text/html', v.html)
        el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }))
      }, value)
    // Copied without the header row: 0119 has a RED circle, 0117 a black one (not 출확).
    const cells = (mmdd: string, seq: string, pax: number) => [5, '2027-03-10', mmdd, seq, '스포 9일 OZ', 'MAD-BCN', 'OZ', pax, 1, '', 'MD', 'EURASIA']
    const td = (v: string | number) => `<td>${v}</td>`
    const html = `<html><head><style><!--
.xl66 {color:red;}
.xl67 {color:windowtext;}
--></style></head><body><table>
<tr>${cells('0119', '96', 7).map(td).join('')}<td class=xl66>●</td><td>S</td><td></td></tr>
<tr>${cells('0117', '25', 10).map(td).join('')}<td class=xl67>●</td><td>S</td><td></td></tr>
</table></body></html>`
    const text = [[...cells('0119', '96', 7), '●', 'S', ''], [...cells('0117', '25', 10), '●', 'S', '']].map((r) => r.join('\t')).join('\r\n')

    // Without colours a ● could be black: nothing is taken as 출확 and the screen says so.
    await paste({ text })
    await expect(dialog.getByRole('alert')).toContainText('빨간 동그라미(출확)를 구분하지 못했습니다')
    await expect(dialog.getByRole('row').filter({ hasText: 'TON 0119 96 OZR' })).toContainText('33일 이상 남아 블록 유지')
    await dialog.getByRole('button', { name: '다른 파일' }).click()

    await paste({ text, html })
    const confirmed = dialog.getByRole('row').filter({ hasText: 'TON 0119 96 OZR' })
    await expect(confirmed).toContainText('출확')
    await expect(confirmed).toContainText('T -9')
    await expect(confirmed).toContainText('출발 확정(출확)이라 감실')
    await expect(confirmed).toContainText('출발 확정 표시 저장')
    // Not circled: more than 32 days out, the block stays.
    await expect(dialog.getByRole('row').filter({ hasText: 'TON 0117 25 OZR' })).toContainText('33일 이상 남아 블록 유지')
    await dialog.getByRole('button', { name: '인원 2건 반영 · 객실 변경 1건' }).click()
    await expect(dialog).toBeHidden()

    const state = await (await fetch(`${MOCK}/__state`)).json()
    const saved = state.reservations.find((r: { id: string }) => r.id === 'E2E-2').data
    expect(saved.roomChange.to).toEqual({ single: 3, twin: 6, triple: 0 })
    expect(saved.departureConfirmed.by).toBe('agency')
    expect(state.reservations.find((r: { id: string }) => r.id === 'E2E-1').data.departureConfirmed).toBeUndefined()
    // Every group on the sheet gets its head count, even when its rooms stay as they are.
    expect(state.reservations.find((r: { id: string }) => r.id === 'E2E-1').data.pax).toBe(10)
    const held = page.getByRole('row').filter({ hasText: 'TON 0117 25 OZR' })
    await expect(held).toContainText('현재 인원10명')
    await expect(held).toContainText('▼ -2')
    await expect(held).toContainText('직전 12명')

    await expect(page.getByRole('row').filter({ hasText: 'TON 0119 96 OZR' })).toContainText('출발 확정 · 디파짓 가능')
    await expect(page.getByRole('row').filter({ hasText: 'TON 0117 25 OZR' })).not.toContainText('디파짓')
    await context.close()

    const opsContext = await browser.newContext({ deviceScaleFactor: 1, viewport: { width: 1400, height: 900 } })
    await signIn(opsContext, 'admin')
    const ops = await opsContext.newPage()
    await ops.goto('/')
    const opsRow = ops.getByRole('row').filter({ hasText: 'TON 0119 96 OZR' })
    await expect(opsRow).toContainText('현재 인원7명')
    await opsRow.getByRole('button', { name: 'TON 0119 96 OZR' }).click()
    await expect(ops.getByRole('dialog', { name: 'TON 0119 96 OZR' })).toContainText('출발 확정 · 디파짓 가능')
    await ops.keyboard.press('Escape')
    await expect(ops.getByRole('row').filter({ hasText: 'TON 0117 25 OZR' })).toContainText('▼ -2')
    await opsContext.close()
  })
})

test.describe('KCT groups (date only in the name)', () => {
  test('a red-circled KCT line reaches its booking by date and route', async ({ browser }) => {
    // E2E-2 departs 2027-03-10.
    await mock('/__edit', { id: 'E2E-2', patch: { groupName: 'KCT 0310 LM', rooms: { single: 3, twin: 15, triple: 0 } } })
    const context = await browser.newContext({ deviceScaleFactor: 1, viewport: { width: 1400, height: 900 } })
    await signIn(context, 'agency')
    const page = await context.newPage()
    await page.goto('/')
    await page.getByRole('button', { name: /모객현황표 올리기/ }).click()
    const dialog = page.getByRole('dialog')
    const cells = [3, '2027-03-10', '0310', '41', '스포 9일 KE', 'LIS-MAD', 'KE', 9, 1, '', 'MD', 'EURASIA']
    const html = `<style>.xl66 {color:#FF0000;}</style><table><tr>${cells.map((v) => `<td>${v}</td>`).join('')}<td class=xl66>●</td><td>S</td><td></td></tr></table>`
    const text = [...cells, '●', 'S', ''].join('\t')
    await dialog.getByLabel('또는 엑셀에서 복사해 붙여넣기').evaluate((el, v) => {
      const data = new DataTransfer()
      data.setData('text/plain', v.text)
      data.setData('text/html', v.html)
      el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }))
    }, { text, html })
    const row = dialog.getByRole('row').filter({ hasText: 'KCT 0310 LM' })
    await expect(row).toContainText('출발일·구간으로 연결 (현황표 031041)')
    await expect(row).toContainText('출확')
    // 9 guests: 5 + 2 spare = 7 twins, reduced even far out because the departure is confirmed.
    await expect(row).toContainText('T -8')
    await dialog.getByRole('button', { name: '인원 1건 반영 · 객실 변경 1건' }).click()
    await expect(dialog).toBeHidden()
    await expect
      .poll(async () => (await (await fetch(`${MOCK}/__state`)).json()).reservations.find((r: { id: string }) => r.id === 'E2E-2').data.roomChange?.to)
      .toEqual({ single: 3, twin: 7, triple: 0 })
    await context.close()
  })
})

test.describe('D-30 출확 check', () => {
  test('operations ask the agency; the agency confirms the departure and the alarm goes away', async ({ browser }) => {
    const iso = (days: number) => {
      const d = new Date()
      d.setDate(d.getDate() + days)
      return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
    }
    const soon = iso(25)
    await mock('/__edit', {
      id: 'E2E-3',
      patch: {
        groupName: 'TON 0103 77 Soon',
        checkIn: soon,
        checkOut: iso(27),
        stays: [{ id: 'E2E-3-s1', city: 'Madrid', checkIn: soon, checkOut: iso(27), stars: 4, hotelId: 'h-e2e' }],
        pax: 18,
      },
    })
    const opsContext = await browser.newContext({ deviceScaleFactor: 1, viewport: { width: 1400, height: 900 } })
    await signIn(opsContext, 'admin')
    const ops = await opsContext.newPage()
    await ops.goto('/')
    const panel = ops.getByRole('region', { name: /출확 확인 필요 · 출발 30일 이내/ })
    await expect(panel).toContainText('TON 0103 77 Soon')
    await expect(panel).toContainText('D-25')
    // Groups further out are not in the list.
    await expect(panel).not.toContainText('E2E-1')
    await panel.getByRole('button', { name: '고객사에 확인 요청' }).click()
    await expect(panel).toContainText('확인 요청함')
    await expect
      .poll(async () => (await (await fetch(`${MOCK}/__state`)).json()).reservations.find((r: { id: string }) => r.id === 'E2E-3').data.departureCheck?.askedAt)
      .toBeTruthy()
    await opsContext.close()

    const context = await browser.newContext({ deviceScaleFactor: 1, viewport: { width: 1400, height: 900 } })
    await signIn(context, 'agency')
    const page = await context.newPage()
    await page.goto('/')
    const banner = page.getByRole('region', { name: /출발 확정 여부를 알려주세요/ })
    const line = banner.getByRole('listitem').filter({ hasText: 'TON 0103 77 Soon' })
    await expect(line).toContainText('운영팀 확인 요청')
    await expect(line.getByRole('button', { name: '출발 안 함 (취소)' })).toBeVisible()
    await line.getByRole('button', { name: '출발 확정' }).click()
    const dialog = page.getByRole('dialog')
    await expect(dialog).toContainText('되돌릴 수 없습니다')
    await dialog.getByRole('button', { name: '출발 확정하기' }).click()
    await expect(banner).toBeHidden()
    const row = page.getByRole('row').filter({ hasText: 'TON 0103 77 Soon' })
    await expect(row).toContainText('출발 확정 · 디파짓 가능')
    await expect(row.getByRole('button', { name: '출발 확정' })).toHaveCount(0)
    await expect
      .poll(async () => (await (await fetch(`${MOCK}/__state`)).json()).reservations.find((r: { id: string }) => r.id === 'E2E-3').data.departureConfirmed?.by)
      .toBe('agency')
    await context.close()
  })
})

test.describe('order file and the block rule from the first day', () => {
  test('operations open the 수배서 from the booking; an order not yet in progress keeps its 15 twins', async ({ browser }) => {
    await mock('/__edit', {
      id: 'E2E-2',
      patch: {
        status: 'pending',
        groupName: 'TON 0119 96 OZR',
        rooms: { single: 3, twin: 15, triple: 0 },
        orderFile: { name: 'N.BKG_1월.xlsx', size: 2048, path: 'order/abc.xlsx' },
        orderSheet: '0119',
      },
    })
    const opsContext = await browser.newContext({ deviceScaleFactor: 1 })
    await signIn(opsContext, 'admin')
    const ops = await opsContext.newPage()
    await ops.goto('/')
    await ops.getByRole('row').filter({ hasText: 'TON 0119 96 OZR' }).getByRole('button', { name: 'TON 0119 96 OZR' }).click()
    await expect(ops.getByRole('dialog', { name: 'TON 0119 96 OZR' }).getByRole('button', { name: /수배서 · 시트 0119/ })).toBeVisible()
    await opsContext.close()

    const context = await browser.newContext({ deviceScaleFactor: 1 })
    await signIn(context, 'agency')
    const page = await context.newPage()
    await page.goto('/')
    const row = page.getByRole('row').filter({ hasText: 'TON 0119 96 OZR' })
    await expect(row.getByRole('button', { name: '수배서' })).toBeVisible()
    await row.getByRole('button', { name: '수정' }).click()
    const form = page.getByRole('dialog')
    await form.getByRole('spinbutton').nth(1).fill('7')
    await form.getByRole('button', { name: '수정 저장' }).click()
    await expect(form.getByRole('alert')).toContainText('출발 확정 전에는 출발 32일 전까지 트윈을 줄일 수 없습니다')
    await context.close()
  })
})


test.describe('hotel rates in the hotel record', () => {
  test('a new hotel has no city chosen beforehand: it is not saved until one is picked', async ({ page, context }) => {
    await signIn(context, 'admin')
    await page.goto('/')
    await page.getByRole('tab', { name: '호텔 & 견적 DB' }).or(page.getByRole('button', { name: '호텔 & 견적 DB' })).first().click()
    await page.getByRole('button', { name: '호텔 등록' }).first().click()
    const form = page.getByRole('dialog')
    await expect(form.locator('#h-city')).toContainText('도시를 선택하세요')
    await form.locator('#h-name-es').fill('Imperial Casablanca')
    await form.getByRole('button', { name: '저장' }).last().click()
    await expect(form.getByText('투숙 도시를 입력해 주세요')).toBeVisible()
    const state = await (await fetch(`${MOCK}/__state`)).json()
    expect(state.hotels.some((h: { data: { nameEs: string } }) => h.data.nameEs === 'Imperial Casablanca')).toBe(false)
  })

  test('hotels can be filtered by star rating, with the count of each', async ({ page, context }) => {
    await signIn(context, 'admin')
    await page.goto('/')
    await page.getByRole('tab', { name: '호텔 & 견적 DB' }).or(page.getByRole('button', { name: '호텔 & 견적 DB' })).first().click()
    const rows = page.getByRole('button', { name: /^수정: / })
    await expect(rows).toHaveCount(3)
    await page.getByRole('combobox', { name: '호텔 등급' }).click()
    await expect(page.getByRole('option', { name: '4★ (1)' })).toBeVisible()
    await page.getByRole('option', { name: '5★ (1)' }).click()
    await expect(rows).toHaveCount(1)
    await expect(page.getByRole('button', { name: '수정: Hotel Segundo' })).toBeVisible()
    await page.getByRole('combobox', { name: '호텔 등급' }).click()
    await page.getByRole('option', { name: '전체 등급' }).click()
    await expect(rows).toHaveCount(3)
  })

  test('FOC is chosen: none, per rooms or per guests, with the room given free', async ({ page, context }) => {
    await signIn(context, 'admin')
    await page.goto('/')
    await page.getByRole('tab', { name: '호텔 & 견적 DB' }).or(page.getByRole('button', { name: '호텔 & 견적 DB' })).first().click()
    await page.getByRole('button', { name: '수정: Hotel Prueba' }).click()
    const form = page.getByRole('dialog')
    const basis = form.getByRole('radiogroup', { name: 'FOC 기준' })
    await expect(basis.getByRole('radio', { name: '없음' })).toBeChecked()
    await basis.getByText('인원 수', { exact: true }).click()
    await form.getByLabel('기준 수 (N실/N명당)').fill('20')
    await form.getByLabel('무료 객실 수').fill('1')
    await form.getByPlaceholder('FOC 메모').fill('solo guía y/o conductor')
    await form.screenshot({ path: 'test-results/foc-form.png' })
    await form.getByRole('button', { name: '저장' }).last().click()
    await expect(form).toBeHidden()
    await expect
      .poll(async () => (await mock('/__state')).hotels.find((h: { id: string }) => h.id === 'h-e2e').data.foc)
      .toEqual({ every: 20, free: 1, basis: 'persons', note: 'solo guía y/o conductor' })
  })

  test('a rate change needs every term, the hotel email capture and a confirmation; a later change asks again', async ({ page, context }) => {
    await signIn(context, 'admin')
    await page.goto('/')
    await page.getByRole('tab', { name: '호텔 & 견적 DB' }).or(page.getByRole('button', { name: '호텔 & 견적 DB' })).first().click()
    await page.getByRole('button', { name: '수정: Hotel Segundo' }).click()
    const form = page.getByRole('dialog')
    // Nothing about the rates changed: no extra fields are asked.
    await expect(form.getByText('저장될 요금')).toHaveCount(0)
    // A per-person price typed as the twin rate is caught at once.
    await form.getByLabel('Twin (더블 포함)').fill('12')
    await expect(form.getByText(/트윈 .*12.*너무 낮습니다/)).toBeVisible()
    await form.getByLabel('Twin (더블 포함)').fill('115')
    await form.getByRole('button', { name: '저장' }).last().click()
    const alert = form.getByRole('alert')
    await expect(alert).toContainText('요금 적용 기간')
    await expect(alert).toContainText('IVA 포함 여부')
    await expect(alert).toContainText('호텔 메일 캡쳐')
    await expect(alert).toContainText('요약 확인 체크')
    await expect(form).toBeVisible()

    await form.getByLabel('요금 적용 기간 · 시작').fill('2027-01-01')
    await form.getByLabel('요금 적용 기간 · 종료').fill('2027-03-31')
    await form.getByRole('radiogroup', { name: '요금의 식사 기준' }).getByRole('radio', { name: '룸 온리 (RO)' }).check({ force: true })
    await form.getByLabel('조식 별도 요금 (1인 1박)').fill('14')
    await form.getByRole('radiogroup', { name: '부가세 IVA 10%' }).getByRole('radio', { name: '포함' }).check({ force: true })
    await form.getByRole('radiogroup', { name: '도시세 (Tasa turística)' }).getByRole('radio', { name: '별도' }).check({ force: true })
    await form.getByLabel('1인 1박 시티택스 (€)').fill('3')
    await form.getByLabel('요금이 적힌 호텔 메일 캡쳐 (필수)').setInputFiles({ name: 'tarifas.png', mimeType: 'image/png', buffer: Buffer.from('89504e47', 'hex') })
    await expect(form.getByRole('button', { name: 'tarifas.png' })).toBeVisible()
    const summary = form.getByRole('region', { name: /저장될 요금/ })
    await expect(summary).toContainText('트윈')
    await expect(summary).toContainText('115')
    const confirm = summary.getByRole('checkbox')
    await confirm.check()
    // Changing an amount after confirming asks for the check again.
    await form.getByLabel('Triple').fill('150')
    await expect(confirm).not.toBeChecked()
    await confirm.check()
    await form.getByRole('button', { name: '저장' }).last().click()
    await expect(form).toBeHidden()
    const state = await (await fetch(`${MOCK}/__state`)).json()
    const saved = state.hotels.find((h: { id: string }) => h.id === 'h-e2e-2').data
    expect(saved).toMatchObject({
      rates: { single: 90, twin: 115, triple: 150 },
      ratesValidFrom: '2027-01-01',
      ratesValidTo: '2027-03-31',
      ratesIncludeBreakfast: false,
      breakfastPrice: 14,
      ratesIncludeVat: true,
      cityTax: { amount: 3 },
      ratesEvidence: { name: 'tarifas.png' },
    })
    expect(saved.ratesUpdatedAt).toBeTruthy()
    expect(saved.ratesUpdatedBy).toBeTruthy()
  })
})

test.describe('hotels an agency does not allow', () => {
  test('marked in the hotel list, set and lifted in the hotel form; the hotel is never asked about those groups', async ({ page, context }) => {
    const me = { id: USERS.admin.id, name: 'Ops Uno' }
    for (const [id, name] of [
      ['E2E-1', 'KCT 0310 LM'],
      ['E2E-2', 'TON 0310 05 TW'],
    ]) {
      await mock('/__edit', {
        id,
        patch: {
          groupName: name,
          status: 'pending',
          assignee: me,
          stays: [{ id: `${id}-s1`, city: 'Madrid', checkIn: '2027-03-10', checkOut: '2027-03-12', stars: 4, owner: me }],
          negotiation: {},
        },
      })
    }
    await signIn(context, 'admin')
    await page.goto('/')
    await page.getByRole('tab', { name: '호텔 & 견적 DB' }).or(page.getByRole('button', { name: '호텔 & 견적 DB' })).first().click()
    const segundo = page.getByRole('row').filter({ hasText: 'Hotel Segundo' })
    await expect(segundo.getByText('KCT 금지')).toBeVisible()
    await page.getByRole('checkbox', { name: '금지 호텔만' }).check()
    await expect(page.getByRole('button', { name: /^수정: / })).toHaveCount(1)

    // Ban TON too, except TW groups.
    await page.getByRole('button', { name: '수정: Hotel Segundo' }).click()
    const form = page.getByRole('dialog')
    await expect(form.getByRole('checkbox', { name: 'KCT 단체 금지' })).toBeChecked()
    await form.getByRole('checkbox', { name: 'TON 단체 금지' }).check()
    await form.getByLabel(/^TON · 예외 코드/).fill('TON TW')
    await form.getByRole('button', { name: '저장' }).last().click()
    await expect(form).toBeHidden()
    await expect(segundo.getByText('TON (TW 제외) 금지')).toBeVisible()
    let saved = (await (await fetch(`${MOCK}/__state`)).json()).hotels.find((h: { id: string }) => h.id === 'h-e2e-2').data
    expect(saved.bans).toMatchObject([{ brand: 'KCT' }, { brand: 'TON', except: ['TW'] }])
    expect(saved.banHistory).toMatchObject([{ brand: 'TON', action: 'ban', except: ['TW'] }])

    // Inquiries: the KCT group is not offered to Hotel Segundo; the TW group (exception) is.
    await page.getByRole('tab', { name: '호텔 문의' }).click()
    await page.getByRole('combobox', { name: /문의할 호텔/ }).click()
    await page.getByRole('option', { name: /Hotel Segundo/ }).click()
    await expect(page.getByRole('button', { name: '메일 만들기 (1팀)' })).toBeVisible()
    await expect(page.getByRole('checkbox', { name: 'KCT 0310 LM 2027-03-10' })).toBeDisabled()
    await expect(page.getByText(/이 호텔 금지 · KCT 금지/)).toBeVisible()

    // Lift the KCT ban: the group can be asked again.
    await page.getByRole('tab', { name: '호텔 & 견적 DB' }).or(page.getByRole('button', { name: '호텔 & 견적 DB' })).first().click()
    await page.getByRole('button', { name: '수정: Hotel Segundo' }).click()
    await form.getByRole('checkbox', { name: 'KCT 단체 금지' }).uncheck()
    await form.getByRole('button', { name: '저장' }).last().click()
    await expect(form).toBeHidden()
    saved = (await (await fetch(`${MOCK}/__state`)).json()).hotels.find((h: { id: string }) => h.id === 'h-e2e-2').data
    expect(saved.bans).toMatchObject([{ brand: 'TON', except: ['TW'] }])
    expect(saved.banHistory.map((c: { brand: string; action: string }) => `${c.brand}:${c.action}`)).toEqual(['TON:ban', 'KCT:lift'])
    await page.getByRole('tab', { name: '호텔 문의' }).click()
    await page.getByRole('combobox', { name: /문의할 호텔/ }).click()
    await page.getByRole('option', { name: /Hotel Segundo/ }).click()
    await expect(page.getByRole('button', { name: '메일 만들기 (2팀)' })).toBeVisible()
  })
})

test.describe('hotels a wholesaler handles', () => {
  test('set in the hotel form; the contact is not a mail link and no email can be opened to the hotel', async ({ page, context }) => {
    const me = { id: USERS.admin.id, name: 'Ops Uno' }
    await mock('/__edit', {
      id: 'E2E-2',
      patch: {
        groupName: 'TON 0310 05 TW',
        status: 'pending',
        assignee: me,
        stays: [{ id: 'E2E-2-s1', city: 'Madrid', checkIn: '2027-03-10', checkOut: '2027-03-12', stars: 4, owner: me }],
        negotiation: {},
      },
    })
    await signIn(context, 'admin')
    await page.goto('/')
    await page.getByRole('tab', { name: '호텔 & 견적 DB' }).or(page.getByRole('button', { name: '호텔 & 견적 DB' })).first().click()
    const segundo = page.getByRole('row').filter({ hasText: 'Hotel Segundo' })
    await expect(segundo.getByRole('link', { name: 'reservas@hotel.test' })).toBeVisible()

    await page.getByRole('button', { name: '수정: Hotel Segundo' }).click()
    const form = page.getByRole('dialog')
    await form.getByRole('radiogroup', { name: '관리 회사' }).getByText('LUSANOVA').click()
    await form.getByRole('button', { name: '저장' }).last().click()
    await expect(form).toBeHidden()
    const saved = (await (await fetch(`${MOCK}/__state`)).json()).hotels.find((h: { id: string }) => h.id === 'h-e2e-2').data
    expect(saved.managedBy).toBe('LUSANOVA')
    await expect(segundo.getByTestId('managed-badge')).toHaveText('LUSANOVA 관리')
    await expect(segundo.getByRole('link', { name: 'reservas@hotel.test' })).toHaveCount(0)
    await expect(segundo.getByTestId('blocked-email')).toHaveText('reservas@hotel.test')

    // The inquiry email can be written and copied, but not opened to the hotel.
    await page.getByRole('tab', { name: '호텔 문의' }).click()
    await page.getByRole('combobox', { name: /문의할 호텔/ }).click()
    await page.getByRole('option', { name: /Hotel Segundo/ }).click()
    await page.getByRole('button', { name: '메일 만들기 (1팀)' }).click()
    const mail = page.getByRole('dialog')
    await expect(mail.getByRole('button', { name: 'LUSANOVA 관리 호텔 · 직접 메일 금지' })).toBeDisabled()
    await expect(mail.getByText('reservas@hotel.test')).toHaveCount(0)
  })
})

test.describe('hotel meals, agency comments and the month filter', () => {
  test('meal fields are saved; comments stay between operations and that agency; lists filter by month', async ({ browser }) => {
    const opsContext = await browser.newContext({ deviceScaleFactor: 1 })
    await signIn(opsContext, 'admin')
    const ops = await opsContext.newPage()
    await ops.goto('/')
    await ops.getByRole('tab', { name: '호텔 & 견적 DB' }).or(ops.getByRole('button', { name: '호텔 & 견적 DB' })).first().click()
    // A hotel with missing fields is marked, and its edit and delete buttons stay on screen.
    await expect(ops.getByRole('row').filter({ hasText: 'Hotel Prueba' }).getByText('정보 입력 필요', { exact: true })).toBeVisible()
    await expect(ops.getByRole('button', { name: '수정: Hotel Prueba' })).toBeInViewport()
    await expect(ops.getByRole('button', { name: /^호텔 삭제: Hotel Prueba$/ })).toBeInViewport()
    const imported = ops.getByRole('row').filter({ hasText: 'HOTEL IMPORTADO SOLO NOMBRE' })
    await expect(imported).toContainText('등급 확인')
    await expect(imported.getByRole('button', { name: '수정: HOTEL IMPORTADO SOLO NOMBRE' })).toBeInViewport()
    await expect(imported.getByRole('button', { name: '호텔 삭제: HOTEL IMPORTADO SOLO NOMBRE' })).toBeInViewport()
    // Listed by hotel name, A to Z.
    await expect
      .poll(async () => (await ops.getByRole('button', { name: /^수정: / }).evaluateAll((els) => els.map((e) => e.getAttribute('aria-label')))))
      .toEqual(['수정: HOTEL IMPORTADO SOLO NOMBRE', '수정: Hotel Prueba', '수정: Hotel Segundo'])
    await ops.getByRole('button', { name: '수정: Hotel Prueba' }).click()
    const form = ops.getByRole('dialog')
    await expect(form.getByText('체크인 / 체크아웃 시간')).toHaveCount(0)
    await form.getByLabel('조식 시간 ①').fill('07:00')
    await form.getByLabel('조식 시간 ②').fill('10:00')
    await form.getByLabel('석식 시간 ①').fill('19:30')
    await form.getByLabel('석식 시간 ②').fill('22:00')
    await form.getByLabel('석식 비용 (서플, 1인 €)').fill('25')
    await form.getByRole('radio', { name: '뷔페' }).click()
    await form.getByRole('button', { name: '저장' }).last().click()
    await expect(form).toBeHidden()
    const state = await (await fetch(`${MOCK}/__state`)).json()
    const saved = state.hotels.find((h: { id: string }) => h.id === 'h-e2e').data
    expect(saved).toMatchObject({ breakfastFrom: '07:00', breakfastTo: '10:00', dinnerFrom: '19:30', dinnerTo: '22:00', dinnerPrice: 25, dinnerMenu: 'buffet' })
    await opsContext.close()

    await mock('/__edit', { id: 'E2E-3', patch: { checkIn: '2027-05-02', checkOut: '2027-05-04', stays: [{ id: 'E2E-3-s1', city: 'Madrid', checkIn: '2027-05-02', checkOut: '2027-05-04', stars: 4, hotelId: 'h-e2e' }] } })
    const context = await browser.newContext({ deviceScaleFactor: 1 })
    await signIn(context, 'agency')
    const page = await context.newPage()
    await page.goto('/')

    // Month filter.
    await expect(page.getByRole('row').filter({ hasText: 'Conflict Group' })).toBeVisible()
    await page.getByLabel('출발 월').selectOption('2027-03')
    await expect(page.getByRole('row').filter({ hasText: 'Conflict Group' })).toHaveCount(0)
    await expect(page.getByRole('row').filter({ hasText: 'Claim Group' })).toBeVisible()
    await page.getByLabel('출발 월').selectOption('2027-05')
    await expect(page.getByRole('row').filter({ hasText: 'Conflict Group' })).toBeVisible()
    await page.getByLabel('출발 월').selectOption('all')

    // Hotel info from the booking (Proof Group: booked): meals, and only this agency's comments.
    await page.getByRole('row').filter({ hasText: 'Proof Group' }).getByRole('button', { name: 'Hotel Prueba', exact: true }).click()
    const info = page.getByRole('dialog')
    await expect(info).toContainText('조식 07:00–10:00')
    await expect(info).toContainText('석식 19:30–22:00 · 뷔페 · 1인')
    await expect(info).toContainText('라이크로컬 운영팀과 우리 회사만 볼 수 있습니다')
    await expect(info).not.toContainText('OTHER AGENCY SECRET')
    await info.getByRole('textbox').fill('석식 뷔페 만족')
    await info.getByRole('button', { name: '등록' }).click()
    await expect(info).toContainText('석식 뷔페 만족')
    await context.close()

    // Operations see every agency's thread and answer.
    const opsContext2 = await browser.newContext({ deviceScaleFactor: 1 })
    await signIn(opsContext2, 'admin')
    const ops2 = await opsContext2.newPage()
    await ops2.goto('/')
    await ops2.getByRole('row').filter({ hasText: 'Claim Group' }).getByRole('button', { name: 'Hotel Prueba', exact: true }).click()
    const opsInfo = ops2.getByRole('dialog')
    await expect(opsInfo).toContainText('석식 뷔페 만족')
    await expect(opsInfo).toContainText('OTHER AGENCY SECRET')
    await opsInfo.getByPlaceholder('이 고객사에 답변').first().fill('감사합니다')
    await opsInfo.getByRole('button', { name: '등록' }).first().click()
    await expect(opsInfo).toContainText('감사합니다')
    await opsContext2.close()
  })
})

test.describe('booked hotels in the pipeline', () => {
  test('operations see which hotels are confirmed (block secured) and how many', async ({ page, context }) => {
    await mock('/__edit', {
      id: 'E2E-3',
      patch: {
        status: 'in_progress',
        stays: [
          { id: 'E2E-3-s1', city: 'Madrid', checkIn: '2027-05-02', checkOut: '2027-05-03', stars: 4, hotelId: 'h-e2e' },
          { id: 'E2E-3-s2', city: 'Toledo', checkIn: '2027-05-03', checkOut: '2027-05-04', stars: 4 },
        ],
        negotiation: { 'E2E-3-s1': { steps: ['quoteRequested', 'quoteReceived', 'termsAgreed', 'optionHeld'] } },
      },
    })
    await signIn(context, 'admin')
    await page.goto('/')
    const row = rowOf(page, 'E2E-3')
    await expect(row.getByText('블록 확보 1/2')).toBeVisible()
    await expect(row.getByText('객실 블록 확보', { exact: true })).toHaveCount(1)
    await expect(row.getByRole('listitem').filter({ hasText: 'Hotel Prueba' })).toContainText('객실 블록 확보')
  })
})

test.describe('hotel details for agencies', () => {
  test('an agency sees a booked hotel in full, but never our commission, notes or bank history', async ({ page, context }) => {
    await signIn(context, 'agency')
    const hotels = page.waitForResponse((r) => r.url().includes('/rpc/visible_hotels'))
    await page.goto('/')
    const sent = JSON.stringify(await (await hotels).json())
    expect(sent).not.toContain('NOTA INTERNA SECRETA')
    expect(sent).not.toContain('HISTORIAL SECRETO')

    // Proof Group's hotel is booked (block secured): its working details are shown.
    const booked = page.getByRole('row').filter({ hasText: 'Proof Group' })
    await expect(booked.getByRole('listitem').filter({ hasText: 'Hotel Prueba' })).toContainText('객실 블록 확보')
    await booked.getByRole('button', { name: 'Hotel Prueba', exact: true }).click()
    const info = page.getByRole('dialog')
    await expect(info.getByRole('region', { name: '호텔 상세 정보' })).toBeVisible()
    await expect(info).toContainText('reservas@hotel.test')
    await expect(info).toContainText('ES91 2100 0418 4502 0005 1332')
    await expect(info).toContainText('Sin gastos hasta 15 dias antes')
    await expect(info).not.toContainText('수수료')
    await expect(info).not.toContainText('NOTA INTERNA')
    await page.keyboard.press('Escape')

    // Claim Group's hotel is only being negotiated: the agency sees "(협의중)", never the name.
    const claim = page.getByRole('row').filter({ hasText: 'Claim Group' })
    await expect(claim.getByText('(협의중)')).toBeVisible()
    await expect(claim).not.toContainText('Hotel Prueba')
    await expect(claim.getByRole('button', { name: 'Hotel Prueba', exact: true })).toHaveCount(0)
  })
})

test.describe('agency approval of booked hotels', () => {
  test('the confirmation schedule: operations see the request email, both see the automatic confirmation', async ({ browser }) => {
    await mock('/__edit', {
      id: 'E2E-3',
      patch: {
        confirmMail: { queuedAt: '2026-12-16T06:00:00Z', autoOn: '2027-04-02', sentAt: '2026-12-16T06:20:00Z', from: 'reservas6@toneurasia.com', fromName: 'Yasmine Benyahya' },
        autoConfirmed: { at: '2027-04-02T06:00:00Z', stays: ['E2E-3-s1'] },
        departureConfirmed: { at: '2027-04-02T06:00:00Z', by: 'auto' },
      },
    })
    for (const who of ['admin', 'agency'] as const) {
      const context = await browser.newContext()
      await signIn(context, who)
      const page = await context.newPage()
      await page.goto('/')
      const row = rowOf(page, 'E2E-3')
      await expect(row).toContainText('04.02 자동 확정 (고객사 답 없음)')
      if (who === 'admin') await expect(row).toContainText('고객사 확정 요청 메일 12.16 발송 · Yasmine Benyahya')
      else await expect(row).not.toContainText('확정 요청 메일')
      await context.close()
    }
  })

  test('a booked hotel waiting for the agency pops up at the bottom right until it is answered', async ({ browser }) => {
    const quote = (path: string) => ({ at: '2026-12-16T10:00:00Z', byId: 'x', byName: 'Ops', evidence: { name: 'cotizacion.png', size: 3, path } })
    await mock('/__edit', {
      id: 'E2E-3',
      patch: {
        status: 'in_progress',
        stays: [
          { id: 'E2E-3-s1', city: 'Madrid', checkIn: '2027-05-02', checkOut: '2027-05-03', stars: 4, hotelId: 'h-e2e' },
          { id: 'E2E-3-s2', city: 'Madrid', checkIn: '2027-05-03', checkOut: '2027-05-04', stars: 4, hotelId: 'h-e2e-2' },
        ],
        negotiation: {
          'E2E-3-s1': { steps: ['optionHeld'], rates: { single: 85, twin: 105 }, deposit: 30, quote: quote('evidence/p1.png') },
          // Still negotiated: the agency must not see it.
          'E2E-3-s2': { steps: ['quoteRequested'], rates: { single: 90, twin: 110 }, quote: quote('evidence/p2.png') },
        },
        hotelApprovals: {},
        hotelRejections: {},
      },
    })
    const context = await browser.newContext({ deviceScaleFactor: 1 })
    await signIn(context, 'agency')
    const page = await context.newPage()
    await page.goto('/')
    const popup = page.getByRole('alertdialog', { name: '호텔 확정 요청 1건' })
    await expect(popup).toBeVisible()
    await expect(popup).toContainText('Hotel Prueba')
    await expect(popup).toContainText('T €105')
    await expect(popup).toContainText('디파짓 30%')
    await expect(popup).not.toContainText('Hotel Segundo')
    // The hotel's email shows in the page, and can be opened in a new tab.
    await popup.getByRole('button', { name: '호텔 메일 보기' }).click()
    const viewer = page.getByRole('dialog', { name: '호텔 메일 보기' })
    await expect(viewer.getByRole('img', { name: 'cotizacion.png' })).toBeVisible()
    await expect.poll(() => viewer.getByRole('img', { name: 'cotizacion.png' }).evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0)
    const [tab] = await Promise.all([page.waitForEvent('popup'), viewer.getByRole('link', { name: '새 창에서 열기' }).click()])
    await expect.poll(() => tab.url()).toContain('p1.png')
    await tab.close()
    await page.keyboard.press('Escape')
    await expect(viewer).toHaveCount(0)
    const box = await popup.boundingBox()
    const view = page.viewportSize()!
    expect(box!.x + box!.width).toBeGreaterThan(view.width - 40)
    expect(box!.y + box!.height).toBeGreaterThan(view.height - 40)
    // The group name finds the booking in the list.
    await page.locator('#client-search').fill('Proof')
    await popup.getByRole('button', { name: 'Conflict Group' }).click()
    await expect(page.locator('#client-search')).toHaveValue('Conflict Group')
    await expect(rowOf(page, 'E2E-3')).toBeVisible()
    await expect(rowOf(page, 'E2E-1')).toHaveCount(0)
    // It cannot be folded or closed: it stays until the hotel is answered.
    await expect(popup.getByRole('button', { name: '접기' })).toHaveCount(0)
    await page.keyboard.press('Escape')
    await expect(popup).toBeVisible()
    // It can be lowered for a while: a blinking button keeps counting, the tab title too, and one click raises it.
    await expect(page).toHaveTitle(/^\(1\) /)
    await page.getByRole('button', { name: '팝업 내리기' }).click()
    await expect(popup).toBeHidden()
    const lowered = page.getByRole('button', { name: '호텔 확정 요청 1건 — 열기' })
    await expect(lowered).toBeVisible()
    await expect(page).toHaveTitle(/^\(1\) /)
    await lowered.click()
    await expect(popup).toBeVisible()
    await expect(lowered).toHaveCount(0)
    // 서류함 in the header: the booked hotel's email, never the one still negotiated; it opens in a new tab.
    await page.getByRole('button', { name: '서류함' }).click()
    const docs = page.getByRole('dialog', { name: '서류함' })
    const conflict = docs.getByRole('listitem').filter({ hasText: 'Conflict Group' })
    await expect(conflict).toContainText('Hotel Prueba')
    await expect(conflict).not.toContainText('Hotel Segundo')
    await conflict.getByRole('button', { name: '호텔 메일 보기' }).click()
    await expect(page.getByRole('dialog', { name: '호텔 메일 보기' }).getByRole('img', { name: 'cotizacion.png' })).toBeVisible()
    await page.keyboard.press('Escape')
    await page.keyboard.press('Escape')
    // Answered: it goes away.
    await popup.getByRole('button', { name: '확정', exact: true }).click()
    await expect(page.getByText('호텔 1곳을 확정했습니다.')).toBeVisible()
    await expect(popup).toHaveCount(0)
    await expect(page.getByRole('button', { name: /호텔 확정 요청/ })).toHaveCount(0)
    await expect(page).not.toHaveTitle(/^\(\d+\) /)
    await context.close()
  })

  test('with a booking team, other members are alerted only about the groups they are in charge of', async ({ browser }) => {
    const quote = { at: '2026-12-16T10:00:00Z', byId: 'x', byName: 'Ops', evidence: { name: 'cotizacion.png', size: 3, path: 'evidence/p1.png' } }
    const patch = {
      status: 'in_progress',
      stays: [{ id: 'E2E-3-s1', city: 'Madrid', checkIn: '2027-05-02', checkOut: '2027-05-03', stars: 4, hotelId: 'h-e2e' }],
      negotiation: { 'E2E-3-s1': { steps: ['optionHeld'], rates: { single: 85, twin: 105 }, deposit: 0, quote } },
      hotelApprovals: {},
      hotelRejections: {},
    }
    await mock('/__edit', { id: 'E2E-3', patch })
    // The agency's booking team is another member.
    const state = await mock('/__state')
    await mock('/__set', {
      profiles: [
        ...state.profiles,
        { id: '44444444-4444-4444-8444-444444444444', email: 'team@test.local', full_name: 'Reservas', role: 'client', agency_id: 'ag-1', booking_team: true, company: null, created_at: '2026-11-01T00:00:00Z' },
      ],
    })
    const context = await browser.newContext()
    await signIn(context, 'agency')
    const page = await context.newPage()
    await page.goto('/')
    await expect(rowOf(page, 'E2E-3')).toBeVisible()
    // Not in charge of this group: no popup (the booking stays in the list).
    await page.waitForLoadState('networkidle')
    await expect(page.getByRole('alertdialog', { name: /호텔 확정 요청/ })).toHaveCount(0)
    // In charge: the popup comes.
    await mock('/__edit', { id: 'E2E-3', patch: { agencyContact: { id: USERS.agency.id, name: 'Agency Kim' } } })
    await page.reload()
    await expect(page.getByRole('alertdialog', { name: '호텔 확정 요청 1건' })).toBeVisible()
    await context.close()
  })

  test('a group within 32 days of departure with hotels unanswered gets a red warning popup', async ({ browser }) => {
    const quote = (path: string) => ({ at: '2026-12-16T10:00:00Z', byId: 'x', byName: 'Ops', evidence: { name: 'cotizacion.png', size: 3, path } })
    const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10)
    await mock('/__edit', {
      id: 'E2E-3',
      patch: {
        status: 'in_progress',
        stays: [{ id: 'E2E-3-s1', city: 'Madrid', checkIn: day(20), checkOut: day(21), stars: 4, hotelId: 'h-e2e' }],
        negotiation: { 'E2E-3-s1': { steps: ['optionHeld'], rates: { single: 85, twin: 105 }, deposit: 0, quote: quote('evidence/l1.png') } },
        hotelApprovals: {},
        hotelRejections: {},
      },
    })
    const context = await browser.newContext({ deviceScaleFactor: 1 })
    await signIn(context, 'agency')
    const page = await context.newPage()
    await page.goto('/')
    const late = page.getByRole('alertdialog', { name: /출발 32일 이내 · 미확정 1개 단체/ })
    await expect(late).toBeVisible()
    await expect(late).toContainText('D-20')
    await expect(late).toContainText('Hotel Prueba')
    await expect(page.getByRole('alertdialog', { name: /^호텔 확정 요청/ })).toHaveCount(0)
    await late.getByRole('button', { name: '확정', exact: true }).click()
    await expect(late).toHaveCount(0)
    await context.close()
  })

  test('a rejection goes to operations with its note; "확인" reopens the stay and the chat keeps everything', async ({ browser }) => {
    const quote = (path: string) => ({ at: '2026-12-16T10:00:00Z', byId: 'x', byName: 'Ops', evidence: { name: 'cotizacion.png', size: 3, path } })
    await mock('/__edit', {
      id: 'E2E-3',
      patch: {
        status: 'in_progress',
        stays: [{ id: 'E2E-3-s1', city: 'Madrid', checkIn: '2027-05-02', checkOut: '2027-05-03', stars: 4, hotelId: 'h-e2e' }],
        negotiation: { 'E2E-3-s1': { steps: ['quoteRequested', 'quoteReceived', 'optionHeld'], rates: { single: 85, twin: 105 }, deposit: 0, quote: quote('evidence/c1.png') } },
        hotelApprovals: {},
        hotelRejections: {},
        hotelTalk: [],
      },
    })
    const agencyCtx = await browser.newContext({ deviceScaleFactor: 1 })
    await signIn(agencyCtx, 'agency')
    const agency = await agencyCtx.newPage()
    await agency.goto('/')
    const popup = agency.getByRole('alertdialog', { name: '호텔 확정 요청 1건' })
    await popup.getByRole('button', { name: '거부', exact: true }).click()
    const dialog = agency.getByRole('dialog', { name: '이 호텔을 거부합니다' })
    await dialog.getByLabel('거부 사유 (필수)').fill('조식이 없어서 안 됩니다')
    await dialog.getByRole('button', { name: '거부하기' }).click()
    await expect(rowOf(agency, 'E2E-3').getByText('고객사 거부')).toBeVisible()

    // Operations: the note pops up; the chat shows it; they answer and reopen the stay.
    const opsCtx = await browser.newContext({ deviceScaleFactor: 1 })
    await signIn(opsCtx, 'admin')
    const ops = await opsCtx.newPage()
    await ops.goto('/')
    // The agency's news heads the task list.
    await ops.getByRole('tab', { name: /^내 할 일/ }).click()
    const decided = ops.getByRole('alertdialog', { name: '거부 1건' })
    await expect(decided).toContainText('조식이 없어서 안 됩니다')
    await decided.getByRole('button', { name: '대화' }).click()
    const chat = ops.getByRole('dialog', { name: '호텔 대화' })
    await expect(chat.getByRole('log')).toContainText('호텔 거부')
    await expect(chat.getByRole('log')).toContainText('조식이 없어서 안 됩니다')
    await chat.getByLabel('메시지', { exact: true }).fill('조식 포함 호텔로 다시 찾겠습니다')
    await chat.getByLabel('메시지', { exact: true }).press('Enter')
    await expect(chat.getByRole('log')).toContainText('조식 포함 호텔로 다시 찾겠습니다')
    await ops.keyboard.press('Escape')
    await decided.getByRole('button', { name: '확인 · 다시 협의' }).click()
    await expect(ops.getByText('1곳의 블록을 풀었습니다', { exact: false })).toBeVisible()
    await expect(decided).toHaveCount(0)
    await opsCtx.close()

    // The agency: the stay reads "(negotiating)" again; operations' message pops up; the chat has it all.
    await agency.reload()
    const row = rowOf(agency, 'E2E-3')
    await expect(row.getByText('(협의중)')).toBeVisible()
    await expect(row).not.toContainText('Hotel Prueba')
    const news = agency.getByRole('alertdialog', { name: '새 메시지 2건' })
    await expect(news).toContainText('조식 포함 호텔로 다시 찾겠습니다')
    await row.getByRole('button', { name: /대화 \(3\)/ }).click()
    const log = agency.getByRole('dialog', { name: '호텔 대화' }).getByRole('log')
    await expect(log).toContainText('조식이 없어서 안 됩니다')
    await expect(log).toContainText('조식 포함 호텔로 다시 찾겠습니다')
    await expect(log).toContainText('다시 협의 (새 호텔을 찾습니다)')
    await agencyCtx.close()
  })

  test('the agency sees a booked hotel with its quote and confirms it, turns one down with a reason, or confirms all at once', async ({ browser }) => {
    const quote = (path: string) => ({ at: '2026-12-16T10:00:00Z', byId: 'x', byName: 'Ops', evidence: { name: 'cotizacion.png', size: 3, path } })
    await mock('/__edit', {
      id: 'E2E-3',
      patch: {
        status: 'in_progress',
        rooms: { single: 1, twin: 10, triple: 0 },
        stays: [
          { id: 'E2E-3-s1', city: 'Madrid', checkIn: '2027-05-02', checkOut: '2027-05-03', stars: 4, hotelId: 'h-e2e' },
          { id: 'E2E-3-s2', city: 'Madrid', checkIn: '2027-05-03', checkOut: '2027-05-04', stars: 5, hotelId: 'h-e2e-2' },
          { id: 'E2E-3-s3', city: 'Madrid', checkIn: '2027-05-04', checkOut: '2027-05-05', stars: 4, hotelId: 'h-e2e-2' },
          { id: 'E2E-3-s4', city: 'Madrid', checkIn: '2027-05-05', checkOut: '2027-05-06', stars: 4, hotelId: 'h-e2e' },
          { id: 'E2E-3-s5', city: 'Madrid', checkIn: '2027-05-06', checkOut: '2027-05-07', stars: 4, hotelId: 'h-e2e' },
        ],
        negotiation: {
          'E2E-3-s1': { steps: ['optionHeld'], rates: { single: 85, twin: 105 }, deposit: 30, confirmBy: '2027-04-01', quote: quote('evidence/q1.png') },
          'E2E-3-s2': { steps: ['optionHeld'], rates: { single: 90, twin: 110 }, deposit: 0, quote: quote('evidence/q2.png') },
          'E2E-3-s3': { steps: ['optionHeld'], rates: { single: 70, twin: 99 }, deposit: 0, quote: quote('evidence/q3.png') },
          'E2E-3-s4': { steps: ['quoteRequested'], deposit: 50, quote: quote('evidence/q4.png') },
          // Booked, but this booking's quote is not in yet: nothing to decide.
          'E2E-3-s5': { steps: ['optionHeld'] },
        },
      },
    })
    const context = await browser.newContext({ deviceScaleFactor: 1 })
    await signIn(context, 'agency')
    const page = await context.newPage()
    await page.goto('/')
    const row = rowOf(page, 'E2E-3')
    const stay = (n: number) =>
      row.getByRole('listitem').filter({ hasText: n === 4 ? '(협의중)' : n === 5 ? '조건 준비중' : n === 1 ? '€105' : n === 2 ? '€110' : '€99' })
    // Booked: name, category, single and twin, the deposit, the hotel's email, and the date to confirm by.
    await expect(stay(1)).toContainText('Hotel Prueba')
    await expect(stay(1)).toContainText('4★')
    await expect(stay(1)).toContainText('S €85')
    await expect(stay(1)).toContainText('디파짓 30%')
    // On the schedule the agency answers by D-30, whatever date was typed; then it is confirmed automatically.
    await expect(stay(1)).toContainText(/\d\d\.\d\d까지 확정 \(D-\d+\) · 답이 없으면 자동 확정/)
    await expect(stay(1).getByRole('button', { name: '호텔 메일 보기' })).toBeVisible()
    await expect(stay(2)).toContainText('Hotel Segundo')
    await expect(stay(2)).toContainText('5★')
    await expect(stay(2)).toContainText('디파짓 없음')
    // Still negotiated: no name, no email, no deposit.
    await expect(row.getByText('(협의중)')).toHaveCount(1)
    await expect(stay(4)).not.toContainText('Hotel Prueba')
    await expect(stay(4).getByRole('button', { name: '호텔 메일 보기' })).toHaveCount(0)
    await expect(row.getByText('디파짓 50%')).toHaveCount(0)
    await expect(stay(5).getByRole('button', { name: /^확정: / })).toHaveCount(0)
    await expect(row.getByRole('button', { name: '전체 확정 (3곳)' })).toBeVisible()
    // Nothing confirmed yet: no total.
    await expect(row.getByText(/확정 호텔 합계/)).toHaveCount(0)

    // Turn one down: a reason is required.
    await stay(3).getByRole('button', { name: /^거부: / }).click()
    const dialog = page.getByRole('dialog', { name: '이 호텔을 거부합니다' })
    await expect(dialog.getByRole('button', { name: '거부하기' })).toBeDisabled()
    await dialog.getByLabel('거부 사유 (필수)').fill('시내에서 너무 멉니다')
    await dialog.getByRole('button', { name: '거부하기' }).click()
    await expect(page.getByText('호텔을 거부했습니다', { exact: false })).toBeVisible()
    await expect(stay(3).getByText('고객사 거부')).toBeVisible()

    // Confirm one, then the rest at once.
    await stay(1).getByRole('button', { name: /^확정: / }).click()
    await expect(page.getByText('호텔 1곳을 확정했습니다.')).toBeVisible()
    await expect(stay(1).getByText('고객사 확정')).toBeVisible()
    await stay(2).getByRole('button', { name: /^확정: / }).click()
    await expect(row.getByText('고객사 확정')).toHaveCount(2)
    await expect(row.getByRole('button', { name: /전체 확정/ })).toHaveCount(0)
    // Under the hotels, what the confirmed ones cost: 1 single + 10 twins, one night each.
    await expect(row.getByText(/확정 호텔 합계 €2,325/)).toBeVisible()
    await expect(row.getByText('호텔 2/5곳 확정')).toBeVisible()
    // The hotel's name opens its card with this group's rooms and amounts there.
    await stay(1).getByRole('button', { name: 'Hotel Prueba' }).click()
    const bill = page.getByRole('dialog').getByRole('region', { name: '이 단체 객실 · 금액' })
    await expect(bill.getByRole('row').filter({ hasText: '싱글' }).first()).toContainText('1실')
    await expect(bill.getByRole('row').filter({ hasText: '싱글' }).first()).toContainText('€85')
    await expect(bill.getByRole('row').filter({ hasText: '트윈' }).first()).toContainText('10실')
    await expect(bill.getByRole('row').filter({ hasText: '트윈' }).first()).toContainText('€1,050')
    await expect(bill).toContainText(/소계\s*€1,135/)
    // Its two booked nights (the second at the hotel's own rates), not the night still negotiated with the same hotel.
    await expect(bill).toContainText(/이 호텔 총액\s*€2,430/)
    await expect(bill.getByRole('row').filter({ hasText: '싱글' })).toHaveCount(2)
    await page.keyboard.press('Escape')
    const saved = (await (await fetch(`${MOCK}/__state`)).json()).reservations.find((r: { id: string }) => r.id === 'E2E-3').data
    expect(saved.hotelApprovals['E2E-3-s1']).toMatchObject({ hotelId: 'h-e2e', single: 85, twin: 105, deposit: 30, quotePath: 'evidence/q1.png' })
    expect(saved.hotelApprovals['E2E-3-s3']).toBeUndefined()
    expect(saved.hotelRejections['E2E-3-s3']).toMatchObject({ hotelId: 'h-e2e-2', note: '시내에서 너무 멉니다', quotePath: 'evidence/q3.png' })
    // The hotel asks for another deposit: the agency confirms again.
    await mock('/__edit', { id: 'E2E-3', patch: { negotiation: { ...saved.negotiation, 'E2E-3-s1': { ...saved.negotiation['E2E-3-s1'], deposit: 50 } } } })
    await page.reload()
    await expect(stay(1)).toContainText('디파짓 50%')
    await expect(stay(1).getByRole('button', { name: /^확정: / })).toBeVisible()
    await expect(row.getByText(/확정 호텔 합계 €1,190/)).toBeVisible()
    await context.close()

    // Operations see who is confirmed, waiting or turned down, and why.
    const ops = await browser.newContext({ deviceScaleFactor: 1 })
    await signIn(ops, 'admin')
    const opsPage = await ops.newPage()
    await opsPage.goto('/')
    const opsRow = rowOf(opsPage, 'E2E-3')
    await expect(opsRow.getByText('고객사 확정', { exact: true })).toHaveCount(1)
    await expect(opsRow.getByText('고객사 확정 대기')).toHaveCount(1)
    await expect(opsRow.getByText('고객사 거부')).toHaveCount(1)
    await expect(opsRow.getByText(/확정 호텔 합계 €1,190/)).toBeVisible()
    await opsPage.getByRole('tab', { name: '호텔 문의' }).click()
    await expect(opsPage.getByRole('heading', { name: /고객사 확정 대기 · 거부/ })).toBeVisible()
    await expect(opsPage.getByText('고객사 거부: 시내에서 너무 멉니다')).toBeVisible()
    // The task list tells operations, with the agency's reason, until they mark it seen.
    await opsPage.getByRole('tab', { name: /^내 할 일/ }).click()
    const decided = opsPage.getByRole('alertdialog', { name: '고객사 확정 2건 · 거부 1건' })
    await expect(decided).toBeVisible()
    await expect(decided).toContainText('시내에서 너무 멉니다')
    await decided.getByRole('button', { name: '확인', exact: true }).first().click()
    await expect(opsPage.getByRole('alertdialog', { name: '고객사 확정 1건 · 거부 1건' })).toBeVisible()
    await opsPage.getByRole('alertdialog', { name: /고객사 확정/ }).getByRole('button', { name: '모두 확인' }).click()
    await expect(opsPage.getByText('1곳의 블록을 풀었습니다', { exact: false })).toBeVisible()
    await expect(opsPage.getByRole('alertdialog', { name: /고객사 확정|거부/ })).toHaveCount(0)
    await ops.close()
  })
})

test.describe('hotel email in Outlook and the product link', () => {
  test('the hotel email opens prefilled in Outlook; the product link is kept apart and never in the email', async ({ browser }) => {
    const productUrl = 'https://www.modetour.com/package/105918757'
    await mock('/__edit', { id: 'E2E-2', patch: { groupName: 'TON 0303 01 TW', productUrl } })
    const opsContext = await browser.newContext({ deviceScaleFactor: 1, viewport: { width: 1400, height: 900 } })
    await opsContext.route('https://outlook.office.com/**', (route) => route.fulfill({ status: 200, contentType: 'text/html', body: '<p>outlook</p>' }))
    await signIn(opsContext, 'admin')
    const ops = await opsContext.newPage()
    await ops.goto('/')
    const row = ops.getByRole('row').filter({ hasText: 'TON 0303 01 TW' })
    await row.getByRole('button', { name: '내가 담당하기' }).click()
    await row.getByRole('button', { name: /^스페인어 이메일/ }).click()
    const dialog = ops.getByRole('dialog')
    const body = dialog.getByLabel('Mensaje')
    await expect(body).toHaveValue(/TON 0303 01 TW/)
    await expect(body).not.toHaveValue(/modetour|Observaciones/)
    const [popup] = await Promise.all([ops.waitForEvent('popup'), dialog.getByRole('button', { name: 'Outlook으로 열기' }).click()])
    const url = new URL(popup.url())
    expect(`${url.origin}${url.pathname}`).toBe('https://outlook.office.com/mail/deeplink/compose')
    expect(url.searchParams.get('to')).toBe('reservas@hotel.test')
    expect(url.searchParams.get('subject')).toBe(await dialog.locator('#email-subject').inputValue())
    expect(url.searchParams.get('body')).toBe(await body.inputValue())
    await popup.close()
    // If Outlook shows the inbox, another way of opening can be picked; it is remembered.
    await dialog.getByRole('combobox', { name: 'Outlook 열기 방식' }).click()
    await ops.getByRole('option', { name: '방식 2' }).click()
    const [popup2] = await Promise.all([ops.waitForEvent('popup'), dialog.getByRole('button', { name: 'Outlook으로 열기' }).click()])
    const mailto = new URL(new URL(popup2.url()).searchParams.get('mailtouri')!)
    expect(mailto.pathname).toBe('reservas@hotel.test')
    expect(mailto.searchParams.get('body')).toBe(await body.inputValue())
    expect(await ops.evaluate(() => localStorage.getItem('outlook-method'))).toBe('mailtouri')
    await opsContext.close()

    // The agency sees and can fix the link in its own field, not in the requests.
    const context = await browser.newContext({ deviceScaleFactor: 1 })
    await signIn(context, 'agency')
    const page = await context.newPage()
    await page.goto('/')
    await page.getByRole('row').filter({ hasText: 'TON 0303 01 TW' }).getByRole('button', { name: '수정' }).click()
    const form = page.getByRole('dialog')
    await expect(form.getByLabel('상품 URL')).toHaveValue(productUrl)
    await expect(form.getByLabel('기타 요청사항')).toHaveValue('')
    await context.close()
  })
})

test.describe('special dates', () => {
  test('an event added by hand is flagged on the bookings staying that night', async ({ page, context }) => {
    await signIn(context, 'admin')
    await page.goto('/')
    await page.getByRole('tab', { name: '특별일' }).click()
    await page.getByLabel('행사 이름').fill('국왕컵 결승 테스트')
    await page.getByRole('combobox', { name: '투숙 도시' }).click()
    await page.getByRole('option', { name: /마드리드/ }).click()
    await page.getByLabel('시작일').fill('2027-03-11')
    await page.getByRole('button', { name: '추가', exact: true }).click()
    await expect(page.getByText('국왕컵 결승 테스트').first()).toBeVisible()
    await page.getByRole('tab', { name: /예약 관리|파이프라인/ }).first().click()
    // Shown in the booking's workspace.
    await page.getByRole('button', { name: 'Proof Group' }).click()
    await expect(page.getByRole('dialog', { name: 'Proof Group' })).toContainText('국왕컵 결승 테스트')
  })
})

test.describe('city owners', () => {
  test('a city owner works on their stay only; the booking stays with its assignee', async ({ page, context }) => {
    const me = { id: USERS.admin.id, name: 'Ops Uno' }
    const said = { id: '33333333-3333-4333-8333-333333333333', name: 'Said' }
    await mock('/__edit', {
      id: 'E2E-2',
      patch: {
        assignee: said,
        stays: [
          { id: 'E2E-2-s1', city: 'Toledo', checkIn: '2027-03-08', checkOut: '2027-03-10', stars: 4, owner: said },
          { id: 'E2E-2-s2', city: 'Madrid', checkIn: '2027-03-10', checkOut: '2027-03-12', stars: 4, owner: me },
        ],
      },
    })
    await signIn(context, 'admin')
    await page.goto('/')
    await expect(rowOf(page, 'E2E-2')).toContainText('Said')
    await page.getByRole('button', { name: 'Claim Group' }).click()
    const dialog = page.getByRole('dialog')
    await expect(dialog.getByText(/내 도시의 호텔만 처리할 수 있습니다/)).toBeVisible()
    await dialog.getByRole('button', { name: '모두 펼치기' }).click()
    await expect(dialog.getByText('Said 님의 도시입니다 · 읽기 전용')).toHaveCount(1)
    await expect(dialog.getByRole('button', { name: '최종 완료' })).toHaveCount(0)
  })

  test('a manager sets who owns a city', async ({ page, context }) => {
    await signIn(context, 'admin')
    await page.goto('/')
    await page.getByRole('tab', { name: /회원 관리/ }).click()
    await page.getByRole('combobox', { name: /도시 담당 · 마드리드/ }).click()
    await page.getByRole('option', { name: 'Ops Uno' }).click()
    await expect(page.getByText(/마드리드.*담당을 바꿨습니다/)).toBeVisible()
  })
})

test.describe('securing the block', () => {
  test('ticking the block without this booking\'s quote asks for rates, deposit and the hotel email first', async ({ page, context }) => {
    const me = { id: ADMIN_ID, name: 'Ops Uno' }
    await mock('/__edit', {
      id: 'E2E-2',
      patch: {
        status: 'in_progress',
        assignee: me,
        stays: [{ id: 'E2E-2-s1', city: 'Madrid', checkIn: '2027-03-10', checkOut: '2027-03-12', stars: 4, hotelId: 'h-e2e', owner: me }],
        negotiation: { 'E2E-2-s1': { steps: ['quoteRequested', 'quoteReceived'] } },
      },
    })
    await signIn(context, 'admin')
    await page.goto('/')
    await page.getByRole('row').filter({ hasText: 'E2E-2' }).getByRole('button', { name: 'Claim Group' }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByRole('button', { name: '모두 펼치기' }).click()
    const blockFile = { name: 'bloqueo.png', mimeType: 'image/png', buffer: Buffer.from('png') }
    const neg = async () => (await mock('/__state')).reservations.find((r: { id: string }) => r.id === 'E2E-2').data.negotiation['E2E-2-s1']

    // Closing the quote leaves step 4 unticked: the agency would be asked with nothing to decide on.
    const step4 = dialog.getByLabel(/호텔 조건 메일 → 고객사 확정 요청 · /)
    await step4.setInputFiles(blockFile)
    const q = page.getByRole('dialog', { name: /이번 예약 견적/ })
    await expect(q.getByRole('note')).toContainText('고객사에 확정 요청이 바로 갑니다')
    await q.getByRole('button', { name: '취소' }).click()
    await expect(q).toBeHidden()
    expect((await neg()).steps).not.toContain('optionHeld')

    // A long email takes several screenshots: they become the conditions email the agency sees, in order.
    const shot = (name: string) => ({ name, mimeType: 'image/png', buffer: Buffer.from('png') })
    await step4.setInputFiles([shot('bloqueo-1.png'), shot('bloqueo-2.png')])
    await expect(q.getByRole('button', { name: 'bloqueo-1.png' })).toHaveCount(1)
    await expect(q.getByRole('button', { name: 'bloqueo-2.png' })).toHaveCount(1)
    // A screenshot that does not belong to the conditions is taken out; another one is added after the rest.
    await q.getByRole('button', { name: '캡처 빼기 2' }).click()
    await expect(q.getByRole('button', { name: 'bloqueo-2.png' })).toHaveCount(0)
    await fillQuote(page, { single: '90', twin: '110', deposit: 30, save: '고객사에 확정 요청' })
    await expect.poll(neg).toMatchObject({
      steps: expect.arrayContaining(['optionHeld']),
      checks: { optionHeld: { evidence: { name: 'bloqueo-1.png' }, extra: [{ name: 'bloqueo-2.png' }] } },
      rates: { single: 90, twin: 110 },
      deposit: 30,
      quote: { evidence: { name: 'bloqueo-1.png' }, extra: [{ name: 'cotizacion.png' }] },
    })
    // In the stay card the conditions email opens screenshot by screenshot.
    await expect(dialog.getByRole('button', { name: '호텔 메일 보기 2/2' }).first()).toBeVisible()
  })
})

test.describe('step 4 with a quote already saved', () => {
  test('staff are warned the agency cannot decide yet; step 4 takes the new conditions email and asks the agency', async ({ page, context }) => {
    const me = { id: ADMIN_ID, name: 'Ops Uno' }
    await mock('/__edit', {
      id: 'E2E-2',
      patch: {
        status: 'in_progress',
        assignee: me,
        stays: [{ id: 'E2E-2-s1', city: 'Madrid', checkIn: '2027-03-10', checkOut: '2027-03-12', stars: 4, hotelId: 'h-e2e', owner: me }],
        negotiation: {
          'E2E-2-s1': {
            steps: ['quoteRequested', 'quoteReceived'],
            rates: { single: 80, twin: 100 },
            deposit: 0,
            confirmBy: '2027-01-15',
            quote: { at: '2026-12-16T10:00:00Z', byId: 'x', byName: 'Ops', evidence: { name: 'respuesta.png', size: 3, path: 'evidence/old.png' } },
          },
        },
      },
    })
    await signIn(context, 'admin')
    await page.goto('/')
    await page.getByRole('row').filter({ hasText: 'E2E-2' }).getByRole('button', { name: 'Claim Group' }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByRole('button', { name: '모두 펼치기' }).click()
    await expect(dialog.getByRole('status').filter({ hasText: '고객사에는 아직 (협의중)으로 보이고' })).toBeVisible()
    await dialog.getByLabel(/호텔 조건 메일 → 고객사 확정 요청 · /).setInputFiles({ name: 'condiciones.png', mimeType: 'image/png', buffer: Buffer.from('png') })
    const q = page.getByRole('dialog', { name: /이번 예약 견적/ })
    await expect(q.locator('#sq-twin')).toHaveValue('100')
    await expect(q.getByRole('button', { name: 'condiciones.png' })).toBeVisible()
    await expect(q.getByRole('button', { name: 'respuesta.png' })).toHaveCount(0)
    // A new email: its release terms are typed again.
    await expect(q.getByLabel('릴리스 기한', { exact: true })).toHaveValue('')
    await q.getByLabel('릴리스 기한', { exact: true }).fill('14')
    // The email's terms differ from the hotel's saved ones: written as the email says.
    await q.getByRole('button', { name: /이 메일은 규정이 다름/ }).click()
    await q.getByLabel('취소 · 위약금 규정', { exact: true }).fill('14 días sin gastos')
    await q.getByRole('region', { name: /저장될 견적/ }).getByRole('checkbox').check()
    await q.getByRole('button', { name: '고객사에 확정 요청', exact: true }).click()
    await expect(q).toBeHidden()
    await expect
      .poll(async () => (await mock('/__state')).reservations.find((r: { id: string }) => r.id === 'E2E-2').data.negotiation['E2E-2-s1'])
      .toMatchObject({ steps: expect.arrayContaining(['optionHeld']), quote: { evidence: { name: 'condiciones.png' } } })
    await expect(dialog.getByRole('status').filter({ hasText: '고객사에는 아직 (협의중)으로 보이고' })).toHaveCount(0)
  })
})

test.describe('agency changes', () => {
  test('a city owner who is not the assignee can select and copy the change, without approving it', async ({ page, context }) => {
    const ops = { id: ADMIN_ID, name: 'Ops Uno' }
    const said = { id: USERS.staff.id, name: 'Said' }
    const snap = (twin: number) => ({ rooms: { single: 3, twin, triple: 0 }, stays: [{ id: 'E2E-2-s1', city: 'Madrid', stars: 4, checkIn: '2027-03-10', checkOut: '2027-03-12', requestTags: [] }], requests: '', breakfast: true, groupName: 'Claim Group', specialConditions: [] })
    await mock('/__edit', {
      id: 'E2E-2',
      patch: {
        status: 'in_progress',
        assignee: ops,
        stays: [{ id: 'E2E-2-s1', city: 'Madrid', checkIn: '2027-03-10', checkOut: '2027-03-12', stars: 4, owner: said }],
        revisions: [{ id: 'r1', at: '2026-12-09T11:45:20.990Z', seen: false, before: snap(15), after: snap(13) }],
      },
    })
    await signIn(context, 'staff')
    await page.goto('/')
    const attendance = page.getByRole('dialog', { name: '아직 출근을 누르지 않았습니다' }).getByRole('button', { name: /나중에/ })
    await attendance.click()
    await page.getByRole('row').filter({ hasText: 'E2E-2' }).getByRole('button', { name: 'Claim Group' }).click()
    const panel = page.getByRole('dialog').locator('section[aria-labelledby="revision-title"]')
    // Not inert: the text can be selected by dragging and copied.
    const after = panel.getByText('Single 3 · Twin 13 · Triple 0')
    await expect(after).toBeVisible()
    expect(await after.evaluate((el) => el.closest('[inert]') === null)).toBe(true)
    await after.selectText()
    expect(await page.evaluate(() => window.getSelection()?.toString())).toContain('Twin 13')
    await expect(panel.getByRole('button', { name: '복사', exact: true })).toHaveCount(0)
    // Marking it seen stays with the assignee.
    await expect(panel.getByRole('button', { name: '확인 완료', exact: true })).toHaveCount(0)
  })

  test('"확인 완료" is saved even when the booking was saved elsewhere meanwhile; memo typing saves once per pause', async ({ page, context }) => {
    const me = { id: ADMIN_ID, name: 'Ops Uno' }
    const snap = (twin: number) => ({ rooms: { single: 3, twin, triple: 0 }, stays: [{ id: 'E2E-2-s1', city: 'Madrid', stars: 4, checkIn: '2027-03-10', checkOut: '2027-03-12', requestTags: [] }], requests: '', breakfast: true, groupName: 'Claim Group', specialConditions: [] })
    await mock('/__edit', {
      id: 'E2E-2',
      patch: {
        status: 'in_progress',
        assignee: me,
        stays: [{ id: 'E2E-2-s1', city: 'Madrid', checkIn: '2027-03-10', checkOut: '2027-03-12', stars: 4, owner: me }],
        revisions: [{ id: 'r1', at: '2026-12-09T11:45:20.990Z', seen: false, before: snap(15), after: snap(7) }],
      },
    })
    await signIn(context, 'admin')
    await page.goto('/')
    await page.getByRole('row').filter({ hasText: 'E2E-2' }).getByRole('button', { name: 'Claim Group' }).click()
    const dialog = page.getByRole('dialog')
    const row = async () => (await mock('/__state')).reservations.find((r: { id: string }) => r.id === 'E2E-2')

    // The change is copied by dragging over it (no copy button).
    const changes = dialog.locator('section[aria-labelledby="revision-title"]')
    await expect(changes.getByRole('button', { name: '복사', exact: true })).toHaveCount(0)
    await changes.locator('dl').first().selectText()
    const copied = await page.evaluate(() => window.getSelection()?.toString() ?? '')
    expect(copied).toContain('Twin 15')
    expect(copied).toContain('Twin 7')

    // Typing a memo: one save after the pause, not one per key.
    const before = (await row()).version
    await dialog.getByRole('button', { name: '모두 펼치기' }).click()
    await dialog.getByPlaceholder('호텔 답변, 조건, 다음 액션 등').first().pressSequentially('twin 7 ok', { delay: 30 })
    await expect.poll(async () => (await row()).data.negotiation?.['E2E-2-s1']?.note).toBe('twin 7 ok')
    expect((await row()).version - before).toBe(1)

    // A colleague saves the booking: this screen's copy is now older, and the click still goes through.
    await mock('/__edit', { id: 'E2E-2', patch: { requests: 'edited elsewhere' } })
    await dialog.getByRole('button', { name: '확인 완료', exact: true }).click()
    await expect(page.getByText('수정 내역을 확인 처리했습니다')).toBeVisible()
    await expect.poll(async () => (await row()).data.revisions.map((r: { seen: boolean }) => r.seen)).toEqual([true])
    expect((await row()).data.requests).toBe('edited elsewhere')
    await expect(page.getByText('다른 사람이 먼저 수정했습니다')).toHaveCount(0)
  })
})

test.describe('hotel invoice', () => {
  test('staff must attach the hotel invoice; the agency can open it', async ({ page, context, browser }) => {
    const me = { id: ADMIN_ID, name: 'Ops Uno' }
    const block = { at: '2026-12-02T10:00:00.000Z', byId: ADMIN_ID, byName: 'Ops Uno', evidence: { name: 'b.png', size: 68, path: 'evidence/e2e-hotel.png' } }
    await mock('/__edit', {
      id: 'E2E-2',
      patch: {
        status: 'in_progress',
        assignee: me,
        stays: [{ id: 'E2E-2-s1', city: 'Madrid', checkIn: '2027-03-10', checkOut: '2027-03-12', stars: 4, hotelId: 'h-e2e', owner: me }],
        negotiation: { 'E2E-2-s1': { steps: ['quoteRequested', 'quoteReceived', 'optionHeld'], checks: { optionHeld: block } } },
      },
    })
    await signIn(context, 'admin')
    await page.goto('/')
    // Block proven but no invoice yet: the booking cannot be finalised.
    const row = page.getByRole('row').filter({ hasText: 'E2E-2' })
    await expect(row.getByText('인보이스 0/1')).toBeVisible()
    await row.getByRole('button', { name: 'Claim Group' }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByRole('button', { name: '모두 펼치기' }).click()
    await expect(dialog.getByText('단가 재협상 (선택)')).toBeVisible()
    await expect(dialog.getByText('3/4')).toBeVisible()
    // Not before the agency confirmed this hotel (no quote yet, so it has not been asked).
    await expect(dialog.getByText('고객사가 이 호텔을 확정한 뒤 체크할 수 있습니다', { exact: false })).toBeVisible()
    await page.keyboard.press('Escape')
    const quote = { at: '2026-12-02T11:00:00.000Z', byId: ADMIN_ID, byName: 'Ops Uno', evidence: { name: 'q.png', size: 3, path: 'evidence/q.png' } }
    await mock('/__edit', {
      id: 'E2E-2',
      patch: {
        negotiation: {
          'E2E-2-s1': { steps: ['quoteRequested', 'quoteReceived', 'optionHeld'], checks: { optionHeld: block }, rates: { single: 90, twin: 110 }, deposit: 0, quote },
        },
        hotelApprovals: { 'E2E-2-s1': { hotelId: 'h-e2e', single: 90, twin: 110, deposit: 0, quotePath: 'evidence/q.png', at: '2026-12-02T12:00:00.000Z' } },
      },
    })
    // The hotel gives 1 room free for every 11: the guide's single comes off the total (2 nights × €90).
    const state = await mock('/__state')
    await mock('/__set', {
      hotels: state.hotels.map((h: { id: string; data: Record<string, unknown> }) =>
        h.id === 'h-e2e' ? { ...h, data: { ...h.data, focNone: undefined, foc: { every: 11, free: 1 } } } : h,
      ),
    })
    await page.reload()
    await page.getByRole('row').filter({ hasText: 'E2E-2' }).getByRole('button', { name: 'Claim Group' }).click()
    await dialog.getByRole('button', { name: '모두 펼치기' }).click()
    await expect(dialog.getByText('✓ 고객사 확정')).toBeVisible()
    await expect(dialog.getByText(/FOC 무료 싱글 1실 €180\.00 =/)).toBeVisible()
    await expect(dialog.getByText('€2,200.00').first()).toBeVisible()
    await dialog.getByLabel(/호텔 인보이스 수령 · /).setInputFiles({ name: 'invoice.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4') })
    // The invoice counts only with its total, checked against the system: 1 single + 10 twins at €110 × 2 nights, the single free.
    const check = page.getByRole('dialog', { name: '인보이스 총액 확인' })
    // Line by line, to the cent.
    const lines = check.getByLabel('시스템 예상 금액')
    await expect(lines).toContainText('트윈 10실 × €110.00 × 2박 = €2,200.00')
    await expect(lines).toContainText('인보이스 예상 총액: €2,200.00')
    // The PDF read by the AI (answer faked here): the lines are set against the system, each with what to fix.
    let asked: { path?: string; strip?: string[] } = {}
    await page.route('**/api/invoice/read', async (route) => {
      asked = route.request().postDataJSON()
      await route.fulfill({
        json: {
          reading: {
            lines: [
              { kind: 'room', roomType: 'twin', label: 'Doble', quantity: 10, nights: 2, unitPrice: 110, amount: 2200 },
              { kind: 'room', roomType: 'single', label: 'Individual', quantity: 1, nights: 2, unitPrice: 90, amount: 180 },
              { kind: 'cityTax', label: 'Tasa turística', quantity: 42, amount: 52.5 },
            ],
            total: 2432.5,
            payments: [],
          },
          unverified: [],
        },
      })
    })
    const ai = check.getByRole('region', { name: 'AI가 읽은 인보이스 ↔ 시스템' })
    await ai.getByRole('button', { name: 'AI로 인보이스 읽기' }).click()
    await expect(ai).toContainText('FOC 무료 객실: 시스템 1실 · 인보이스 0실')
    await expect(ai).toContainText('호텔이 FOC를 빼먹었습니다')
    await expect(ai).toContainText('도시세 €52.50가 들어가 있습니다')
    await expect(ai).toContainText('도시세를 빼면 €2,380.00')
    await expect(ai).toContainText('트윈: 시스템 10실 · 인보이스 10실')
    await expect(check.getByLabel('인보이스 총액 (세금 포함)')).toHaveValue('2432.5')
    expect(asked.path).toMatch(/^evidence\/.+\.pdf$/)
    expect(asked.strip).toContain('E2E-2')
    await check.getByLabel('인보이스 총액 (세금 포함)').fill('2380')
    await expect(check.getByRole('alert')).toContainText('€180.00 차이')
    // The difference is exactly the free single: the likely cause is named.
    await expect(check.getByRole('alert')).toContainText('FOC 무료 싱글 1실이 빠졌습니다')
    // One cent off is a difference too.
    await check.getByLabel('인보이스 총액 (세금 포함)').fill('2200.01')
    await expect(check.getByRole('alert')).toContainText('€0.01 차이')
    // The manager may accept a difference, only with the reason.
    await expect(check.getByRole('button', { name: '차이를 인정하고 저장' })).toBeDisabled()
    await check.getByLabel('인보이스 총액 (세금 포함)').fill('2200')
    await expect(check.getByText('시스템 금액과 같습니다', { exact: false })).toBeVisible()
    await check.getByRole('button', { name: '저장', exact: true }).click()
    await expect(check).toBeHidden()
    await expect(dialog.getByText('4/4')).toBeVisible()
    await expect(dialog.getByText('인보이스 €2,200.00 · 시스템 €2,200.00')).toBeVisible()
    await expect
      .poll(async () => (await mock('/__state')).reservations.find((r: { id: string }) => r.id === 'E2E-2').data.negotiation['E2E-2-s1'].checks.invoiceReceived?.invoice)
      .toEqual({ total: 2200, expected: 2200 })
    await expect
      .poll(async () => (await mock('/__state')).reservations.find((r: { id: string }) => r.id === 'E2E-2').data.negotiation['E2E-2-s1'].checks.invoiceReceived?.evidence?.path)
      .toMatch(/^evidence\//)
    // The checked total is the hotel's amount for the agency's finance, waiting for their check.
    await expect
      .poll(async () => (await mock('/__state')).hotel_ledger.filter((e: { kind: string; reservation_id: string }) => e.kind === 'charge' && e.reservation_id === 'E2E-2'))
      .toMatchObject([{ stay_id: 'E2E-2-s1', amount: 2200, status: 'pending' }])

    // The hotel sends a changed (final) proforma, as a Word file: uploaded as invoice 2, checked like the first.
    await expect(dialog.getByRole('group', { name: '인보이스' }).getByRole('button')).toHaveCount(1)
    const newInvoice = page.waitForEvent('filechooser')
    await dialog.getByRole('button', { name: '바뀐 인보이스 올리기' }).click()
    await (await newInvoice).setFiles({ name: 'proforma final.docx', mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', buffer: Buffer.from('docx') })
    const check2 = page.getByRole('dialog', { name: '인보이스 총액 확인' })
    await check2.getByLabel('인보이스 총액 (세금 포함)').fill('2200')
    await check2.getByLabel('메모 (선택)').fill('호텔이 최종 프로포마를 다시 보냄')
    await check2.getByRole('button', { name: '저장', exact: true }).click()
    await expect(check2).toBeHidden()
    const versions = dialog.getByRole('group', { name: '인보이스' })
    await expect(versions.getByRole('button')).toHaveCount(2)
    await expect(versions.getByRole('button', { name: /인보이스 2 .*최신/ })).toBeVisible()
    await expect
      .poll(async () => (await mock('/__state')).reservations.find((r: { id: string }) => r.id === 'E2E-2').data.negotiation['E2E-2-s1'])
      .toMatchObject({ checks: { invoiceReceived: { evidence: { name: 'proforma final.docx' } } }, invoiceHistory: [{ evidence: { path: expect.stringMatching(/^evidence\//) } }] })
    // Finance's waiting amount follows the newest invoice (one charge, its file).
    await expect
      .poll(async () => (await mock('/__state')).hotel_ledger.filter((e: { kind: string; reservation_id: string }) => e.kind === 'charge' && e.reservation_id === 'E2E-2'))
      .toMatchObject([{ amount: 2200, status: 'pending', note: '호텔이 최종 프로포마를 다시 보냄', files: [{ name: 'proforma final.docx' }] }])
    await expect(dialog.getByText('메모: 호텔이 최종 프로포마를 다시 보냄')).toBeVisible()

    // The agency opens it.
    const before = await mock('/__state')
    await mock('/__set', { profiles: before.profiles.map((p: { email: string }) => (p.email === 'agency@test.local' ? { ...p, finance: true } : p)) })
    const agencyContext = await browser.newContext()
    await signIn(agencyContext, 'agency')
    const agency = await agencyContext.newPage()
    await agency.goto('/')
    await agency.getByRole('button', { name: /인보이스 1\/1/ }).click()
    // Both invoices of the hotel, numbered; the Word one opens in its own tab.
    const invoices = agency.getByRole('dialog').getByRole('group', { name: '인보이스' })
    await expect(invoices.getByRole('button')).toHaveCount(2)
    await invoices.getByRole('button', { name: /인보이스 2 .*최신/ }).click()
    await expect(agency.getByRole('link', { name: /proforma final\.docx 열기/ })).toBeVisible()
    await agency.keyboard.press('Escape')
    await agency.keyboard.press('Escape')
    // Finance: the hotel's amount and its invoice in the hotel's settlement.
    await agency.getByRole('button', { name: /재경 · 호텔 정산 열기/ }).click()
    const line = agency.getByRole('dialog').getByRole('region', { name: 'Hotel Prueba' }).getByRole('row').filter({ hasText: 'Claim Group' })
    await expect(line).toContainText('€2,200.00 (확인 필요)')
    // Every invoice the hotel sent, numbered: 1 (the first), 2 (the newest).
    await expect(line.getByRole('group', { name: '인보이스' }).getByRole('button')).toHaveCount(2)
    await line.getByRole('button', { name: /인보이스 1 / }).click()
    await expect(agency.getByRole('dialog', { name: /인보이스 1 / })).toBeVisible()
    await agency.keyboard.press('Escape')
    // How the amount is made: rooms × rate × nights and the total, under the amount.
    await expect(line.getByTestId('room-breakdown')).toContainText('객실 총액 €2,200.00')
    await expect(line.getByTestId('room-breakdown')).toContainText(/\(S × \d+\)/)
    // The amount to confirm above: the same columns, the invoice and the rooms.
    const pendingRow = agency.getByRole('dialog').getByRole('region', { name: /확인할 호텔 최종 금액/ }).getByRole('row').filter({ hasText: 'Claim Group' })
    await expect(pendingRow).toContainText('E2E-2')
    await expect(pendingRow.getByRole('group', { name: '인보이스' }).getByRole('button')).toHaveCount(2)
    await expect(pendingRow).toContainText('호텔이 최종 프로포마를 다시 보냄')
    await expect(pendingRow.getByTestId('room-breakdown')).toContainText('객실 총액 €2,200.00')
    await agency.getByRole('dialog').screenshot({ path: 'test-results/finance-breakdown.png' })
    await agencyContext.close()
  })
})

test.describe('staff preview', () => {
  test("a manager sees a staff member's screen read only", async ({ page, context }) => {
    const said = { id: '33333333-3333-4333-8333-333333333333', name: 'Said' }
    await mock('/__edit', {
      id: 'E2E-2',
      patch: {
        status: 'pending',
        assignee: said,
        stays: [{ id: 'E2E-2-s1', city: 'Madrid', checkIn: '2027-03-10', checkOut: '2027-03-12', stars: 4, owner: said }],
        negotiation: {},
      },
    })
    await signIn(context, 'admin')
    await page.goto('/')
    await page.getByRole('combobox', { name: '직원 화면으로 보기' }).click()
    await page.getByRole('option', { name: /^Said · / }).click()
    await expect(page.getByText('Said 님의 화면 미리보기 중')).toBeVisible()
    // Staff have no manager tabs.
    await expect(page.getByRole('tab', { name: /회원 관리/ })).toHaveCount(0)

    // Said's group is his to ask about, but nothing is saved from the preview.
    await page.getByRole('tab', { name: '호텔 문의' }).click()
    await page.getByRole('combobox', { name: /문의할 호텔/ }).click()
    await page.getByRole('option', { name: /Hotel Prueba/ }).click()
    await page.getByRole('button', { name: '메일 만들기 (1팀)' }).click()
    await page.getByRole('dialog').getByRole('button', { name: '발송 완료 기록' }).click()
    await expect(page.getByText('미리보기 중에는 저장되지 않습니다.')).toBeVisible()
    expect((await mock('/__state')).hotel_inquiries).toHaveLength(0)

    await page.keyboard.press('Escape')
    await page.getByRole('button', { name: '미리보기 끝내기' }).click()
    await expect(page.getByText('Said 님의 화면 미리보기 중')).toHaveCount(0)
    await expect(page.getByRole('tab', { name: /회원 관리/ })).toBeVisible()
  })
})

test.describe('hotel inquiries', () => {
  test('a group that needs a 5★ night shows it, and its last stay is never secured below 5★', async ({ page, context }) => {
    const me = { id: USERS.admin.id, name: 'Ops Uno' }
    await mock('/__edit', {
      id: 'E2E-2',
      patch: {
        status: 'pending',
        assignee: me,
        specialConditions: [{ id: 'c5', kind: 'fiveStar', nights: 1, cities: [] }],
        stays: [{ id: 'E2E-2-s1', city: 'Madrid', checkIn: '2027-03-10', checkOut: '2027-03-12', stars: 4, owner: me }],
        negotiation: {},
      },
    })
    await signIn(context, 'admin')
    await page.goto('/')
    await page.getByRole('tab', { name: '호텔 문의' }).click()
    await expect(page.getByText('이 그룹은 5성 호텔 1박 필요 · 확정된 호텔로 0박')).toBeVisible()
    await expect(page.getByRole('group', { name: '호텔 등급' }).getByRole('button', { name: /^5★.*필요/ })).toBeVisible()
    await page.getByRole('combobox', { name: /문의할 호텔/ }).click()
    await page.getByRole('option', { name: /Hotel Prueba/ }).click()
    await expect(page.getByText('이 호텔로 확정하면 조건을 채울 수 없음')).toBeVisible()
    await page.getByRole('combobox', { name: /문의할 호텔/ }).click()
    await page.getByRole('option', { name: /Hotel Segundo/ }).click()
    await expect(page.getByText('이 호텔로 조건 충족 가능')).toBeVisible()
    // The 5★ hotel is asked at 5★, not at the trip's 4★.
    await page.getByRole('button', { name: /메일 만들기/ }).click()
    await expect(page.getByRole('dialog').getByRole('textbox', { name: 'Mensaje' })).toHaveValue(/Madrid 5\*/i)
    await page.keyboard.press('Escape')

    // With a 4★ hotel on its only stay, the block cannot be secured.
    await mock('/__edit', { id: 'E2E-2', patch: { stays: [{ id: 'E2E-2-s1', city: 'Madrid', checkIn: '2027-03-10', checkOut: '2027-03-12', stars: 4, owner: me, hotelId: 'h-e2e' }] } })
    await page.reload()
    // A reload keeps the tab in use.
    await page.getByRole('tab', { name: /예약 파이프라인/ }).click()
    await page.getByRole('button', { name: 'Claim Group' }).first().click()
    const dialog = page.getByRole('dialog')
    await expect(dialog.getByRole('alert').filter({ hasText: '이 그룹은 5성 호텔 1박이 필요합니다' })).toBeVisible()
  })

  test('groups are listed by month and can be picked month by month', async ({ page, context }) => {
    const me = { id: USERS.admin.id, name: 'Ops Uno' }
    for (const [id, inDate, outDate] of [
      ['E2E-1', '2027-03-10', '2027-03-12'],
      ['E2E-2', '2027-04-10', '2027-04-12'],
    ]) {
      await mock('/__edit', {
        id,
        patch: {
          status: 'pending',
          assignee: me,
          stays: [{ id: `${id}-s1`, city: 'Madrid', checkIn: inDate, checkOut: outDate, stars: 4, owner: me }],
          negotiation: {},
        },
      })
    }
    await signIn(context, 'admin')
    await page.goto('/')
    await page.getByRole('tab', { name: '호텔 문의' }).click()
    // Star filter: only the 5★ hotel is offered, then all again.
    const starGroup = page.getByRole('group', { name: '호텔 등급' })
    await starGroup.getByRole('button', { name: /^5★/ }).click()
    await page.getByRole('combobox', { name: /문의할 호텔/ }).click()
    await expect(page.getByRole('option')).toHaveText([/Hotel Segundo · 5★/])
    await page.keyboard.press('Escape')
    await starGroup.getByRole('button', { name: /^전체 등급/ }).click()
    await page.getByRole('combobox', { name: /문의할 호텔/ }).click()
    // The list is grouped by category, 5★ first.
    await expect(page.getByRole('option')).toHaveText([/Hotel Segundo · 5★/, /Hotel Prueba · 4★/])
    await expect(page.getByRole('group', { name: '5★ · 1' })).toBeVisible()
    await page.getByRole('option', { name: /Hotel Prueba/ }).click()
    await expect(page.getByRole('button', { name: '메일 만들기 (2팀)' })).toBeVisible()
    // Untick a whole month from its heading.
    await page.getByRole('checkbox', { name: '2027년 3월 모두 선택' }).uncheck()
    await expect(page.getByRole('button', { name: '메일 만들기 (1팀)' })).toBeVisible()
    // Show one month only: its groups are picked again.
    await page.getByRole('button', { name: /^2027년 3월/ }).click()
    await expect(page.getByRole('checkbox', { name: '2027년 4월 모두 선택' })).toHaveCount(0)
    await expect(page.getByRole('button', { name: '메일 만들기 (1팀)' })).toBeVisible()
    await page.getByRole('button', { name: '메일 만들기 (1팀)' }).click()
    const body = page.getByRole('dialog').getByRole('textbox', { name: 'Mensaje' })
    await expect(body).toHaveValue(/MARZO 2027/)
    await expect(body).not.toHaveValue(/ABRIL 2027/)
  })

  test('a group back in the city the next month is asked with its departure month', async ({ page, context }) => {
    const me = { id: USERS.admin.id, name: 'Ops Uno' }
    // Madrid, Toledo, Madrid again: the second Madrid night falls in April, the group leaves in March.
    await mock('/__edit', {
      id: 'E2E-1',
      patch: {
        status: 'pending',
        assignee: me,
        stays: [
          { id: 'E2E-1-s1', city: 'Madrid', checkIn: '2027-03-30', checkOut: '2027-03-31', stars: 4, owner: me },
          { id: 'E2E-1-s2', city: 'Toledo', checkIn: '2027-03-31', checkOut: '2027-04-01', stars: 4, owner: me },
          { id: 'E2E-1-s3', city: 'Madrid', checkIn: '2027-04-01', checkOut: '2027-04-02', stars: 4, owner: me },
        ],
        negotiation: {},
      },
    })
    await mock('/__edit', {
      id: 'E2E-2',
      patch: {
        status: 'pending',
        assignee: me,
        stays: [{ id: 'E2E-2-s1', city: 'Madrid', checkIn: '2027-04-10', checkOut: '2027-04-12', stars: 4, owner: me }],
        negotiation: {},
      },
    })
    await signIn(context, 'admin')
    await page.goto('/')
    await page.getByRole('tab', { name: '호텔 문의' }).click()
    await page.getByRole('combobox', { name: /문의할 호텔/ }).click()
    await page.getByRole('option', { name: /Hotel Prueba/ }).click()
    await page.getByRole('button', { name: /^2027년 3월/ }).click()
    await page.getByRole('button', { name: '메일 만들기 (2팀)' }).click()
    const body = page.getByRole('dialog').getByRole('textbox', { name: 'Mensaje' })
    await expect(body).toHaveValue(/IN: 30[^\n]*OUT: 31/)
    await expect(body).toHaveValue(/IN: 01[^\n]*OUT: 02/)
    await expect(body).toHaveValue(/MARZO 2027 \(1 grupo\)/)
    await expect(body).not.toHaveValue(/ABRIL 2027/)
  })

  test('a hotel that never answered is not told: its question just closes when another hotel takes the group', async ({ page, context }) => {
    const me = { id: USERS.admin.id, name: 'Ops Uno' }
    await mock('/__edit', {
      id: 'E2E-2',
      patch: {
        status: 'pending',
        assignee: me,
        stays: [{ id: 'E2E-2-s1', city: 'Madrid', checkIn: '2027-03-10', checkOut: '2027-03-12', stars: 4, owner: me }],
        negotiation: {},
      },
    })
    await signIn(context, 'admin')
    await page.goto('/')
    await page.getByRole('tab', { name: '호텔 문의' }).click()
    for (const name of [/Hotel Prueba/, /Hotel Segundo/]) {
      await page.getByRole('combobox', { name: /문의할 호텔/ }).click()
      await page.getByRole('option', { name }).click()
      await page.getByRole('button', { name: /^메일 만들기/ }).click()
      await page.getByRole('dialog').getByRole('button', { name: '발송 완료 기록' }).click()
      await expect(page.getByRole('dialog')).toHaveCount(0)
    }
    const prueba = page.locator('div.rounded-md.border').filter({ has: page.getByText('Hotel Prueba', { exact: true }) })
    await page.getByRole('button', { name: /^Hotel Prueba \d+개 단체/ }).click()
    await prueba.getByRole('listitem').filter({ hasText: 'Claim Group' }).getByRole('button', { name: '가능' }).click()
    await fillQuote(page, { single: '88', twin: '99', deposit: 20, save: '가능으로 기록 + 저장' })
    await expect(page.getByText('Claim Group → Hotel Prueba 배정했습니다.')).toBeVisible()
    // Hotel Segundo never answered: nothing to tell it, and it no longer waits for an answer.
    await expect(page.getByRole('heading', { name: /취소 알림 필요/ })).toHaveCount(0)
    await expect(page.getByRole('button', { name: /^Hotel Segundo/ })).toHaveCount(0)
  })

  test('one email asks a hotel about several groups; a yes places the group, the other hotel must be told', async ({ page, context }) => {
    const me = { id: USERS.admin.id, name: 'Ops Uno' }
    for (const id of ['E2E-1', 'E2E-2']) {
      await mock('/__edit', {
        id,
        patch: {
          status: 'pending',
          assignee: me,
          stays: [{ id: `${id}-s1`, city: 'Madrid', checkIn: '2027-03-10', checkOut: '2027-03-12', stars: 4, owner: me }],
          negotiation: {},
        },
      })
    }
    await signIn(context, 'admin')
    await page.goto('/')
    await page.getByRole('tab', { name: '호텔 문의' }).click()

    // Ask both hotels about both groups.
    for (const name of [/Hotel Prueba/, /Hotel Segundo/]) {
      await page.getByRole('combobox', { name: /문의할 호텔/ }).click()
      await page.getByRole('option', { name }).click()
      await page.getByRole('button', { name: '메일 만들기 (2팀)' }).click()
      const dialog = page.getByRole('dialog')
      const body = dialog.getByRole('textbox', { name: 'Mensaje' })
      await expect(body).toHaveValue(/1\. Claim Group/)
      await expect(body).toHaveValue(/2\. Proof Group/)
      await expect(body).not.toHaveValue(/dividir un grupo/)
      await expect(body).toHaveValue(/=== MARZO 2027 \(2 grupos\) ===/)
      await dialog.getByRole('button', { name: '발송 완료 기록' }).click()
      await expect(dialog).toHaveCount(0)
    }
    await expect(page.getByRole('heading', { name: '답변 대기 4' })).toBeVisible()

    // The open questions are one line per hotel; the hotel's groups open under it.
    await expect(page.getByRole('button', { name: '가능' })).toHaveCount(0)
    for (const h of ['Hotel Prueba', 'Hotel Segundo']) {
      const header = page.getByRole('button', { name: new RegExp(`^${h} 2개 단체`) })
      await expect(header).toHaveAttribute('aria-expanded', 'false')
      await header.click()
      await expect(header).toHaveAttribute('aria-expanded', 'true')
    }
    await expect(page.getByRole('button', { name: '가능' })).toHaveCount(4)

    // Hotel Segundo is negotiating Claim Group: still open, marked, and can be set back.
    const segundoClaim = page
      .locator('div.rounded-md.border')
      .filter({ has: page.getByText('Hotel Segundo', { exact: true }) })
      .getByRole('listitem')
      .filter({ hasText: 'Claim Group' })
    await segundoClaim.getByRole('button', { name: '협의중' }).click()
    await expect(segundoClaim.getByRole('button', { name: '협의중' })).toHaveAttribute('aria-pressed', 'true')
    await expect(segundoClaim.getByText('협의중', { exact: true }).first()).toBeVisible()
    await expect(page.getByRole('heading', { name: '답변 대기 4' })).toBeVisible()
    await expect
      .poll(async () => (await (await fetch(`${MOCK}/__state`)).json()).hotel_inquiries.filter((i: { status: string }) => i.status === 'negotiating').length)
      .toBe(1)

    // Hotel Prueba takes Claim Group: Hotel Segundo must be told to let it go.
    const prueba = page
      .locator('div.rounded-md.border')
      .filter({ has: page.getByText('Hotel Prueba', { exact: true }) })
      .filter({ has: page.getByRole('button', { name: '가능' }) })
    await prueba.getByRole('listitem').filter({ hasText: 'Claim Group' }).getByRole('button', { name: '가능' }).click()
    // A yes needs this booking's quote first.
    await fillQuote(page, { single: '88', twin: '99', deposit: 20, save: '가능으로 기록 + 저장' })
    await expect(page.getByText('Claim Group → Hotel Prueba 배정했습니다.')).toBeVisible()
    // Only because Hotel Segundo answered and holds rooms ("협의중"); a hotel that never answered just closes.
    await expect(page.getByRole('heading', { name: /취소 알림 필요 1/ })).toBeVisible()
    await expect(page.getByRole('button', { name: '알림 불필요' })).toBeVisible()
    await page.getByRole('button', { name: '취소 알림 메일' }).click()
    await expect(page.getByRole('dialog').getByRole('textbox', { name: 'Mensaje' })).toHaveValue(/- Claim Group/)
    await page.getByRole('dialog').getByRole('button', { name: '발송 완료 기록' }).click()
    await expect(page.getByRole('heading', { name: /취소 알림 필요/ })).toHaveCount(0)
    await expect(page.getByRole('heading', { name: '답변 대기 2' })).toBeVisible()

    // The hotel's confirmation email, attached once for the groups it covers.
    // Conflict Group is also with Hotel Prueba but is someone else's: shown, left out.
    const proof = page.locator('div.rounded-md.border').filter({ has: page.getByRole('button', { name: /확정 메일 올리기/ }) })
    await expect(proof.getByRole('listitem').filter({ hasText: 'Conflict Group' }).getByRole('checkbox')).toBeDisabled()
    const chooser = page.waitForEvent('filechooser')
    await page.getByRole('button', { name: '확정 메일 올리기 (1팀)' }).click()
    await (await chooser).setFiles({ name: 'confirmacion.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4') })
    await expect(page.getByText('1팀에 블록 확정 증빙을 붙였습니다.')).toBeVisible()
    // Only the other person's group is left, so there is nothing for me to upload.
    await expect(page.getByRole('heading', { name: '블록 확정 증빙 일괄 첨부 1' })).toBeVisible()
    await expect(page.getByRole('button', { name: /확정 메일 올리기/ })).toHaveCount(0)
  })
})

test.describe('hotel inquiries: nights in a row', () => {
  test('two nights are asked together; a hotel with only one night takes it and the other night is asked again', async ({ page, context }) => {
    const me = { id: USERS.admin.id, name: 'Ops Uno' }
    const record = { at: '2026-12-20T10:00:00.000Z', byId: USERS.admin.id, byName: 'Ops Uno' }
    // The first night already has Hotel Prueba (quote only, no block): it stays in the list with the second night.
    await mock('/__edit', {
      id: 'E2E-2',
      patch: {
        status: 'in_progress',
        assignee: me,
        stays: [
          { id: 'E2E-2-s1', city: 'Madrid', checkIn: '2027-03-10', checkOut: '2027-03-11', stars: 4, owner: me, hotelId: 'h-e2e' },
          { id: 'E2E-2-s2', city: 'Madrid', checkIn: '2027-03-11', checkOut: '2027-03-12', stars: 4, owner: me },
        ],
        negotiation: { 'E2E-2-s1': { steps: ['quoteRequested', 'quoteReceived'], checks: { quoteRequested: record, quoteReceived: record } } },
      },
    })
    await signIn(context, 'admin')
    await page.goto('/')
    await page.getByRole('tab', { name: '호텔 문의' }).click()
    const row = page.getByRole('listitem').filter({ has: page.getByRole('checkbox', { name: 'Claim Group 2027-03-10' }) })
    await expect(row).toContainText('2박')
    await expect(row.getByText('임시: Hotel Prueba · 블록 전')).toBeVisible()

    // One line in the email for both nights; one check for the group.
    await page.getByRole('combobox', { name: /문의할 호텔/ }).click()
    await page.getByRole('option', { name: /Hotel Segundo/ }).click()
    await row.getByRole('checkbox').check()
    await page.getByRole('button', { name: '메일 만들기 (1팀)' }).click()
    const body = page.getByRole('dialog').getByRole('textbox', { name: 'Mensaje' })
    await expect(body).toHaveValue(/1\. Claim Group[^\n]*IN: 10[^\n]*OUT: 12[^\n]*\(2 NOCHES\)/)
    await expect(body).not.toHaveValue(/2\. Claim Group/)
    await page.getByRole('dialog').getByRole('button', { name: '발송 완료 기록' }).click()
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await expect.poll(async () => (await mock('/__state')).hotel_inquiries.length).toBe(2)

    // Hotel Segundo has the second night only.
    await page.getByRole('button', { name: /^Hotel Segundo 1개 단체/ }).click()
    await page.getByRole('button', { name: '일부만 가능' }).click()
    const pick = page.getByRole('dialog', { name: /가능한 밤 선택/ })
    await pick.getByRole('checkbox').nth(1).check()
    await pick.getByRole('button', { name: '1박 견적 입력' }).click()
    // The hotel wants the deposit in two payments.
    await fillQuote(page, {
      single: '88',
      twin: '99',
      deposit: [
        { percent: 30, due: '2027-01-10' },
        { percent: 20, due: '2027-02-10' },
      ],
      save: '가능으로 기록 + 저장',
    })
    await expect(page.getByText('나머지 1박은 호텔 문의 목록에 남았습니다.')).toBeVisible()

    const state = await mock('/__state')
    const r = state.reservations.find((x: { id: string }) => x.id === 'E2E-2')
    expect(r.data.stays.map((s: { hotelId?: string }) => s.hotelId)).toEqual(['h-e2e', 'h-e2e-2'])
    expect(r.data.negotiation['E2E-2-s2'].rates).toMatchObject({ single: 88, twin: 99 })
    expect(r.data.negotiation['E2E-2-s2'].deposit).toBe(50)
    expect(r.data.negotiation['E2E-2-s2'].depositSchedule).toEqual([
      { percent: 30, due: '2027-01-10' },
      { percent: 20, due: '2027-02-10' },
    ])
    expect(state.hotel_inquiries.map((i: { stay_id: string; status: string }) => `${i.stay_id}:${i.status}`).sort()).toEqual([
      'E2E-2-s1:declined',
      'E2E-2-s2:accepted',
    ])
    // Both nights still wait for a block, so both stay in the list to be asked.
    await expect(row).toContainText('임시: ')
  })
})

test.describe('workspace: nights in a row', () => {
  test('a hotel chosen for one night also takes the next night in the same city', async ({ page, context }) => {
    const me = { id: USERS.admin.id, name: 'Ops Uno' }
    await mock('/__edit', {
      id: 'E2E-2',
      patch: {
        status: 'pending',
        assignee: me,
        stays: [
          { id: 'E2E-2-s1', city: 'Madrid', checkIn: '2027-03-10', checkOut: '2027-03-11', stars: 4, owner: me },
          { id: 'E2E-2-s2', city: 'Madrid', checkIn: '2027-03-11', checkOut: '2027-03-12', stars: 4, owner: me },
          { id: 'E2E-2-s3', city: 'Toledo', checkIn: '2027-03-12', checkOut: '2027-03-13', stars: 4, owner: me },
        ],
        negotiation: {},
      },
    })
    await mock('/__set', {
      hotel_inquiries: [
        { id: 1, batch: 'b', hotel_id: 'h-e2e', reservation_id: 'E2E-1', stay_id: 'E2E-1-s1', city: 'Madrid', status: 'declined', asked_at: '2026-12-01T00:00:00Z', asked_by_name: 'Ops Uno', answered_at: null },
      ],
    })
    await signIn(context, 'admin')
    await page.goto('/')
    await page.getByRole('row').filter({ hasText: 'E2E-2' }).getByRole('button', { name: 'Claim Group' }).click()
    const dialog = page.getByRole('dialog').first()
    await dialog.getByRole('combobox', { name: '협상 호텔' }).first().click()
    // Hotel Prueba was asked about a group before: the city's most used hotel, marked ⭐ and listed first.
    await expect(page.getByRole('group', { name: '⭐ 즐겨쓰는 호텔 1' }).getByRole('option')).toHaveText([/^⭐ Hotel Prueba/])
    await page.screenshot({ path: 'test-results/favorite-hotels.png' })
    await page.getByRole('option', { name: /Hotel Prueba/ }).click()
    await expect(page.getByText(/이어지는 같은 도시의 밤\(03\.11\)도 Hotel Prueba/)).toBeVisible()
    await expect
      .poll(async () => (await mock('/__state')).reservations.find((x: { id: string }) => x.id === 'E2E-2').data.stays.map((s: { hotelId?: string }) => s.hotelId ?? null))
      .toEqual(['h-e2e', 'h-e2e', null])
  })
})

test.describe('releasing a block the agency was asked to confirm', () => {
  test('step 4 comes off only with a reason, which the agency reads in the chat', async ({ page, context, browser }) => {
    const me = { id: ADMIN_ID, name: 'Ops Uno' }
    const block = { at: '2026-12-02T10:00:00.000Z', byId: ADMIN_ID, byName: 'Ops Uno', evidence: { name: 'b.png', size: 68, path: 'evidence/e2e-hotel.png' } }
    await mock('/__edit', {
      id: 'E2E-2',
      patch: {
        status: 'in_progress',
        assignee: me,
        stays: [{ id: 'E2E-2-s1', city: 'Madrid', checkIn: '2027-03-10', checkOut: '2027-03-12', stars: 4, hotelId: 'h-e2e', owner: me }],
        negotiation: {
          'E2E-2-s1': {
            steps: ['quoteRequested', 'quoteReceived', 'optionHeld'],
            checks: { optionHeld: block },
            rates: { single: 80, twin: 100 },
            deposit: 0,
            confirmBy: '2027-01-15',
            quote: { at: '2026-12-16T10:00:00Z', byId: 'x', byName: 'Ops', evidence: { name: 'respuesta.png', size: 3, path: 'evidence/old.png' } },
          },
        },
      },
    })
    await signIn(context, 'admin')
    await page.goto('/')
    await page.getByRole('row').filter({ hasText: 'E2E-2' }).getByRole('button', { name: 'Claim Group' }).click()
    const dialog = page.getByRole('dialog').first()
    await dialog.getByRole('button', { name: '모두 펼치기' }).click()
    await dialog.getByRole('checkbox', { name: /호텔 조건 메일 → 고객사 확정 요청/ }).click()
    const release = page.getByRole('dialog', { name: '블록(4단계)을 해제합니다' })
    await expect(release).toContainText('고객사가 지금 확정하고 있을 수 있습니다')
    const confirm = release.getByRole('button', { name: '사유 남기고 해제' })
    await expect(confirm).toBeDisabled()
    // Cancelled: nothing changes.
    await release.getByRole('button', { name: '취소', exact: true }).click()
    const steps = async () => (await mock('/__state')).reservations.find((r: { id: string }) => r.id === 'E2E-2').data.negotiation['E2E-2-s1'].steps
    expect(await steps()).toContain('optionHeld')
    await dialog.getByRole('checkbox', { name: /호텔 조건 메일 → 고객사 확정 요청/ }).click()
    await release.getByLabel(/해제 사유/).fill('El hotel canceló el bloqueo')
    await confirm.click()
    await expect(release).toBeHidden()
    await expect.poll(steps).not.toContain('optionHeld')

    // The agency is told, with the reason, and sees it in the chat.
    const agencyContext = await browser.newContext()
    await signIn(agencyContext, 'agency')
    const agency = await agencyContext.newPage()
    await agency.goto('/')
    const popup = agency.getByRole('alertdialog').filter({ hasText: '운영팀이 호텔 블록을 해제했습니다' })
    await expect(popup).toContainText('El hotel canceló el bloqueo')
    await popup.getByRole('button', { name: '대화' }).click()
    await expect(agency.getByRole('dialog').getByText('El hotel canceló el bloqueo')).toBeVisible()
    await agencyContext.close()
  })
})

test.describe('Moroccan hotels are checked inside', () => {
  test('the agency sees only the name and that it is confirmed; the manager checks it', async ({ browser }) => {
    const said = { id: '33333333-3333-4333-8333-333333333333', name: 'Said' }
    const quote = (path: string) => ({ at: '2026-12-16T10:00:00Z', byId: 'x', byName: 'Ops', evidence: { name: 'cotizacion.png', size: 3, path } })
    const state = await mock('/__state')
    const ma = { id: 'h-ma', nameEs: 'Imperial Casablanca', city: 'Casablanca', stars: 4, contacts: [{ id: 'c', name: 'Reservas', email: 'res@imperial.test', phone: '' }], feeRate: 3, busParking: true, notes: '', rates: { single: 650, twin: 780 } }
    await mock('/__set', { hotels: [...state.hotels, { id: ma.id, data: ma, version: 0, updated_at: '2026-11-01T00:00:00Z' }] })
    await mock('/__edit', {
      id: 'E2E-2',
      patch: {
        status: 'in_progress',
        // Staff handle the booking and the city; the manager, who handles neither, still checks the hotel.
        assignee: said,
        stays: [
          { id: 'E2E-2-s1', city: 'Madrid', checkIn: '2027-03-10', checkOut: '2027-03-11', stars: 4, hotelId: 'h-e2e', owner: said },
          { id: 'E2E-2-s2', city: 'Casablanca', checkIn: '2027-03-11', checkOut: '2027-03-12', stars: 4, hotelId: 'h-ma', owner: said },
        ],
        negotiation: {
          'E2E-2-s1': { steps: ['optionHeld'], rates: { single: 85, twin: 105 }, deposit: 0, quote: quote('evidence/q1.png') },
          'E2E-2-s2': { steps: ['optionHeld'], rates: { single: 700, twin: 900 }, deposit: 20, quote: quote('evidence/qma.png') },
        },
        hotelApprovals: {},
        hotelRejections: {},
      },
    })

    // The agency: the Moroccan hotel's name, "being checked by TON EURASIA"; no rates, deposit or email, not even in the data.
    const agencyCtx = await browser.newContext({ deviceScaleFactor: 1 })
    await signIn(agencyCtx, 'agency')
    const agency = await agencyCtx.newPage()
    const loaded = agency.waitForResponse((r) => r.url().includes('visible_reservations'))
    await agency.goto('/')
    const data = JSON.stringify(await (await loaded).json())
    expect(data).not.toContain('qma.png')
    expect(data).not.toContain('900')
    const row = rowOf(agency, 'E2E-2')
    const casa = row.getByRole('listitem').filter({ hasText: 'Imperial Casablanca' })
    await expect(casa).toContainText('(TON EURASIA 확인 중)')
    await expect(casa).not.toContainText('MAD')
    await expect(casa).not.toContainText('디파짓')
    await expect(casa.getByRole('button', { name: '호텔 메일 보기' })).toHaveCount(0)
    await expect(casa.getByRole('button', { name: /^확정: / })).toHaveCount(0)
    // Only the Spanish hotel waits for the agency.
    await expect(agency.getByRole('alertdialog', { name: '호텔 확정 요청 1건' })).toBeVisible()

    // The manager: the request pops up at the bottom right and opens the workspace; confirming it is recorded as an
    // internal confirmation and answers the request.
    const now = (await mock('/__state')).notifications
    await mock('/__set', {
      notifications: [
        ...now,
        { id: 90, user_id: USERS.admin.id, reservation_id: 'E2E-2', kind: 'hotel_check_requested', detail: { group: 'Claim Group', city: 'Casablanca', stay: 'E2E-2-s2' }, created_at: new Date().toISOString(), read_at: null },
      ],
    })
    const opsCtx = await browser.newContext({ deviceScaleFactor: 1 })
    await signIn(opsCtx, 'admin')
    const ops = await opsCtx.newPage()
    await ops.goto('/')
    await ops.getByRole('tab', { name: /^내 할 일/ }).click()
    const popup = ops.getByRole('alertdialog', { name: /모로코 호텔 확인 1건/ })
    await expect(popup).toContainText('모로코 호텔 확인을 요청드립니다')
    await popup.getByRole('button', { name: '호텔 확인하기' }).click()
    const dialog = ops.getByRole('dialog').first()
    await dialog.getByRole('button', { name: /^카사블랑카 \(Casablanca\)/ }).click()
    await expect(dialog.getByText('관리자 확인 대기').first()).toBeVisible()
    await dialog.getByText('모로코 호텔은 고객사가 아니라 관리자가 확인합니다', { exact: false }).scrollIntoViewIfNeeded()
    await ops.screenshot({ path: 'test-results/morocco-check.png' })
    await dialog.getByRole('button', { name: '확인 · 확정' }).click()
    await expect(ops.getByText('모로코 호텔을 확정했습니다')).toBeVisible()
    await expect(dialog.getByText('관리자 확정 · Ops Uno')).toBeVisible()
    // Confirmed: the invoice can be asked for (without the city tax).
    await expect(dialog.getByRole('button', { name: '인보이스 요청 메일 (스페인어)' })).toBeVisible()
    await expect(dialog.getByText('도시세(시티택스)를 뺀 인보이스')).toBeVisible()
    const after = (await mock('/__state')).reservations.find((r: { id: string }) => r.id === 'E2E-2')
    expect(after.data.hotelApprovals['E2E-2-s2']).toMatchObject({ hotelId: 'h-ma', single: 700, twin: 900, deposit: 20, internal: true })
    await expect.poll(async () => (await mock('/__state')).notifications.find((n: { id: number }) => n.id === 90).read_at).not.toBeNull()
    await opsCtx.close()

    // The agency sees it confirmed.
    await agency.reload()
    await expect(rowOf(agency, 'E2E-2').getByRole('listitem').filter({ hasText: 'Imperial Casablanca' })).toContainText('확정')
    await agencyCtx.close()
  })
})
