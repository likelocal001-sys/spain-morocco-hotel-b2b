import { expect, test } from '@playwright/test'
import { mock, resetMock, signIn } from './helpers'

test.beforeEach(async () => {
  await resetMock()
})

test('hotel notice: one prefilled Outlook email per hotel; opening it marks it sent for the whole team', async ({ browser }) => {
  const context = await browser.newContext({ deviceScaleFactor: 1, viewport: { width: 1400, height: 900 } })
  await context.route('https://outlook.office.com/**', (route) => route.fulfill({ status: 200, contentType: 'text/html', body: '<p>outlook</p>' }))
  await signIn(context, 'admin')
  const page = await context.newPage()
  await page.goto('/')
  await page.getByRole('tab', { name: /호텔 & 견적 DB/ }).click()
  // The two test hotels share one address but each gets its own email; the hotel without an address is left out.
  await page.getByRole('button', { name: /호텔 안내 메일/ }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByTestId('notice-progress')).toHaveText('보냄 0 / 2')
  await expect(dialog).toContainText('Carta_autorizacion_TON_EURASIA_Like_Local.pdf')
  await expect(dialog.getByText('이 주소를 쓰는 다른 호텔 1곳이 더 있습니다', { exact: false })).toHaveCount(2)
  await expect(dialog).not.toContainText('HOTEL IMPORTADO SOLO NOMBRE')

  const [popup] = await Promise.all([page.waitForEvent('popup'), dialog.getByRole('button', { name: 'Outlook으로 열기' }).first().click()])
  const url = new URL(popup.url())
  expect(url.searchParams.get('to')).toBe('reservas@hotel.test')
  expect(url.searchParams.get('subject')).toBe('TON TOUR – Nuevo contacto para reservas de grupos: Like Local')
  const body = url.searchParams.get('body')!
  expect(body).toMatch(/^Estimados señores:\n\nLes informamos de que, a partir de ahora, Like Local gestionará en nombre de TON TOUR \(TON EURASIA S\.L\.\)/)
  expect(body).toContain('CIF B56729213')
  expect(body).toMatch(/Un cordial saludo,\n\n$/)
  expect(body).not.toMatch(/Marruecos|Maroc|Tanger/)
  await popup.close()
  // Opening the email ticked it as sent; the row stays so a wrong tick can be undone.
  await expect(dialog.getByTestId('notice-progress')).toHaveText('보냄 1 / 2')
  await expect(dialog.getByRole('checkbox', { name: /^보냄 · / }).first()).toBeChecked()
  await dialog.getByRole('checkbox', { name: /^보냄 · / }).first().click()
  await expect(dialog.getByTestId('notice-progress')).toHaveText('보냄 0 / 2')

  // Month filter: only the hotel of the March group.
  await dialog.getByRole('combobox', { name: '예약이 있는 달' }).click()
  await page.getByRole('option', { name: '2027년 3월 · 1' }).click()
  await expect(dialog.getByTestId('notice-progress')).toHaveText('보냄 0 / 1')
  await expect(dialog.getByRole('checkbox', { name: /^보냄 · / })).toHaveCount(1)
  await dialog.getByRole('combobox', { name: '예약이 있는 달' }).click()
  await page.getByRole('option', { name: '전체 월' }).click()
  await expect(dialog.getByTestId('notice-progress')).toHaveText('보냄 0 / 2')

  // Already sent yesterday without the mark: tick the boxes.
  await dialog.getByRole('checkbox', { name: '보냄 · Hotel Segundo' }).click()
  await expect(dialog.getByTestId('notice-progress')).toHaveText('보냄 1 / 2')
  await dialog.getByRole('checkbox', { name: '보냄 · Hotel Prueba' }).click()
  await expect(dialog.getByTestId('notice-progress')).toHaveText('보냄 2 / 2')
  await expect
    .poll(async () => {
      const state = await mock('/__state')
      return state.hotels.filter((h: { data: { notice?: unknown } }) => h.data.notice).map((h: { id: string }) => h.id).sort()
    })
    .toEqual(['h-e2e', 'h-e2e-2'])

  // Undo from the full list.
  await dialog.getByRole('checkbox', { name: '안 보낸 호텔만' }).click()
  await dialog.getByRole('checkbox', { name: '보냄 · Hotel Prueba' }).click()
  await expect(dialog.getByTestId('notice-progress')).toHaveText('보냄 1 / 2')
  await context.close()
})
