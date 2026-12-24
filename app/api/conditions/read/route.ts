import { NextResponse } from 'next/server'
import { CONDITIONS_PROMPT, CONDITIONS_SCHEMA, parseConditions, redactConditionsText, unreadFigures } from '@/lib/conditions-reading'
import { deadline, GEMINI, geminiError, modelsToTry } from '@/lib/gemini'
import { createClient } from '@/lib/supabase/server'

/**
 * Reads a hotel's conditions email (pasted as text) into the step 4 fields. The text is cut down here first
 * (lib/conditions-reading.ts: no contacts, accounts, names or commission); only those lines go to Gemini.
 * Operations users only.
 */
export const maxDuration = 60

export async function POST(req: Request) {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'unauthorized' }, { status: 401 })
  const { data: isOps } = await supabase.rpc('is_admin')
  if (!isOps) return NextResponse.json({ error: 'forbidden' }, { status: 403 })

  let body: { text?: unknown; strip?: unknown }
  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ error: 'bad_request' }, { status: 400 })
  }
  const text = typeof body.text === 'string' ? body.text.slice(0, 20000) : ''
  const strip = (Array.isArray(body.strip) ? body.strip : []).filter((s): s is string => typeof s === 'string').slice(0, 10)
  const lines = redactConditionsText(text, strip)
  if (lines.length < 2) return NextResponse.json({ error: 'no_text' }, { status: 422 })
  const sent = lines.join('\n')

  const key = process.env.GEMINI_API_KEY
  if (!key) return NextResponse.json({ error: 'no_key' }, { status: 503 })
  const budget = deadline(52_000)
  try {
    for (const model of await modelsToTry(key)) {
      const signal = budget.signal()
      if (!signal) break
      let res: Response
      try {
        res = await fetch(`${GEMINI}/models/${model}:generateContent`, {
        signal,
        method: 'POST',
        headers: { 'x-goog-api-key': key, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ role: 'user', parts: [{ text: `${CONDITIONS_PROMPT}\n\n---\n${sent}` }] }],
          generationConfig: { temperature: 0, responseMimeType: 'application/json', responseSchema: CONDITIONS_SCHEMA },
        }),
        })
      } catch {
        // Too slow or the connection dropped: the next model.
        continue
      }
      if (!res.ok) {
        const err = await geminiError(res, model)
        if ([400, 403, 404, 429].includes(err.status)) continue
        throw err
      }
      // The answer itself can be cut off by the time limit: then the next model.
      const out = (await res.json().catch(() => null)) as { candidates?: { content?: { parts?: { text?: string }[] } }[] } | null
      if (!out) continue
      const json = out.candidates?.[0]?.content?.parts?.map((p) => p.text ?? '').join('') ?? ''
      let parsed: unknown
      try {
        parsed = JSON.parse(json)
      } catch {
        continue
      }
      const reading = parseConditions(parsed)
      if (!reading) continue
      return NextResponse.json({ reading, unverified: unreadFigures(reading, sent), sentLines: lines.length })
    }
    return NextResponse.json({ error: 'no_reading' }, { status: 502 })
  } catch {
    return NextResponse.json({ error: 'ai_failed' }, { status: 502 })
  }
}
