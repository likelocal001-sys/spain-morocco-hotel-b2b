import { expect, test } from '@playwright/test'
import ExcelJS from 'exceljs'
import { mock, resetMock, signIn } from './helpers'

test.beforeEach(resetMock)

/** An order workbook in the TON layout: one sheet per group (REF, flights, SCHEDULE, HOTEL table). */
async function orderWorkbook(groups: { sheet: string; ref: string; nights: [string, string][] }[]) {
  const wb = new ExcelJS.Workbook()
  const d = (iso: string) => new Date(`${iso}T00:00:00Z`)
  for (const g of groups) {
    const ws = wb.addWorksheet(g.sheet)
    ws.getColumn(5).width = 30
    const first = g.nights[0][0]
    const last = g.nights.at(-1)![0]
    const rows: (string | Date | null)[][] = [
      ['FROM :', 'TON / 담당', 'TON / 담당', null, null, null, null, null],
      ['REF', g.ref, g.ref, '- 스포 9일 TW', '- 스포 9일 TW', null, null, null],
      ['항공 스케줄', d(first), d(first), d(first), 'ICN / BCN', 'TW 407', '11:05 / 19:00', null],
      ['SCHEDULE', '하기와 같이 진행 부탁드립니다.', '하기와 같이 진행 부탁드립니다.', null, null, null, null, null],
      ['SCHEDULE', 'DAY 1', d(first), d(first), 'ICN/BCN IN', null, null, '11:05 / 19:00'],
      ['SCHEDULE', 'DAY 2', d(last), d(last), 'BCN - GRX CS(알함브라 궁전)', null, null, null],
      ['HOTEL', 'DATE', 'DATE', 'DATE', 'CITY', 'HOTEL', 'HOTEL', 'HOTEL'],
      ...g.nights.map(([date, city]) => ['HOTEL', d(date), d(date), d(date), city, '4 STAR HOTEL', '4 STAR HOTEL', '4 STAR HOTEL']),
    ]
    rows.forEach((row, i) => {
      ws.getRow(i + 1).values = row as ExcelJS.CellValue[]
      for (const c of [2, 3, 4]) if (row[c - 1] instanceof Date) ws.getCell(i + 1, c).numFmt = 'mm"월" dd"일"'
    })
    ws.getCell('A1').font = { bold: true, color: { argb: 'FFFF0000' } }
    ws.getCell('A1').border = { bottom: { style: 'thin' } }
  }
  return Buffer.from(await wb.xlsx.writeBuffer())
}

test('uploading the order again updates the booking already placed; the sheet opens as in Excel', async ({ browser }) => {
  // The group as placed earlier, under the name the status sheet gave it, with a hotel already found in Barcelona.
  await mock('/__edit', {
    id: 'E2E-2',
    patch: {
      groupName: 'TON 1002 57 TW',
      status: 'pending',
      checkIn: '2027-10-02',
      checkOut: '2027-10-04',
      city: 'Barcelona',
      rooms: { single: 3, twin: 15, triple: 0 },
      requests: 'Late arrival',
      stays: [
        { id: 'E2E-2-s1', city: 'Barcelona', checkIn: '2027-10-02', checkOut: '2027-10-03', stars: 4, hotelId: 'h-e2e', requestTags: [] },
        { id: 'E2E-2-s2', city: 'Valencia', checkIn: '2027-10-03', checkOut: '2027-10-04', stars: 4, requestTags: [] },
      ],
    },
  })
  const file = await orderWorkbook([
    // Same group: two nights in Barcelona now, then Granada instead of Valencia.
    { sheet: '1002', ref: '100257', nights: [['2027-10-02', 'BCN'], ['2027-10-03', 'BCN'], ['2027-10-04', 'GRX']] },
    // A group not ordered yet.
    { sheet: '1003', ref: '100358', nights: [['2027-10-03', 'MAD'], ['2027-10-04', 'MAD']] },
  ])

  const context = await browser.newContext({ viewport: { width: 1400, height: 1000 } })
  await signIn(context, 'agency')
  const page = await context.newPage()
  await page.goto('/')
  await page.getByRole('button', { name: /엑셀로 접수/ }).first().click()
  const dialog = page.getByRole('dialog')
  await expect(dialog).toContainText('이미 올린 수배서를 다시 올려도 예약이 중복되지 않습니다')
  await dialog.locator('input[type=file]').setInputFiles({ name: 'order.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: file })

  const same = dialog.getByRole('listitem').filter({ hasText: '시트 1002' })
  await expect(same).toContainText('업데이트')
  await expect(same).toContainText('TON 1002 57 TW')
  await expect(same).toContainText('REF 번호(출발일·번호)로 찾음')
  await expect(same).toContainText('숙박 삭제: 발렌시아')
  await expect(same).toContainText('숙박 추가: 그라나다')
  await expect(same).toContainText('객실 수 · 호텔 · 요청사항 · 루밍리스트는 기존 예약 그대로 유지됩니다.')
  await expect(same.getByRole('spinbutton')).toHaveCount(0)
  await expect(same.getByRole('checkbox').first()).toBeChecked()
  const fresh = dialog.getByRole('listitem').filter({ hasText: '시트 1003' })
  await expect(fresh.getByRole('combobox')).toContainText('새 예약으로 추가')
  await expect(fresh.getByLabel('그룹명')).toHaveValue('TON-100358')

  await dialog.getByRole('button', { name: '주문 확인 (2건)' }).click()
  await expect(dialog).toContainText('기존 예약 1건은 새로 만들지 않고 변경된 내용만 업데이트합니다.')
  await dialog.getByRole('button', { name: '주문 넣기 (2건)' }).click()
  await expect(dialog).toContainText('업데이트됨 · E2E-2')

  await expect
    .poll(async () => (await mock('/__state')).reservations.find((r: { id: string }) => r.id === 'E2E-2').data.orderSheet)
    .toBe('1002')
  const state = await mock('/__state')
  const updated = state.reservations.find((r: { id: string }) => r.id === 'E2E-2').data
  expect(updated.groupName).toBe('TON 1002 57 TW')
  expect(updated.rooms).toEqual({ single: 3, twin: 15, triple: 0 })
  expect(updated.requests).toBe('Late arrival')
  expect(updated.stays.map((s: { id: string; city: string; checkOut: string; hotelId?: string }) => [s.city, s.checkOut, s.hotelId ?? null])).toEqual([
    ['Barcelona', '2027-10-04', 'h-e2e'],
    ['Granada', '2027-10-05', null],
  ])
  expect(updated.stays[0].id).toBe('E2E-2-s1')
  expect(updated.schedule).toHaveLength(2)
  expect(updated.orderFile.path).toMatch(/^order\//)
  // Only the new group was added: no copy of the existing one.
  expect(state.reservations.filter((r: { data: { groupName: string } }) => /1002 ?57|100257/.test(r.data.groupName))).toHaveLength(1)
  expect(state.reservations.some((r: { data: { groupName: string } }) => r.data.groupName === 'TON-100358')).toBe(true)
  await page.keyboard.press('Escape')

  // The agency opens the group's sheet: drawn from the file it uploaded.
  await page.getByRole('row').filter({ hasText: 'TON 1002 57 TW' }).getByRole('button', { name: '수배서' }).click()
  const viewer = page.getByRole('dialog')
  await expect(viewer).toContainText('수배서 · TON 1002 57 TW')
  const sheet = viewer.getByRole('table', { name: '1002' })
  await expect(sheet).toContainText('BCN - GRX CS(알함브라 궁전)')
  await expect(sheet).toContainText('10월 04일')
  await expect(sheet.getByRole('cell', { name: 'FROM :' })).toHaveCSS('color', 'rgb(255, 0, 0)')
  await expect(viewer.getByRole('button', { name: '원본 엑셀 다운로드' })).toBeVisible()
  await viewer.getByRole('button', { name: '확대' }).click()
  await expect(viewer).toContainText('125%')
  await context.close()

  // Operations open the same sheet from the booking's workspace.
  const ops = await browser.newContext({ viewport: { width: 1400, height: 1000 } })
  await signIn(ops, 'admin')
  const opsPage = await ops.newPage()
  await opsPage.goto('/')
  await opsPage.getByRole('row').filter({ hasText: 'TON 1002 57 TW' }).getByRole('button', { name: 'TON 1002 57 TW' }).click()
  await opsPage.getByRole('button', { name: '수배서 · 시트 1002' }).click()
  await expect(opsPage.getByRole('dialog').getByRole('table', { name: '1002' })).toContainText('HOTEL')
  await ops.close()
})

/** A "NEW BOOKING SHEET" order (노랑풍선 KCT layout): REF code, HOTEL RQST lines and TOUR SKD. */
async function bookingSheetWorkbook() {
  const wb = new ExcelJS.Workbook()
  const ws = wb.addWorksheet('수배서')
  const d = (iso: string) => new Date(`${iso}T00:00:00Z`)
  const rows: (string | Date | null)[][] = [
    ['T O. ', 'TON', null, null, null, null, 'DATE : ', d('2026-12-03')],
    ['FROM. ', '담당 드림'],
    ['NEW BOOKING SHEET'],
    ['REF', 'KCT01087325노랑-스포특급1박10일KE(LIS-MAD)'],
    ['1. PAX              ', null, ': 25PAX, 12TWN+1SGL'],
    ['2. SEL DEP DATE ', null, d('2027-01-08')],
    ['3. CNDN.         ', null, ": DELUXE & FIRST CLASS WZ AM B'FAST"],
    ['6. REMARK'],
    ['1> 일정URL: http://ybt.gl/vru04a8l'],
    ['2> 전 일정 1급(4성)+특급호텔(5성급) 1박 포함입니다.'],
    ['7. HOTEL RQST : 03NTS. 12TWN+1SGL'],
    ['08/09', 'JAN(1NT)', 'FAT'],
    ['09/11', 'JAN(2NT)', 'MAD'],
    ['8. ROOMING LIST : 25PAX'],
    ['9. TOUR SKD (03NTS)'],
    [d('2027-01-08'), 'Fri', 'ICN/LIS-FAT', null, null, null, 'KE921(ARR.1945)'],
    [d('2027-01-09'), 'Sat', 'FAT-MAD', null, null, null, null, null, '[L:L/D:L]'],
    [d('2027-01-11'), 'Mon', 'MAD/ICN', null, null, null, 'KE914(ARR.2125)'],
  ]
  rows.forEach((row, i) => (ws.getRow(i + 1).values = row as ExcelJS.CellValue[]))
  return Buffer.from(await wb.xlsx.writeBuffer())
}

test('a NEW BOOKING SHEET order is read too, and finds the group placed earlier without undoing its split nights', async ({ browser }) => {
  // The group as placed earlier: Madrid split night by night, a hotel on the first night.
  await mock('/__edit', {
    id: 'E2E-3',
    patch: {
      groupName: 'KCT 0108 LM',
      status: 'pending',
      checkIn: '2027-01-08',
      checkOut: '2027-01-11',
      city: 'Fatima',
      productUrl: 'http://ybt.gl/vru04a8l',
      stays: [
        { id: 'E2E-3-s1', city: 'Fatima', checkIn: '2027-01-08', checkOut: '2027-01-09', stars: 4, requestTags: [] },
        { id: 'E2E-3-s2', city: 'Madrid', checkIn: '2027-01-09', checkOut: '2027-01-10', stars: 4, hotelId: 'h-e2e', requestTags: [] },
        { id: 'E2E-3-s3', city: 'Madrid', checkIn: '2027-01-10', checkOut: '2027-01-11', stars: 4, requestTags: [] },
      ],
    },
  })
  const context = await browser.newContext({ viewport: { width: 1400, height: 1000 } })
  await signIn(context, 'agency')
  const page = await context.newPage()
  await page.goto('/')
  await page.getByRole('button', { name: /엑셀로 접수/ }).first().click()
  const dialog = page.getByRole('dialog')
  await dialog
    .locator('input[type=file]')
    .setInputFiles({ name: 'KCT0108.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: await bookingSheetWorkbook() })

  const item = dialog.getByRole('listitem').filter({ hasText: '시트 수배서' })
  await expect(item).toContainText('업데이트')
  await expect(item).toContainText('KCT 0108 LM')
  await expect(item).not.toContainText('숙박 삭제')
  await expect(item).not.toContainText('숙박 추가')
  await dialog.getByRole('button', { name: '주문 확인 (1건)' }).click()
  await dialog.getByRole('button', { name: '주문 넣기 (1건)' }).click()
  await expect(dialog).toContainText('업데이트됨 · E2E-3')

  await expect.poll(async () => (await mock('/__state')).reservations.find((r: { id: string }) => r.id === 'E2E-3').data.orderSheet).toBe('수배서')
  const updated = (await mock('/__state')).reservations.find((r: { id: string }) => r.id === 'E2E-3').data
  expect(updated.groupName).toBe('KCT 0108 LM')
  expect(updated.stays.map((s: { id: string; hotelId?: string }) => [s.id, s.hotelId ?? null])).toEqual([
    ['E2E-3-s1', null],
    ['E2E-3-s2', 'h-e2e'],
    ['E2E-3-s3', null],
  ])
  expect(updated.flights.map((f: { route: string; flight: string }) => `${f.route} ${f.flight}`)).toEqual(['ICN / LIS KE921', 'MAD / ICN KE914'])
  expect(updated.schedule).toHaveLength(3)
  expect(updated.specialConditions.map((c: { kind: string; nights: number }) => [c.kind, c.nights])).toEqual([['fiveStar', 1]])
  // Only the one group: no copy.
  expect((await mock('/__state')).reservations.filter((r: { data: { groupName: string } }) => /^KCT/.test(r.data.groupName))).toHaveLength(1)
  await context.close()
})
