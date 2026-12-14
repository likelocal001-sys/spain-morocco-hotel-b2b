import { expect, test } from '@playwright/test'
import { ADMIN_ID, mock, signIn } from './helpers'

// Nothing may be cut off or need sideways scrolling on a laptop screen, in either language.
const me = { id: ADMIN_ID, name: 'Ops Uno' }
const other = { id: '33333333-3333-4333-8333-333333333333', name: 'Yasmine Benyahya' }
const LONG = 'CITY HOTEL / EUROSTARS CRISTAL PALACE or EUROSTARS LAIETANA or ABBA BALMORAL or BALMES or HCC REGENTE'

async function seed() {
  const cities = ['Barcelona', 'Valencia', 'Granada', 'Sevilla', 'Fatima', 'Madrid', 'Barcelona']
  await mock('/__edit', {
    id: 'E2E-1',
    patch: {
      status: 'pending',
      assignee: { id: other.id, name: 'bouguidou said' },
      requests: `Barcelona: ${LONG}`,
      stays: cities.map((city, i) => ({
        id: `E2E-1-s${i}`,
        city,
        checkIn: `2027-01-${String(13 + i).padStart(2, '0')}`,
        checkOut: `2027-01-${String(14 + i).padStart(2, '0')}`,
        stars: 4,
        owner: i % 2 ? me : other,
        requestNote: i === 6 ? LONG : undefined,
      })),
    },
  })
}

/** Elements that cut their content or stick out of the window. */
const cutOff = () => {
  const out: string[] = []
  const vw = document.documentElement.clientWidth
  if (document.documentElement.scrollWidth > vw + 1) out.push(`page ${document.documentElement.scrollWidth} > ${vw}`)
  for (const el of Array.from(document.querySelectorAll<HTMLElement>('body *'))) {
    const cs = getComputedStyle(el)
    if (cs.display === 'none' || cs.visibility === 'hidden' || el.tagName === 'INPUT' || el.closest('.sr-only')) continue
    const clips = ['auto', 'scroll', 'hidden', 'clip'].includes(cs.overflowX)
    if (clips && el.clientWidth > 0 && el.scrollWidth > el.clientWidth + 2 && cs.textOverflow !== 'ellipsis') {
      out.push(`${el.tagName} cuts ${el.scrollWidth - el.clientWidth}px: ${(el.innerText || '').slice(0, 40).replace(/\s+/g, ' ')}`)
    }
  }
  return out
}

for (const lang of ['ko', 'es']) {
  test(`operations screens fit a 1280px window (${lang})`, async ({ page, context }) => {
    await seed()
    await context.addInitScript((l) => localStorage.setItem('lang', l), lang)
    await signIn(context, 'admin')
    await page.setViewportSize({ width: 1280, height: 900 })
    await page.goto('/')
    const tabs = page.getByRole('tab')
    await expect(tabs.first()).toBeVisible()
    for (let i = 0; i < (await tabs.count()); i++) {
      await tabs.nth(i).click()
      await page.waitForTimeout(500)
      expect(await page.evaluate(cutOff), await tabs.nth(i).innerText()).toEqual([])
    }
  })

  test(`agency screen fits a 1280px window (${lang})`, async ({ page, context }) => {
    await seed()
    await context.addInitScript((l) => localStorage.setItem('lang', l), lang)
    await signIn(context, 'agency')
    await page.setViewportSize({ width: 1280, height: 900 })
    await page.goto('/')
    await expect(page.getByText('Proof Group').first()).toBeVisible()
    expect(await page.evaluate(cutOff)).toEqual([])
  })
}
