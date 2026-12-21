import type { SupabaseClient } from '@supabase/supabase-js'
import { serviceClient } from './backup'
import { FALLBACK_FX, readFxAnswer, type FxRate } from './currency'

/** Public daily rates, tried in order. Only the currency pair is asked for. */
const SOURCES = [
  'https://open.er-api.com/v6/latest/EUR',
  'https://cdn.jsdelivr.net/npm/@fawazahmed0/currency-api@latest/v1/currencies/eur.json',
]

/** Today in Morocco, where the rate is taken at 11:00. */
export const fxToday = (now = new Date()) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Casablanca' }).format(now)

/** The rate right now from the first source that answers. */
export async function fetchLiveFx(): Promise<(FxRate & { source: string }) | undefined> {
  for (const url of SOURCES) {
    try {
      const res = await fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(5000) })
      if (!res.ok) continue
      const rate = readFxAnswer(await res.json())
      if (rate) return { ...rate, source: new URL(url).host }
    } catch {
      // next source
    }
  }
  return undefined
}

/** The day's rate, kept in public.fx_rates; a day already taken is never changed. */
export async function takeDailyFx(admin: SupabaseClient, day = fxToday()) {
  const live = await fetchLiveFx()
  if (!live) return { day, saved: false as const, reason: 'no_source' }
  const { error } = await admin
    .from('fx_rates')
    .upsert({ day, mad_per_eur: live.madPerEur, source: live.source }, { onConflict: 'day', ignoreDuplicates: true })
  if (error) throw error
  return { day, saved: true as const, madPerEur: live.madPerEur }
}

async function latestStored(admin: SupabaseClient): Promise<FxRate | undefined> {
  const { data } = await admin.from('fx_rates').select('day, mad_per_eur').order('day', { ascending: false }).limit(1).maybeSingle()
  return data ? { madPerEur: Number(data.mad_per_eur), date: data.day } : undefined
}

/**
 * The rate in force: the last one taken at 11:00 (it holds until the next day's). With none stored yet, the
 * rate right now is taken as today's. `FX_MAD_PER_EUR` fixes it (tests); the built-in one is the last resort.
 */
export async function dailyFx(): Promise<FxRate & { fallback?: boolean }> {
  const fixed = Number(process.env.FX_MAD_PER_EUR)
  if (Number.isFinite(fixed) && fixed > 0) return { madPerEur: fixed }
  const admin = serviceClient()
  if (admin) {
    try {
      const stored = await latestStored(admin)
      if (stored) return stored
      const taken = await takeDailyFx(admin)
      if (taken.saved) return (await latestStored(admin)) ?? { madPerEur: taken.madPerEur, date: taken.day }
    } catch (error) {
      console.error('[fx] stored rate unavailable', error)
    }
  }
  const live = await fetchLiveFx()
  return live ? { madPerEur: live.madPerEur, date: fxToday() } : { ...FALLBACK_FX, fallback: true }
}
