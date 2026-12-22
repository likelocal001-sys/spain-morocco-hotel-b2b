import { expect, test } from '@playwright/test'
import { MOCK, mock, resetMock, signIn } from './helpers'

// Moroccan hotels are priced in dirhams: MAD on top, the euro guide (test rate 1 EUR = 10 MAD) under it.
test.beforeEach(async () => {
  await resetMock()
})

const fes = {
  id: 'h-fes',
  nameEs: 'Riad Prueba Fes',
  city: 'Fes',
  stars: 4,
  contacts: [{ id: 'c-fes', name: 'Reservas', email: 'reservas@riad.example', phone: '' }],
  feeRate: 3,
  busParking: true,
  notes: '',
  rates: { single: 900, twin: 1100 },
  ratesIncludeBreakfast: false,
  breakfastPrice: 80,
}

async function seed() {
  const state = await (await fetch(`${MOCK}/__state`)).json()
  await mock('/__set', { hotels: [...state.hotels, { id: fes.id, data: fes, version: 0, updated_at: '2026-11-01T00:00:00Z' }] })
  const quote = (path: string) => ({ at: '2026-12-16T10:00:00Z', byId: 'x', byName: 'Ops', evidence: { name: 'cotizacion.png', size: 3, path } })
  await mock('/__edit', {
    id: 'E2E-3',
    patch: {
      rooms: { single: 1, twin: 10, triple: 0 },
      stays: [
        { id: 'E2E-3-s1', city: 'Madrid', checkIn: '2027-05-02', checkOut: '2027-05-03', stars: 4, hotelId: 'h-e2e' },
        { id: 'E2E-3-s2', city: 'Fes', checkIn: '2027-05-03', checkOut: '2027-05-05', stars: 4, hotelId: 'h-fes' },
      ],
      negotiation: {
        'E2E-3-s1': { steps: ['optionHeld'], rates: { single: 85, twin: 105 }, deposit: 0, quote: quote('evidence/q1.png') },
        'E2E-3-s2': { steps: ['optionHeld'], rates: { single: 900, twin: 1100 }, deposit: 0, quote: quote('evidence/q2.png') },
      },
      hotelApprovals: {
        'E2E-3-s1': { hotelId: 'h-e2e', single: 85, twin: 105, deposit: 0, quotePath: 'evidence/q1.png', at: '2026-12-17T10:00:00Z' },
        'E2E-3-s2': { hotelId: 'h-fes', single: 900, twin: 1100, deposit: 0, quotePath: 'evidence/q2.png', at: '2026-12-17T10:00:00Z' },
      },
    },
  })
}

test('operations see a Moroccan hotel in dirhams with the euro guide; the agency sees no Moroccan price', async ({ browser }) => {
  await seed()
  // Operations: the confirmed total adds the dirhams (with their euros) to the euros.
  const opsCtx = await browser.newContext({ deviceScaleFactor: 1 })
  await signIn(opsCtx, 'admin')
  const ops = await opsCtx.newPage()
  await ops.goto('/')
  const opsRow = ops.getByRole('row').filter({ hasText: 'Conflict Group' })
  // Madrid: 85 + 10 × 105 = €1,135. Fes: (900 + 10 × 1,100) × 2 nights = 23,800 MAD ≈ €2,380.
  await expect(opsRow.getByTestId('confirmed-total-mad')).toHaveText(/€1,135(\.00)? \+ MAD\s?23,800 \(≈ €2,380\)/)
  // The Moroccan hotel's card: its rates and this group's amounts in dirhams, euros underneath.
  await opsRow.getByRole('button', { name: 'Riad Prueba Fes' }).click()
  const dialog = ops.getByRole('dialog')
  await expect(dialog).toContainText(/Single MAD\s?900 \(≈ €90\) · Twin MAD\s?1,100 \(≈ €110\)/)
  await expect(dialog).toContainText(/MAD\s?80 \(≈ €8\)/)
  const bill = dialog.getByRole('region', { name: '이 단체 객실 · 금액' })
  const twin = bill.getByRole('row').filter({ hasText: '트윈' })
  await expect(twin).toContainText(/MAD\s?22,000/)
  await expect(twin).toContainText('≈ €2,200')
  await expect(bill).toContainText(/이 호텔 총액\s*MAD\s?23,800\s*≈ €2,380/)
  await opsCtx.close()

  // The agency: Morocco is sold in the package price, so its hotels show no price anywhere.
  const context = await browser.newContext({ deviceScaleFactor: 1 })
  await signIn(context, 'agency')
  const page = await context.newPage()
  await page.goto('/')
  const row = page.getByRole('row').filter({ hasText: 'Conflict Group' })
  await expect(row).toContainText('S €85')
  await expect(row).toContainText('Riad Prueba Fes')
  await expect(row).not.toContainText('MAD')
  await expect(row.getByText(/확정 호텔 합계 €1,135/)).toBeVisible()
  await row.getByRole('button', { name: 'Riad Prueba Fes' }).click()
  const card = page.getByRole('dialog')
  await expect(card).toContainText('Riad Prueba Fes')
  await expect(card).not.toContainText('MAD')
  await expect(card.getByRole('region', { name: '이 단체 객실 · 금액' })).toHaveCount(0)
  await context.close()
})

test('operations enter a Moroccan hotel\'s rates in dirhams', async ({ browser }) => {
  await seed()
  const context = await browser.newContext({ deviceScaleFactor: 1, viewport: { width: 1400, height: 900 } })
  await signIn(context, 'admin')
  const page = await context.newPage()
  await page.goto('/')
  await page.getByRole('tab', { name: /호텔 & 견적 DB/ }).click()
  await page.getByRole('button', { name: '수정: Riad Prueba Fes' }).click()
  const form = page.getByRole('dialog')
  await expect(form.getByTestId('mad-notice')).toBeVisible()
  await expect(form).toContainText('룸 타입별 기본 요금 (MAD/객실·박)')
  await expect(form.locator('#h-rate-twin')).toHaveAttribute('placeholder', 'MAD')
  await expect(form.getByText('≈ €110')).toBeVisible()
  // A Moroccan hotel's tax is TVA 20 %; the rates can be half board (breakfast and dinner).
  await expect(form.getByText('부가세 TVA 20%')).toBeVisible()
  await expect(form.getByText('부가세 IVA 10%')).toHaveCount(0)
  await form.getByText('석식 포함 (HB)').click()
  await expect(form.getByRole('radio', { name: '석식 포함 (HB)' })).toBeChecked()
  await expect(form.getByText('조식 별도 요금')).toHaveCount(0)
  await context.close()
})
