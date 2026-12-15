import { expect, test } from '@playwright/test'
import { signIn } from './helpers'

test('a team member builds their Outlook signature with their own phone; the company line is small and grey', async ({ page, context }) => {
  await signIn(context, 'admin')
  await page.goto('/')
  await page.getByRole('button', { name: '메일 서명' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('내 전화번호').fill('+34 611 222 333')
  const preview = dialog.getByTestId('signature-preview')
  await expect(preview).toContainText('Ops Uno')
  await expect(preview).toContainText('Like Local · Reservas de grupos para TON TOUR')
  await expect(preview).toContainText('Tel. +34 611 222 333 · ops@test.local')
  const company = preview.getByText(/Like Local Maroc SARL AU/)
  await expect(company).toHaveCSS('font-size', '9px')
  await expect(company).toHaveCSS('color', 'rgb(180, 176, 168)')
  // Text only, no remote image (spam filters score image + short text).
  await expect(preview.getByRole('img')).toHaveCount(0)
  await expect(preview.getByText('Like Local', { exact: true })).toHaveCSS('font-family', /Georgia/)
  // The number is kept for next time on this computer.
  await dialog.press('Escape')
  await page.reload()
  await page.getByRole('button', { name: '메일 서명' }).click()
  await expect(page.getByRole('dialog').getByLabel('내 전화번호')).toHaveValue('+34 611 222 333')
})

test('agencies have no signature button', async ({ page, context }) => {
  await signIn(context, 'agency')
  await page.goto('/')
  await expect(page.getByRole('button', { name: '로그아웃' })).toBeVisible()
  await expect(page.getByRole('button', { name: '메일 서명' })).toHaveCount(0)
})
