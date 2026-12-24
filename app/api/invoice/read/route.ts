import { NextResponse } from 'next/server'
import { deadline, GEMINI, geminiError, modelsToTry } from '@/lib/gemini'
import { parseReading, redactInvoiceText, unverifiedAmounts } from '@/lib/invoice-reading'
import { INVOICE_EXT, InvoiceTextError, invoiceText } from '@/lib/invoice-text'
import { createClient } from '@/lib/supabase/server'

/**
 * Reads a hotel's proforma invoice (a PDF, scan, screenshot, Word or Excel file attached to the stay) into a table
 * of lines for the invoice check.
 *
 * The text is taken out here (scans and pictures by OCR on this server: lib/invoice-text.ts) and cut down to the
 * lines with prices, quantities, dates and percents; bank details, tax and company numbers, addresses, contacts
 * and this booking's names are removed. Only those lines go to Gemini, which turns them into JSON; never the file.
 * Operations users only; the file is read with the user's own rights.
 */
export const maxDuration = 60

// The private attachments bucket (lib/attachments.ts).
const ATTACHMENT_BUCKET = 'attachments'

const SCHEMA = {
  type: 'OBJECT',
  properties: {
    lines: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          kind: { type: 'STRING', enum: ['room', 'cityTax', 'breakfast', 'meal', 'discount', 'other'] },
          roomType: { type: 'STRING', enum: ['single', 'twin', 'triple', 'unknown'] },
          label: { type: 'STRING' },
          quantity: { type: 'NUMBER' },
          nights: { type: 'NUMBER' },
          unitPrice: { type: 'NUMBER' },
          unitPriceNet: { type: 'NUMBER' },
          vatRate: { type: 'NUMBER' },
          amount: { type: 'NUMBER' },
        },
        required: ['kind', 'label', 'amount'],
      },
    },
    total: { type: 'NUMBER' },
    vatAmount: { type: 'NUMBER' },
    payments: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: { due: { type: 'STRING' }, percent: { type: 'NUMBER' }, amount: { type: 'NUMBER' } },
      },
    },
  },
  required: ['lines', 'total', 'payments'],
}

const PROMPT = [
  'These are the lines of a hotel proforma invoice for a group (French, Spanish, Portuguese or English).',
  'Turn them into JSON. Copy the numbers exactly as written (decimal comma means decimal point); never compute or round.',
  'One entry per billed line, in order, without the subtotal/VAT summary lines:',
  'The text may come from OCR: ignore stray characters such as | [ ] around values.',
  '- kind "room" for rooms. roomType: "single" (single, individual, "double usage individuel", "doble uso individual"),',
  '  "twin" (twin, double, doble, "deux lits", "lits jumeaux", matrimonial), "triple"; otherwise "unknown".',
  '  An occupancy column like 1/0/0, 2/0/0, 3/0/0 (adults/children/babies) means single, twin, triple.',
  '  quantity = rooms on the line, nights = nights the line covers (1 when the line is one date), unitPrice = price of',
  '  one room per night as printed with VAT (TTC), unitPriceNet = without VAT (HT) if printed, amount = line total with VAT.',
  '  A free room (gratuité, gratuidad, FOC, price 0) is a room line with unitPrice 0.',
  '- kind "cityTax" for taxe de séjour / tasa turística / city tax: quantity = persons or nights charged if written.',
  '- "breakfast", "meal" (dinner, lunch, demi-pension), "discount" (a reduction, amount positive), "other" for anything else.',
  'total = the invoice total to pay with VAT. vatAmount = the VAT total if written.',
  'payments = the payment schedule (échéancier, plan de pagos, deposit) in order: due as YYYY-MM-DD, percent, amount.',
  'If a field is not written, leave it out.',
].join('\n')

export async function POST(req: Request) {
  const started = Date.now()
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'unauthorized' }, { status: 401 })
  const { data: isOps } = await supabase.rpc('is_admin')
  if (!isOps) return NextResponse.json({ error: 'forbidden' }, { status: 403 })

  let body: { path?: unknown; strip?: unknown }
  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ error: 'bad_request' }, { status: 400 })
  }
  const path = typeof body.path === 'string' ? body.path : ''
  if (!/^evidence\/[\w-]+\.\w+$/.test(path) || !INVOICE_EXT.test(path)) return NextResponse.json({ error: 'unsupported' }, { status: 400 })
  const strip = (Array.isArray(body.strip) ? body.strip : []).filter((s): s is string => typeof s === 'string').slice(0, 10)

  const key = process.env.GEMINI_API_KEY
  if (!key) return NextResponse.json({ error: 'no_key' }, { status: 503 })

  const { data: file, error } = await supabase.storage.from(ATTACHMENT_BUCKET).download(path)
  if (error || !file) return NextResponse.json({ error: 'not_found' }, { status: 404 })

  let text = ''
  let via = 'pdf'
  try {
    ;({ text, via } = await invoiceText(new Uint8Array(await file.arrayBuffer()), path))
  } catch (e) {
    return NextResponse.json({ error: e instanceof InvoiceTextError ? e.code : 'unreadable' }, { status: 422 })
  }
  const lines = redactInvoiceText(text, strip)
  // Nothing legible: nothing is sent.
  if (lines.length < 3) return NextResponse.json({ error: 'no_text' }, { status: 422 })
  const sent = lines.join('\n')

  // The platform stops the route at 60 s: the AI gets what is left after reading the file.
  const budget = deadline(Math.max(5_000, 52_000 - (Date.now() - started)))
  try {
    const models = await modelsToTry(key)
    for (const model of models) {
      const signal = budget.signal()
      if (!signal) break
      let res: Response
      try {
        res = await fetch(`${GEMINI}/models/${model}:generateContent`, {
        signal,
        method: 'POST',
        headers: { 'x-goog-api-key': key, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ role: 'user', parts: [{ text: `${PROMPT}\n\n---\n${sent}` }] }],
          generationConfig: { temperature: 0, responseMimeType: 'application/json', responseSchema: SCHEMA },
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
      const reading = parseReading(parsed)
      if (!reading) continue
      return NextResponse.json({ reading, unverified: unverifiedAmounts(reading, sent), sentLines: lines.length, via })
    }
    return NextResponse.json({ error: 'no_reading' }, { status: 502 })
  } catch {
    return NextResponse.json({ error: 'ai_failed' }, { status: 502 })
  }
}
