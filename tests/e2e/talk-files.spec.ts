import { expect, test } from '@playwright/test'
import { MOCK, mock, resetMock, signIn } from './helpers'
import { USERS, tokenFor } from './fixtures.mjs'

test.beforeEach(async () => {
  await resetMock()
})

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64')

test('the agency sends a picture and a PDF in the hotel chat; operations see and open them', async ({ browser }) => {
  const context = await browser.newContext({ deviceScaleFactor: 1 })
  await signIn(context, 'agency')
  const page = await context.newPage()
  await page.goto('/')
  await page.getByRole('row').filter({ hasText: 'Claim Group' }).getByRole('button', { name: /^대화/ }).click()
  const chat = page.getByRole('dialog', { name: '호텔 대화' })
  const input = chat.getByTestId('talk-file-input')

  // A kind of file that cannot be sent is refused at once.
  await input.setInputFiles({ name: 'setup.exe', mimeType: 'application/octet-stream', buffer: Buffer.from('MZ') })
  await expect(page.getByText('setup.exe: 보낼 수 없는 파일 형식입니다', { exact: false })).toBeVisible()

  await input.setInputFiles([
    { name: 'rooming.png', mimeType: 'image/png', buffer: PNG },
    { name: '호텔 계약서.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4') },
  ])
  const attached = chat.getByRole('list', { name: '사진 · 파일 첨부' })
  await expect(attached.getByRole('listitem')).toHaveCount(2)
  await attached.getByRole('button', { name: 'rooming.png 빼기' }).click()
  await expect(attached.getByRole('listitem')).toHaveCount(1)
  await input.setInputFiles({ name: 'rooming.png', mimeType: 'image/png', buffer: PNG })
  // Files alone can be sent, without a message.
  await chat.getByRole('button', { name: '전송' }).click()
  const log = chat.getByRole('log')
  await expect(log.getByRole('img', { name: 'rooming.png' })).toBeVisible()
  await expect(log.getByRole('button', { name: /호텔 계약서\.pdf/ })).toBeVisible()
  // Every message says who wrote it, ours too (a colleague may have written it).
  await expect(log.getByTestId('talk-author').last()).toHaveText('Agency Kim (나) · 고객사')
  await expect(attached).toHaveCount(0)

  const saved = (await mock('/__state')).reservations.find((r: { id: string }) => r.id === 'E2E-2').data.hotelTalk.at(-1)
  expect(saved.text).toBeUndefined()
  expect(saved.files.map((f: { name: string; path: string }) => [f.name, /^talk\//.test(f.path)])).toEqual([
    ['호텔 계약서.pdf', true],
    ['rooming.png', true],
  ])
  // A path not uploaded by the sender is refused by the server.
  const post = (path: string) =>
    fetch(`${MOCK}/rest/v1/rpc/post_hotel_talk`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokenFor(USERS.agency)}` },
      body: JSON.stringify({ p_reservation: 'E2E-2', p_stay: null, p_text: '', p_files: [{ name: 'x.pdf', size: 1, path }] }),
    })
  const refused = await post('order/abc.xlsx')
  expect(refused.status).toBe(400)
  expect((await refused.json()).message).toBe('talk_files_invalid')
  // The same call with a file really uploaded goes through.
  expect((await post(saved.files[0].path)).status).toBe(200)
  await context.close()

  // Operations: the same picture and file, and the PDF opens.
  const ops = await browser.newContext({ deviceScaleFactor: 1 })
  await signIn(ops, 'admin')
  const opsPage = await ops.newPage()
  await opsPage.goto('/')
  await opsPage.getByRole('row').filter({ hasText: 'Claim Group' }).getByRole('button', { name: /^대화/ }).click()
  const opsLog = opsPage.getByRole('dialog', { name: '호텔 대화' }).getByRole('log')
  await expect(opsLog.getByRole('img', { name: 'rooming.png' })).toBeVisible()
  await expect(opsLog.getByTestId('talk-author').last()).toHaveText('Agency Kim · 고객사 테스트여행사')
  const popup = opsPage.waitForEvent('popup')
  await opsLog.getByRole('button', { name: /호텔 계약서\.pdf/ }).click()
  await (await popup).close()
  await ops.close()
})
