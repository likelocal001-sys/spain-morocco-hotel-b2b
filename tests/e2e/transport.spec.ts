import { expect, test } from '@playwright/test'
import { ADMIN_ID, MOCK, mock, resetMock, signIn } from './helpers'

// The order's SCHEDULE for operations, and how the group moves between cities (icons next to each city).
test.beforeEach(async () => {
  await resetMock()
})

const cities = ['Madrid', 'Barcelona', 'Granada', 'Tanger', 'Fes']
const stays = cities.map((city, i) => ({
  id: `E2E-2-s${i}`,
  city,
  checkIn: `2027-03-${String(10 + i).padStart(2, '0')}`,
  checkOut: `2027-03-${String(11 + i).padStart(2, '0')}`,
  stars: 4,
}))

async function seed() {
  await mock('/__edit', {
    id: 'E2E-2',
    patch: {
      status: 'pending',
      groupName: 'TON 0310 SPM',
      // Only the person handling the booking changes the moves.
      assignee: { id: ADMIN_ID, name: 'Ops Uno' },
      checkIn: '2027-03-10',
      checkOut: '2027-03-15',
      stays,
      orderFile: { name: 'N.BKG_3월.xlsx', size: 2048, path: 'order/abc.xlsx' },
      orderSheet: '0310',
      flights: [
        { date: '2027-03-10', route: 'ICN / MAD', flight: 'KE 913', time: '11:05 / 19:00' },
        { date: '2027-03-15', route: 'CMN / ICN', flight: 'EK 752', time: '21:00 / 16:25+1' },
      ],
      schedule: [
        { day: 1, date: '2027-03-10', route: 'ICN/MAD IN', time: '11:05 / 19:00' },
        { day: 2, date: '2027-03-11', route: 'MAD - BCN CS(성가족성당)', marks: ['성가족성당'] },
        { day: 3, date: '2027-03-12', route: 'BCN/GRX - GRX CS(알함브라 궁전)', marks: ['알함브라 궁전'] },
        { day: 4, date: '2027-03-13', route: 'GRX - TARIFA - TNG' },
        { day: 5, date: '2027-03-14', route: 'TNG - CHEFCHAOUEN - FES' },
        { day: 6, date: '2027-03-15', route: 'FES - CMN &OUT - CMN/ICN', time: '21:00 / 16:25+1' },
      ],
    },
  })
}

test('operations see the order schedule and the move into each city, and can change a move', async ({ page, context }) => {
  await seed()
  await signIn(context, 'admin')
  await page.goto('/')
  const row = page.getByRole('row').filter({ hasText: 'TON 0310 SPM' }).first()
  // Arrival and departure flights around the cities.
  await expect(row.locator('[data-flight=arrival]')).toContainText('ICN → MAD · KE 913 · 03.10 19:00')
  await expect(row.locator('[data-flight=departure]')).toContainText('CMN → ICN · EK 752 · 03.15 21:00')
  // Madrid 🚌 (airport to the first hotel; the flight is the line above), then what the order's schedule says:
  // Barcelona 🚌 (MAD - BCN), Granada ✈ (BCN/GRX), Tanger ⛴ (TARIFA - TNG), Fes 🚌 (TNG - CHEFCHAOUEN - FES).
  const icon = (city: string) => row.getByRole('img', { name: new RegExp(`^${city} .*도착 ·`) })
  await expect(icon('마드리드')).toHaveAttribute('data-mode', 'bus')
  await expect(icon('바르셀로나')).toHaveAttribute('data-mode', 'bus')
  await expect(icon('바르셀로나')).toHaveAccessibleName(/수배서 기준/)
  await expect(icon('그라나다')).toHaveAttribute('data-mode', 'plane')
  await expect(icon('탕헤르')).toHaveAttribute('data-mode', 'ferry')
  await expect(icon('페스')).toHaveAttribute('data-mode', 'bus')

  // The schedule opens under the row, red parts in red.
  await row.getByRole('button', { name: '수배서 일정 (6일)' }).click()
  const panel = page.getByRole('region', { name: '수배서 일정' })
  await expect(panel).toContainText('TON 0310 SPM')
  await expect(panel.getByRole('row')).toHaveCount(7)
  await expect(panel.getByText('알함브라 궁전', { exact: true })).toHaveClass(/text-red-600/)
  await expect(panel.getByRole('row').filter({ hasText: 'DAY 3' }).getByRole('img', { name: '항공' })).toBeVisible()
  await expect(panel.getByRole('row').filter({ hasText: 'DAY 6' }).getByRole('img', { name: '항공' })).toBeVisible()
  await expect(panel.getByRole('button', { name: '원본 파일 열기' })).toBeVisible()

  // Granada by bus instead: saved for this stay, marked as chosen by staff; back to automatic.
  await row.getByRole('button', { name: /^그라나다 .*도착 ·/ }).click()
  await page.getByRole('menuitem', { name: '버스' }).click()
  await expect(icon('그라나다')).toHaveAttribute('data-mode', 'bus')
  await expect(icon('그라나다')).toHaveAccessibleName(/직원 지정/)
  await expect
    .poll(async () => (await (await fetch(`${MOCK}/__state`)).json()).reservations.find((r: { id: string }) => r.id === 'E2E-2').data.legModes)
    .toEqual({ 'E2E-2-s2': 'bus' })
  await row.getByRole('button', { name: /^그라나다 .*도착 ·/ }).click()
  await page.getByRole('menuitem', { name: '수배서·상품 URL 기준' }).click()
  await expect(icon('그라나다')).toHaveAttribute('data-mode', 'plane')
})

test('without the order schedule the product page decides; with neither the move is shown as not checked', async ({ page, context }) => {
  await mock('/__edit', {
    id: 'E2E-2',
    patch: {
      status: 'pending',
      groupName: 'TON 0310 URL',
      assignee: { id: ADMIN_ID, name: 'Ops Uno' },
      checkIn: '2027-03-10',
      checkOut: '2027-03-15',
      stays,
      schedule: [],
      flights: [],
      urlLegModes: { 'E2E-2-s2': 'plane' },
    },
  })
  await signIn(context, 'admin')
  await page.goto('/')
  const row = page.getByRole('row').filter({ hasText: 'TON 0310 URL' }).first()
  await expect(row.getByRole('img', { name: /^그라나다 .*도착 · 항공 · 상품 URL 기준/ })).toHaveAttribute('data-mode', 'plane')
  // Madrid → Barcelona: nothing says how, so no guess (no train from a rule).
  await expect(row.getByRole('img', { name: /^바르셀로나 .*· 교통편 미확인/ })).toHaveAttribute('data-mode', 'unknown')
  await expect(row.locator('[data-mode=train]')).toHaveCount(0)
})

test('the agency sees the same icons but cannot change them, and no schedule panel', async ({ page, context }) => {
  await seed()
  await signIn(context, 'agency')
  await page.goto('/')
  const row = page.getByRole('row').filter({ hasText: 'TON 0310 SPM' }).first()
  await expect(row.getByRole('img', { name: /^그라나다 .*도착 · 항공/ })).toBeVisible()
  await expect(row.getByRole('button', { name: /도착 ·|미확인/ })).toHaveCount(0)
  await expect(row.getByRole('button', { name: /수배서 일정/ })).toHaveCount(0)
})

test('links the agency wrote open in a new window, also for a team member who is not handling the booking', async ({ page, context }) => {
  await context.route('https://tour.example/**', (route) => route.fulfill({ contentType: 'text/html', body: '<h1>Tour page</h1>' }))
  await mock('/__edit', {
    id: 'E2E-2',
    patch: {
      groupName: 'TON 0401 LINK',
      // Someone else handles it: the workspace is locked for this user.
      assignee: { id: '33333333-3333-4333-8333-333333333333', name: 'Said' },
      productUrl: '- 스페인 9일 https://tour.example/package/1',
      requests: '식당 안내: https://tour.example/dinner.',
      stays: [{ id: 'E2E-2-s1', city: 'Madrid', checkIn: '2027-03-10', checkOut: '2027-03-12', stars: 4, requestNote: '호텔 위치 https://tour.example/map 참고' }],
    },
  })
  await signIn(context, 'admin')
  await page.goto('/')
  const row = page.getByRole('row').filter({ hasText: 'TON 0401 LINK' }).first()
  // In the list itself.
  const note = row.getByRole('link', { name: 'https://tour.example/map', exact: true })
  const [popup] = await Promise.all([context.waitForEvent('page'), note.click()])
  await expect(popup).toHaveURL('https://tour.example/map')
  await popup.close()
  await expect(row.getByRole('link', { name: /프랑스어 번역으로 열기: https:\/\/tour.example\/map/ })).toHaveAttribute(
    'href',
    'https://translate.google.com/translate?sl=auto&tl=fr&hl=fr&u=https%3A%2F%2Ftour.example%2Fmap',
  )

  // The product page straight from the list, and its French version.
  const product = row.getByRole('link', { name: '상품 페이지' })
  const [productTab] = await Promise.all([context.waitForEvent('page'), product.click()])
  await expect(productTab).toHaveURL('https://tour.example/package/1')
  await productTab.close()
  await expect(row.getByRole('link', { name: /프랑스어 번역으로 열기: https:\/\/tour.example\/package\/1/ })).toBeVisible()

  // In the booking's workspace, above the assignee lock.
  await row.getByRole('button', { name: 'TON 0401 LINK' }).click()
  const dialog = page.getByRole('dialog')
  for (const url of ['https://tour.example/package/1', 'https://tour.example/dinner', 'https://tour.example/map']) {
    const link = dialog.getByRole('link', { name: url, exact: true })
    const [tab] = await Promise.all([context.waitForEvent('page'), link.first().click()])
    await expect(tab).toHaveURL(url)
    await tab.close()
  }
})

