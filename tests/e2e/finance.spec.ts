import { expect, test, type BrowserContext, type Page } from '@playwright/test'
import { ADMIN_ID, mock, resetMock, signIn } from './helpers'

test.beforeEach(async () => {
  await resetMock()
})

const pad = (n: number) => String(n).padStart(2, '0')
const today = () => {
  const d = new Date()
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}
const shortToday = () => today().slice(5).replace('-', '.')
const pdf = (name: string) => ({ name, mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4') })

async function book(id: string, checkIn: string) {
  const me = { id: ADMIN_ID, name: 'Ops Uno' }
  const block = { at: '2026-12-02T10:00:00.000Z', byId: ADMIN_ID, byName: 'Ops Uno', evidence: { name: 'b.png', size: 68, path: 'evidence/e2e-hotel.png' } }
  await mock('/__edit', {
    id,
    patch: {
      status: 'in_progress',
      assignee: me,
      stays: [{ id: `${id}-s1`, city: 'Madrid', checkIn, checkOut: '2027-03-12', stars: 4, hotelId: 'h-e2e', owner: me }],
      negotiation: { [`${id}-s1`]: { steps: ['quoteRequested', 'quoteReceived', 'optionHeld'], checks: { optionHeld: block } } },
    },
  })
}

async function sendCharge(ops: Page, group: string, amount: string) {
  const card = ops.getByRole('region', { name: 'Hotel Prueba' })
  await card.getByRole('row').filter({ hasText: group }).getByRole('button', { name: '호텔 최종 금액 전달' }).click()
  const dialog = ops.getByRole('dialog')
  await dialog.getByLabel('호텔 최종 금액 (€)').fill(amount)
  await dialog.getByLabel('호텔 인보이스 (필수)', { exact: true }).setInputFiles(pdf('invoice.pdf'))
  await expect(dialog.getByText('invoice.pdf')).toBeVisible()
  await dialog.getByRole('button', { name: '고객사에 전달' }).click()
  await expect(dialog).toBeHidden()
}

async function openFinance(context: BrowserContext) {
  const page = await context.newPage()
  await page.goto('/')
  await page.getByRole('button', { name: '재경', exact: true }).click()
  return page
}

test.describe('finance members and hotel credit', () => {
  test('ops pass on the hotel amount, finance confirms and pays; overpayment becomes credit used next time', async ({ page, context, browser }) => {
    await book('E2E-2', '2027-03-10')
    await book('E2E-3', '2027-04-10')
    await signIn(context, 'admin')
    await page.goto('/')

    // A manager marks the agency member as finance.
    await page.getByRole('tab', { name: /회원 관리/ }).click()
    const member = page.getByRole('row').filter({ hasText: 'agency@test.local' })
    await member.getByRole('button', { name: '재경 해제' }).or(member.getByRole('button', { name: '재경 지정' })).first().click()
    await expect(member.getByRole('button', { name: '재경 해제' })).toBeVisible()
    await expect.poll(async () => (await mock('/__state')).profiles.find((p: { email: string }) => p.email === 'agency@test.local').finance).toBe(true)

    // Operations pass on the hotel's final amount with its invoice.
    // The big ledger button at the top opens the tab.
    await page.getByRole('button', { name: /^정산·크레딧/ }).click()
    await expect(page.getByRole('tab', { name: /정산·크레딧/ })).toHaveAttribute('aria-selected', 'true')
    await page.screenshot({ path: 'test-results/ledger-ops.png' })
    await sendCharge(page, 'Claim Group', '800')

    // The agency's finance member confirms it and pays 1,000: 200 stays as credit with the hotel.
    const agencyContext = await browser.newContext()
    await signIn(agencyContext, 'agency')
    // A popup tells the finance member and opens the finance dialog.
    const agency = await agencyContext.newPage()
    await agency.goto('/')
    const popup = agency.getByRole('alertdialog').filter({ hasText: '호텔 최종 금액 확인 요청' })
    await expect(popup).toContainText('€800.00')
    await popup.getByRole('button', { name: '재경에서 확인' }).click()
    const fin = agency.getByRole('dialog')
    await expect(fin.getByText('확인할 호텔 최종 금액 1건')).toBeVisible()
    await fin.getByRole('button', { name: '최종 OK' }).click()
    await expect(fin.getByText('확인할 호텔 최종 금액 1건')).toBeHidden()
    // The finance team's mailbox, where final proformas go.
    const mailbox = fin.getByLabel('재경팀 메일 (PROFORMA 받는 주소)')
    await mailbox.fill('not-an-email')
    await fin.getByRole('button', { name: '저장', exact: true }).click()
    await expect(agency.getByText('메일 주소 형식이 맞지 않습니다.')).toBeVisible()
    await mailbox.fill('Finance@Agency.test')
    await fin.getByRole('button', { name: '저장', exact: true }).click()
    await expect(agency.getByText('재경팀 메일을 저장했습니다.')).toBeVisible()
    await expect(mailbox).toHaveValue('finance@agency.test')
    // Answered: the popup notice clears by itself.
    await expect(agency.getByRole('alertdialog').filter({ hasText: '호텔 최종 금액 확인 요청' })).toHaveCount(0)
    const card = fin.getByRole('region', { name: 'Hotel Prueba' })
    // "송금 완료": today's date is already filled in; no receipt to upload, nothing is emailed.
    const claim = card.getByRole('row').filter({ hasText: 'Claim Group' })
    await claim.getByRole('button', { name: '송금 완료' }).click()
    const pay = card.getByRole('group', { name: '송금 완료' })
    await expect(pay.getByLabel('송금일')).toHaveValue(today())
    await expect(pay.getByLabel('송금액 (€)')).toHaveValue('800')
    await expect(pay.getByText(/송금증/)).toHaveCount(0)
    await pay.getByLabel('송금액 (€)').fill('1000')
    await agency.screenshot({ path: 'test-results/finance-pay-done.png' })
    await pay.getByRole('button', { name: '송금 완료 확인' }).click()
    await expect(pay).toBeHidden()
    await expect(claim.getByText(`송금 완료 · ${shortToday()}`)).toBeVisible()
    await expect(claim.getByRole('button', { name: '송금 완료' })).toHaveCount(0)
    await expect(card.getByText(/이 호텔은 크레딧이 .*200.* 남았습니다\./)).toBeVisible()
    await card.getByText(/^내역/).click()
    // The final OK queued the proforma for the finance mailbox (no mail is set up in tests: it waits);
    // the transfer itself emails nothing.
    await expect(card.getByText(/메일/)).toHaveCount(1)
    await expect(card.getByText('PROFORMA 메일 대기 (메일 발송 설정 후 자동으로 갑니다)')).toBeVisible()
    // The big finance card on the main screen shows the credit and opens the same window.
    await agency.keyboard.press('Escape')
    const panel = agency.getByRole('button', { name: /재경 · 호텔 정산 열기/ })
    await expect(panel).toContainText('남은 크레딧 합계 €200.00')
    await expect(panel).toContainText('Hotel Prueba €200.00')
    await agency.screenshot({ path: 'test-results/finance-panel.png' })
    await panel.click()
    await expect(fin.getByRole('region', { name: 'Hotel Prueba' })).toBeVisible()

    // Next booking with the same hotel: the credit is shown and taken off; the hotel's agreement is required.
    await sendCharge(page, 'Conflict Group', '500')
    await agency.reload()
    await agency.getByRole('alertdialog').getByRole('button', { name: '재경에서 확인' }).click()
    await fin.getByRole('button', { name: '최종 OK' }).click()
    await card.getByRole('row').filter({ hasText: 'Conflict Group' }).getByRole('button', { name: '송금 완료' }).click()
    await expect(pay).toContainText(/이 호텔은 크레딧이 .*200.* 남았습니다/)
    await expect(pay.getByRole('textbox', { name: /크레딧 사용/ })).toHaveValue('200')
    await expect(pay.getByLabel('송금액 (€)')).toHaveValue('300')
    // A transfer cannot be dated in the future.
    await pay.getByLabel('송금일').fill('2099-01-01')
    await pay.getByRole('button', { name: '송금 완료 확인' }).click()
    await expect(pay).toBeVisible()
    await pay.getByLabel('송금일').fill('2026-12-01')
    await pay.getByRole('button', { name: '송금 완료 확인' }).click()
    // Not without the hotel's agreement to the deduction.
    await expect(pay).toBeVisible()
    await pay.getByLabel(/크레딧 차감 동의 메일/).first().setInputFiles(pdf('agreement.pdf'))
    await expect(pay.getByText('agreement.pdf')).toBeVisible()
    await pay.getByRole('button', { name: '송금 완료 확인' }).click()
    await expect(pay).toBeHidden()
    await expect(card.getByText('남은 크레딧 €0.00')).toBeVisible()
    const ledger = (await mock('/__state')).hotel_ledger
    expect(ledger.map((e: { kind: string; amount: number; credit_used: number; paid_on?: string }) => [e.kind, e.amount, e.credit_used, e.paid_on ?? null])).toEqual([
      ['charge', 800, 0, null],
      ['payment', 1000, 0, today()],
      ['charge', 500, 0, null],
      ['payment', 300, 200, '2026-12-01'],
    ])

    // Operations see each transfer with its date; there is no hotel email to chase.
    await page.reload()
    await page.getByRole('tab', { name: /정산·크레딧/ }).click()
    await expect(page.getByText(`송금일 ${shortToday()}`).first()).toBeVisible()
    await expect(page.getByRole('button', { name: '호텔에 직접 보냄' })).toHaveCount(0)
    await agencyContext.close()
  })

  test('finance sees the deposits to pay in one table and records the transfer there', async ({ context }) => {
    const me = { id: ADMIN_ID, name: 'Ops Uno' }
    const rec = { at: '2026-12-02T10:00:00.000Z', byId: ADMIN_ID, byName: 'Ops Uno' }
    await mock('/__edit', {
      id: 'E2E-2',
      patch: {
        status: 'in_progress',
        assignee: me,
        stays: [{ id: 'E2E-2-s1', city: 'Madrid', checkIn: '2027-03-10', checkOut: '2027-03-12', stars: 4, hotelId: 'h-e2e', owner: me }],
        negotiation: {
          'E2E-2-s1': {
            steps: ['quoteRequested', 'quoteReceived', 'optionHeld', 'invoiceReceived'],
            checks: {
              optionHeld: { ...rec, evidence: { name: 'b.png', size: 68, path: 'evidence/e2e-hotel.png' } },
              invoiceReceived: { ...rec, evidence: { name: 'factura.pdf', size: 8, path: 'evidence/factura.pdf' } },
            },
            rates: { single: 80, twin: 100 },
            deposit: 30,
            confirmBy: '2027-01-15',
          },
        },
      },
    })
    const { profiles } = await mock('/__state')
    await mock('/__set', { profiles: profiles.map((p: { email: string }) => (p.email === 'agency@test.local' ? { ...p, finance: true } : p)) })
    await signIn(context, 'agency')
    const page = await openFinance(context)
    const table = page.getByRole('dialog').getByRole('region', { name: '디파짓 납부 대상' })
    const row = table.getByRole('row').filter({ hasText: 'Claim Group' })
    await expect(row).toContainText('E2E-2')
    await expect(row).toContainText('Hotel Prueba')
    await expect(row).toContainText('30%')
    // (1 × 80 + 10 × 100) × 2 nights = 2,160; 30% = 648.
    await expect(row).toContainText('€648.00')
    // On the confirmation schedule the hotel's date is the D-30 automatic confirmation.
    await expect(row).toContainText('02.08')
    await expect(row).toContainText('호텔 확정 기한')
    await expect(row.getByRole('group', { name: '인보이스' }).getByRole('button', { name: /인보이스 1 .*최신/ })).toBeVisible()
    await expect(row).toContainText('미납')
    // Under the amount: the rooms, each type's rate × rooms × nights, and the total.
    const rooms = row.getByTestId('room-breakdown')
    await expect(rooms).toContainText('(S × 1) + (D × 10) = 11실 · 2박')
    await expect(rooms).toContainText('S 싱글 €80.00 × 1실 × 2박 = €160.00')
    await expect(rooms).toContainText('D 트윈 €100.00 × 10실 × 2박 = €2,000.00')
    await expect(rooms).toContainText('객실 총액 €2,160.00')
    // The hotel's settlement below has the same: the invoice and the rooms.
    const settle = page.getByRole('dialog').getByRole('region', { name: 'Hotel Prueba' }).getByRole('row').filter({ hasText: 'Claim Group' })
    await expect(settle.getByRole('group', { name: '인보이스' }).getByRole('button', { name: /인보이스 1 / })).toBeVisible()
    await expect(settle.getByTestId('room-breakdown')).toContainText('객실 총액 €2,160.00')
    await page.screenshot({ path: 'test-results/deposits.png', fullPage: true })
    await row.getByRole('button', { name: '송금 완료' }).click()
    const form = table.getByRole('group', { name: /송금/ })
    await expect(form.getByLabel(/금액/).first()).toHaveValue('648')
    await form.getByRole('button', { name: /송금 완료|저장/ }).last().click()
    await expect(table).toContainText('미납 디파짓이 없습니다.')
    await expect(table).toContainText('미납 0 / 1건')
  })

  test('a member who is not finance sees no finance button', async ({ context }) => {
    await signIn(context, 'agency')
    const page = await context.newPage()
    await page.goto('/')
    await expect(page.getByRole('button', { name: '서류함' })).toBeVisible()
    await expect(page.getByRole('button', { name: /^재경/ })).toHaveCount(0)
    await expect(page.getByRole('button', { name: /재경 · 호텔 정산 열기/ })).toHaveCount(0)
  })
})

test('a staff member answers finance about a disputed amount from the notice (the ledger tab is the manager\'s)', async ({ browser }) => {
  await book('E2E-2', '2027-03-10')
  const before = await mock('/__state')
  const at = new Date().toISOString()
  await mock('/__set', {
    hotel_ledger: [
      {
        id: 1, agency_id: 'ag-1', hotel_id: 'h-e2e', hotel_name: 'Hotel Prueba', reservation_id: 'E2E-2', stay_id: 'E2E-2-s1',
        group_name: 'Claim Group', check_in: '2027-03-10', city: 'Madrid', kind: 'charge', amount: 1278, credit_used: 0, status: 'disputed',
        files: [{ name: 'invoice.pdf', path: 'evidence/e2e-hotel.png', size: 10 }], agreement_files: [], note: null, created_by: null,
        created_by_name: 'Said', created_at: at, decided_by: null, decided_by_name: 'Agency Kim', decided_at: at,
        decide_note: '디파짓 €383.40을 이미 보냈으니 남은 금액은 €894.60입니다.', paid_on: null,
      },
    ],
    notifications: [
      ...before.notifications,
      { id: 900, user_id: '33333333-3333-4333-8333-333333333333', reservation_id: 'E2E-2', kind: 'ledger_disputed', detail: { group: 'Claim Group', checkIn: '2027-03-10', stay: 'E2E-2-s1', city: 'Madrid', amount: 1278, note: '디파짓 €383.40을 이미 보냈으니 남은 금액은 €894.60입니다.' }, created_at: at, read_at: null },
    ],
  })
  const ctx = await browser.newContext()
  await ctx.addInitScript(() => sessionStorage.setItem('ops-tab', 'todo'))
  await signIn(ctx, 'staff')
  const page = await ctx.newPage()
  await page.goto('/')
  // The clock-in reminder first (under a modal it is aria-hidden: found with hidden elements included).
  const later = page.getByRole('dialog', { name: '아직 출근을 누르지 않았습니다', includeHidden: true }).getByRole('button', { name: /나중에/, includeHidden: true })
  await later.waitFor()
  await later.dispatchEvent('click')
  await page.getByRole('button', { name: '정산·크레딧 열기' }).click()
  const dialog = page.getByRole('dialog', { name: 'Claim Group · 호텔 정산' })
  await expect(dialog).toContainText('남은 금액은 €894.60입니다')
  await expect(dialog.getByRole('button', { name: '예약 작업 열기 (인보이스 올리기)' })).toBeVisible()
  await dialog.getByLabel('재경팀에 보낼 답변').fill('디파짓은 호텔 금액에서 빠지지 않습니다. 디파짓 정산 후 남은 금액을 보내주세요.')
  await dialog.getByRole('button', { name: '답변 보내고 다시 확인 요청' }).click()
  await expect
    .poll(async () => (await mock('/__state')).hotel_ledger[0])
    .toMatchObject({ status: 'pending', note: '디파짓은 호텔 금액에서 빠지지 않습니다. 디파짓 정산 후 남은 금액을 보내주세요.' })
  await expect(dialog).toContainText('운영팀: “디파짓은')
  await expect.poll(async () => (await mock('/__state')).notifications.find((n: { id: number }) => n.id === 900).read_at).not.toBeNull()
  await ctx.close()
})
