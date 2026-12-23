import type { BrowserContext } from '@playwright/test'
import { USERS, tokenFor } from './fixtures.mjs'

export const MOCK = 'http://localhost:54329'
type Who = keyof typeof USERS

/**
 * Signs the browser in as a test user (the Supabase session cookie the app reads).
 * The screen starts in Korean (the tests read Korean labels) unless the page picks another language.
 */
export async function signIn(context: BrowserContext, who: Who) {
  await context.addInitScript(() => {
    if (!localStorage.getItem('lang')) localStorage.setItem('lang', 'ko')
    // Operations start on their task list; most tests work in the booking pipeline.
    if (!sessionStorage.getItem('ops-tab')) sessionStorage.setItem('ops-tab', 'pipeline')
  })
  const user = USERS[who]
  const session = {
    access_token: tokenFor(user),
    token_type: 'bearer',
    expires_in: 3600,
    expires_at: 4102444800,
    refresh_token: 'e2e-refresh',
    user: { id: user.id, email: user.email, aud: 'authenticated', role: 'authenticated', app_metadata: {}, user_metadata: {} },
  }
  await context.addCookies([
    {
      name: 'sb-localhost-auth-token',
      value: `base64-${Buffer.from(JSON.stringify(session)).toString('base64url')}`,
      domain: 'localhost',
      path: '/',
    },
  ])
}

export async function mock(path: string, body?: unknown) {
  const res = await fetch(`${MOCK}${path}`, body === undefined ? {} : { method: 'POST', body: JSON.stringify(body) })
  return res.json()
}

export const resetMock = () => mock('/__reset', {})
export const ADMIN_ID: string = USERS.admin.id
