import { FALLBACK_FX, readFxAnswer, type FxRate } from './currency'

/** Public daily rates, tried in order. Only the currency pair is asked for. */
const SOURCES = [
  'https://open.er-api.com/v6/latest/EUR',
  'https://cdn.jsdelivr.net/npm/@fawazahmed0/currency-api@latest/v1/currencies/eur.json',
]

let last: FxRate | undefined

/**
 * Today's EUR→MAD rate (server only). `FX_MAD_PER_EUR` fixes it (tests); otherwise the first source that
 * answers, else the last rate read, else the built-in one (`fallback`).
 */
export async function fetchFx(): Promise<FxRate & { fallback?: boolean }> {
  const fixed = Number(process.env.FX_MAD_PER_EUR)
  if (Number.isFinite(fixed) && fixed > 0) return { madPerEur: fixed }
  for (const url of SOURCES) {
    try {
      const res = await fetch(url, { next: { revalidate: 21600 }, signal: AbortSignal.timeout(5000) })
      if (!res.ok) continue
      const rate = readFxAnswer(await res.json())
      if (rate) return (last = rate)
    } catch {
      // next source
    }
  }
  return last ?? { ...FALLBACK_FX, fallback: true }
}
