import { expect, test } from '@playwright/test'
import { MOCK, resetMock, signIn } from './helpers'

test.beforeEach(async () => {
  await resetMock()
})

test.describe("the agency's person in charge of each group", () => {
  test('the agency picks who follows each group, sees only its own groups, and operations see who it is', async ({ browser }) => {
    const context = await browser.newContext({ deviceScaleFactor: 1 })
    await signIn(context, 'agency')
    const page = await context.newPage()
    await page.goto('/')
    const row = (group: string) => page.getByRole('row').filter({ hasText: group })
    const filter = page.getByRole('radiogroup', { name: '고객사 담당' })
    await expect(filter.getByRole('radio', { name: /내 담당\s*0/ })).toBeVisible()
    await expect(filter.getByRole('radio', { name: /담당 미지정\s*3/ })).toBeVisible()

    // Claim Group: me. Conflict Group: a colleague.
    await page.getByRole('combobox', { name: '고객사 담당: Claim Group' }).click()
    await page.getByRole('listbox').getByRole('option', { name: 'Agency Kim (나)' }).click()
    await expect(page.getByText('고객사 담당을 바꿨습니다')).toBeVisible()
    await expect(page.getByRole('combobox', { name: '고객사 담당: Claim Group' })).toContainText('Agency Kim')
    // The first list has closed before the next one opens (its options linger hidden while it animates out).
    await expect(page.getByRole('listbox')).toHaveCount(0)
    await page.getByRole('combobox', { name: '고객사 담당: Conflict Group' }).click()
    await page.getByRole('listbox').getByRole('option', { name: 'Agency Lee' }).click()
    await expect(page.getByRole('combobox', { name: '고객사 담당: Conflict Group' })).toContainText('Agency Lee')

    // Only mine.
    await filter.getByRole('radio', { name: /내 담당\s*1/ }).click()
    await expect(row('Claim Group')).toBeVisible()
    await expect(row('Conflict Group')).toHaveCount(0)
    await expect(row('Proof Group')).toHaveCount(0)
    // Remembered on this browser.
    await page.reload()
    await expect(filter.getByRole('radio', { name: /내 담당/ })).toHaveAttribute('aria-checked', 'true')
    await expect(row('Conflict Group')).toHaveCount(0)
    await filter.getByRole('radio', { name: /담당 미지정\s*1/ }).click()
    await expect(row('Proof Group')).toBeVisible()
    await expect(row('Claim Group')).toHaveCount(0)
    await filter.getByRole('radio', { name: /전체/ }).click()
    await expect(row('Conflict Group')).toBeVisible()

    // An ordinary save of the booking keeps it (only set_agency_contact writes it).
    const saved = (await (await fetch(`${MOCK}/__state`)).json()).reservations.find((r: { id: string }) => r.id === 'E2E-3').data
    expect(saved.agencyContact).toMatchObject({ id: '44444444-4444-4444-8444-444444444444', name: 'Agency Lee', byName: 'Agency Kim' })
    expect(saved.agencyContactHistory).toHaveLength(1)
    await context.close()

    // Operations see who to talk to.
    const ops = await browser.newContext({ deviceScaleFactor: 1 })
    await signIn(ops, 'admin')
    const opsPage = await ops.newPage()
    await opsPage.goto('/')
    // In each booking's workspace.
    const contactOf = async (group: string) => {
      await opsPage.getByRole('row').filter({ hasText: group }).getByRole('button', { name: group }).click()
      const ws = opsPage.getByRole('dialog', { name: group })
      await expect(ws).toBeVisible()
      return ws
    }
    await expect((await contactOf('Conflict Group')).getByText('고객사 담당 Agency Lee')).toBeVisible()
    await opsPage.keyboard.press('Escape')
    await expect((await contactOf('Claim Group')).getByText('고객사 담당 Agency Kim')).toBeVisible()
    await opsPage.keyboard.press('Escape')
    await expect((await contactOf('Proof Group')).getByText(/고객사 담당/)).toHaveCount(0)
    await ops.close()
  })
})
