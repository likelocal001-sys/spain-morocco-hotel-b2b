import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import {
  CITY_PLACE,
  EVENT_CITY_GROUPS,
  holidayRows,
  parseEventCandidates,
  recurringDates,
  toRow,
  type NagerHoliday,
  type NewSpecialDate,
} from '@/lib/special-dates'

/**
 * Fills `special_dates`: public holidays (date.nager.at) and fixed festivals as approved, and big events
 * found with Gemini + Google Search as candidates for a manager to review. Any operations user may run
 * it (the app does so once a month); it writes with that user's rights.
 *
 * Needs GEMINI_API_KEY in the server environment for the event search; without it only holidays are added.
 * Only city names and dates are sent to Gemini, never booking or customer data.
 */
export const maxDuration = 60

const GEMINI = 'https://generativelanguage.googleapis.com/v1beta'

/** The newest general "flash" model this key can use, so a retired model name never breaks the search. */
async function pickModel(key: string) {
  const preferred = process.env.GEMINI_MODEL
  if (preferred) return preferred
  const res = await fetch(`${GEMINI}/models?pageSize=200`, { headers: { 'x-goog-api-key': key } })
  if (!res.ok) throw new Error(`models ${res.status}`)
  const { models = [] } = (await res.json()) as {
    models?: { name: string; supportedGenerationMethods?: string[] }[]
  }
  const names = models
    .filter((m) => m.supportedGenerationMethods?.includes('generateContent'))
    .map((m) => m.name.replace(/^models\//, ''))
    .filter((n) => /^gemini-[\d.]+-flash(-latest)?$/.test(n))
  const version = (n: string) => Number(n.match(/^gemini-([\d.]+)/)?.[1] ?? 0)
  names.sort((a, b) => version(b) - version(a) || a.length - b.length)
  if (!names[0]) throw new Error('no flash model')
  return names[0]
}

function prompt(cities: string[], from: string, to: string) {
  return [
    `List the events between ${from} and ${to} in these cities that make hotels hard to book or much more expensive: ${cities.join(', ')}.`,
    'Include: major football matches and finals (Copa del Rey, Champions League, Europa League, national team), Formula 1 and other big sports events,',
    'large concerts and music festivals, major trade fairs and congresses, city festivities and big religious events.',
    'Leave out ordinary public holidays and Semana Santa. Only events whose dates are confirmed by an official or reliable source.',
    'Answer with a JSON array only, no other text:',
    '[{"city": "<one of the cities above, spelled exactly as given>", "title_es": "<name in Spanish>", "title_ko": "<name in Korean>",',
    '"start": "YYYY-MM-DD", "end": "YYYY-MM-DD", "kind": "sport|fair|festival|concert|other", "impact": "high|medium", "url": "<source page>"}]',
    'Use "high" only when hotels in the whole city fill up. If there is nothing reliable, answer [].',
  ].join('\n')
}

async function findEvents(key: string, model: string, cities: string[], from: string, to: string) {
  const res = await fetch(`${GEMINI}/models/${model}:generateContent`, {
    method: 'POST',
    headers: { 'x-goog-api-key': key, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [{ role: 'user', parts: [{ text: prompt(cities, from, to) }] }],
      tools: [{ google_search: {} }],
      generationConfig: { temperature: 0.1 },
    }),
  })
  if (!res.ok) throw new Error(`generate ${res.status}`)
  const body = (await res.json()) as { candidates?: { content?: { parts?: { text?: string }[] } }[] }
  const text = body.candidates?.[0]?.content?.parts?.map((p) => p.text ?? '').join('') ?? ''
  return parseEventCandidates(text, cities, from, to)
}

async function holidays(years: number[]) {
  const countries = [...new Set(Object.values(CITY_PLACE).map((p) => p.country))]
  const out: NewSpecialDate[] = []
  await Promise.all(
    years.flatMap((y) =>
      countries.map(async (c) => {
        try {
          const res = await fetch(`https://date.nager.at/api/v3/PublicHolidays/${y}/${c}`)
          if (res.ok) out.push(...holidayRows((await res.json()) as NagerHoliday[]))
        } catch {
          // One country failing must not stop the rest.
        }
      }),
    ),
  )
  return out
}

export async function POST() {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'unauthorized' }, { status: 401 })
  const { data: isOps } = await supabase.rpc('is_admin')
  if (!isOps) return NextResponse.json({ error: 'forbidden' }, { status: 403 })

  const today = new Date()
  const from = today.toISOString().slice(0, 10)
  const until = new Date(today)
  until.setUTCMonth(until.getUTCMonth() + 12)
  const to = until.toISOString().slice(0, 10)
  const years = [today.getUTCFullYear(), today.getUTCFullYear() + 1]

  const fixed = [...(await holidays(years)), ...years.flatMap(recurringDates)].filter((d) => d.endDate >= from)

  let events: NewSpecialDate[] = []
  const notes: string[] = []
  const key = process.env.GEMINI_API_KEY
  if (key) {
    try {
      const model = await pickModel(key)
      notes.push(model)
      const results = await Promise.allSettled(EVENT_CITY_GROUPS.map((cities) => findEvents(key, model, cities, from, to)))
      for (const r of results) {
        if (r.status === 'fulfilled') events.push(...r.value)
        else notes.push(String(r.reason?.message ?? r.reason))
      }
    } catch (e) {
      notes.push(String((e as Error).message))
    }
  } else {
    notes.push('no GEMINI_API_KEY')
  }

  // An event already on file for the same city and days (approved, rejected or waiting) is not offered again.
  if (events.length) {
    const { data: existing } = await supabase.from('special_dates').select('city, start_date, end_date').gte('end_date', from)
    const seen = new Set((existing ?? []).map((e) => `${e.city}|${e.start_date}|${e.end_date}`))
    events = events.filter((e) => {
      const k = `${e.city}|${e.startDate}|${e.endDate}`
      if (seen.has(k)) return false
      seen.add(k)
      return true
    })
  }

  const rows = [...fixed, ...events].map(toRow)
  let added = { holidays: 0, candidates: 0 }
  if (rows.length) {
    const { data, error } = await supabase
      .from('special_dates')
      .upsert(rows, { onConflict: 'source_key', ignoreDuplicates: true })
      .select('source')
    if (error) return NextResponse.json({ error: 'save_failed' }, { status: 500 })
    added = {
      holidays: (data ?? []).filter((d) => d.source !== 'ai').length,
      candidates: (data ?? []).filter((d) => d.source === 'ai').length,
    }
  }
  await supabase.from('special_date_runs').insert({ ...added, note: notes.join(' · ').slice(0, 500) || null })
  return NextResponse.json({ ...added, events: key ? 'on' : 'off' })
}
