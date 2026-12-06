import { CITIES, CITY_INFO } from './i18n'
import type { City } from './types'

/** Case, accents, punctuation and extra spaces ignored: "  Séville " and "seville" compare equal. */
export function foldCity(raw: string) {
  return raw
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[.'’\-_/]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

const PARTICLES = new Set(['de', 'del', 'la', 'las', 'los', 'el', 'y', 'do', 'da', 'dos', 'das', 'e', 'le', 'les', 'sur', 'en', 'et'])

/** Tidy spelling for a new city: spaces collapsed, words capitalised (Spanish/French particles kept small). */
export function tidyCity(raw: string) {
  const text = raw.replace(/\s+/g, ' ').trim()
  if (!text || /[가-힣]/.test(text)) return text
  return text
    .split(' ')
    .map((w, i) =>
      i > 0 && PARTICLES.has(w.toLowerCase()) ? w.toLowerCase() : w.charAt(0).toLocaleUpperCase() + w.slice(1),
    )
    .join(' ')
}

/** Every spelling we know → the city it stands for (known cities by all their names, plus cities already in use). */
function nameIndex(extras: readonly string[]) {
  const index = new Map<string, City>()
  for (const city of CITIES) {
    const c = CITY_INFO[city]
    for (const n of [city, c.ko, c.local, c.en]) index.set(foldCity(n), city)
  }
  for (const city of extras) {
    const key = foldCity(city)
    if (key && !index.has(key)) index.set(key, city)
  }
  return index
}

/** The existing city this text means (any spelling), or undefined when it is a new city. */
export function resolveCity(raw: string, extras: readonly string[] = []): City | undefined {
  const key = foldCity(raw)
  return key ? nameIndex(extras).get(key) : undefined
}

/** The city to store: the existing one when it matches, otherwise the text tidied. */
export function canonicalCity(raw: string, extras: readonly string[] = []): City {
  return resolveCity(raw, extras) ?? tidyCity(raw)
}

function distance(a: string, b: string) {
  if (Math.abs(a.length - b.length) > 2) return 3
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i)
  for (let i = 1; i <= a.length; i++) {
    const cur = [i]
    for (let j = 1; j <= b.length; j++)
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1))
    prev = cur
  }
  return prev[b.length]
}

/** Existing cities with a similar name (typo or start of the name), for a text that matches none exactly. */
export function suggestCities(raw: string, extras: readonly string[] = [], limit = 3): City[] {
  const key = foldCity(raw)
  if (key.length < 3) return []
  const index = nameIndex(extras)
  if (index.has(key)) return []
  const allowed = key.length <= 5 ? 1 : 2
  const scored = new Map<City, number>()
  for (const [name, city] of index) {
    const d = name.startsWith(key) || (name.length >= 3 && key.startsWith(name)) ? 0.5 : distance(key, name)
    if (d <= allowed && d < (scored.get(city) ?? Infinity)) scored.set(city, d)
  }
  return [...scored.entries()]
    .sort((a, b) => a[1] - b[1])
    .slice(0, limit)
    .map(([city]) => city)
}

/** A new city that looks like an existing one: the user has to pick the suggestion or confirm it is new. */
export function cityNeedsReview(raw: string, extras: readonly string[] = []) {
  return !resolveCity(raw, extras) && suggestCities(raw, extras).length > 0
}
