import { defineConfig, devices } from '@playwright/test'

// Browser tests against a stand-in Supabase (tests/e2e/mock-supabase.mjs): no real data is touched.
const MOCK_PORT = 54329
const APP_PORT = 3123

export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 60_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: `http://localhost:${APP_PORT}`,
    locale: 'ko-KR',
    timezoneId: 'Europe/Madrid',
    trace: 'off',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: [
    {
      command: 'node tests/e2e/mock-supabase.mjs',
      url: `http://localhost:${MOCK_PORT}/__state`,
      env: { MOCK_SUPABASE_PORT: String(MOCK_PORT) },
      reuseExistingServer: !process.env.CI,
    },
    {
      // A production build in CI (closest to the real site); the dev server locally (faster to start).
      command: process.env.CI ? `pnpm next build && pnpm next start -p ${APP_PORT}` : `pnpm next dev -p ${APP_PORT}`,
      url: `http://localhost:${APP_PORT}/auth/login`,
      timeout: 300_000,
      env: {
        NEXT_PUBLIC_SUPABASE_URL: `http://localhost:${MOCK_PORT}`,
        NEXT_PUBLIC_SUPABASE_ANON_KEY: 'e2e-anon-key',
        // A fixed EUR→MAD rate: no exchange-rate site is called in tests.
        FX_MAD_PER_EUR: '10',
      },
      reuseExistingServer: !process.env.CI,
    },
  ],
})
