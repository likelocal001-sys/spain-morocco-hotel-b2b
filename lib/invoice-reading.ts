// A hotel's proforma invoice read line by line and set against the system's bill.
//
// The PDF's text is cut down on the server to the lines that carry prices, quantities, dates and percents, with bank
// details, tax and company numbers, addresses, e-mails, phones and our names taken out, before anything goes to the
// AI. The AI only reads those lines into a table; every figure it returns is looked up in the text it was given, and
// the comparison with the system is worked here, in whole cents, never by the AI.
import type { StayBill, BillTerms } from './stay-bill'
import type { DepositPart, RoomCounts, RoomType } from './types'

const TYPES: RoomType[] = ['single', 'twin', 'triple']
const cents = (n: number) => Math.round(n * 100)

// ---------------------------------------------------------------------------------------------------------------
// What leaves the server

/** Lines that name the bank, the companies or how to reach them: never sent, whatever else they hold. */
const SECRET_LINE =
  /\b(iban|bic|swift|rib|cuenta|compte|bank|banque|banco|siret|siren|rcs|naf|ape|nif|cif|vat\s*(no|number|id)|tva\s*intra|intra-?communautaire|identification|tax\s*id|tel[eé]?(phone|fono)?|t[eé]l\.?|fax|e-?mail|correo|courriel|www\.|https?:|adresse|address|direcci[oó]n|destinataire|destinatario|emetteur|émetteur|client|cliente|r[eé]f[eé]rence|reference|dossier|booking\s*ref|n[°º]\s*client|page\s*:?\s*\d)/i
/** A price, a percent or a date: the only lines worth reading. */
const MONEY = /\d[\d .,']*[.,]\d{2}(?!\d)|€|\beur\b|\bmad\b|\bdh\b|%|\b\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4}\b/i
/** Column headings, kept so the AI knows which number is which. */
const HEADING = /\b(prix|price|precio|tarif|tarifa|qt[eé]|qty|quantit|cantidad|cant\.|uds|total|importe|montant|amount|nuit|night|noche|d[eé]signation|description|concepto|taux|tax|iva|tva|vat|ht|ttc)\b/i
const MAX_LINES = 150
const MAX_LINE = 220

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/**
 * The invoice text cut down to what may be sent to the AI: lines with prices, percents, dates or column headings,
 * minus anything that names a bank account, a company or tax number, an address, a person or way of contact.
 * `strip` holds this booking's own names (group code, agency): they are blanked wherever they appear.
 */
export function redactInvoiceText(text: string, strip: string[] = []): string[] {
  const names = [...strip, 'TON EURASIA', 'TON TOUR', 'Like Local', 'LIKELOCAL']
    .map((s) => s.trim())
    .filter((s) => s.length >= 3)
    .map((s) => new RegExp(escapeRe(s).replace(/\s+/g, '\\s*'), 'gi'))
  const out: string[] = []
  for (const raw of text.split(/\r?\n/)) {
    let line = raw.replace(/\s+/g, ' ').trim()
    if (!line) continue
    if (SECRET_LINE.test(line)) continue
    // Account and registration numbers: a long run of digits, even when printed in groups (FR76 1131 5000 …).
    // Dates (22-01-2027) and occupancies (2/0/0) side by side are not one.
    const digits = line.replace(/\b(?:\d{1,2}([/.-])\d{1,2}\1(?:\d{4}|\d{2})|\d{4}-\d{2}-\d{2}|\d\/\d\/\d)\b/g, ' ')
    if (/\d{9,}/.test(digits.replace(/[\s.-]/g, '').replace(/[.,]\d{2}(?!\d)/g, ''))) {
      // Only refuse it when the long run is not just amounts side by side.
      // An amount's thousands come in threes (1 315,00 · 12.480,50): four-digit groups are an account's.
      const spaced = digits.replace(/(?<![\d .])(?:\d{1,3}(?:[ .']\d{3})+|\d+)[.,]\d{2}(?!\d)/g, ' ')
      if (/\d{9,}/.test(spaced.replace(/[\s.-]/g, ''))) continue
    }
    if (/[A-Z]{2}\d{2}(?:\s?[A-Z0-9]{4}){3,}/.test(line)) continue // IBAN anywhere in the line
    if (/@/.test(line)) continue
    if (!MONEY.test(line) && !HEADING.test(line)) continue
    for (const re of names) line = line.replace(re, '[…]')
    out.push(line.slice(0, MAX_LINE))
    if (out.length >= MAX_LINES) break
  }
  return out
}

/** Every amount written in the text, in cents: "1 068,05 €", "1.068,05", "1,068.05", "64,00", "64 €", "2.45". */
export function amountsIn(text: string): Set<number> {
  const found = new Set<number>()
  for (const m of text.matchAll(/\d{1,3}(?:[ .,'\u00a0\u202f]\d{3})*(?:[.,]\d{1,2})?|\d+(?:[.,]\d{1,2})?/g)) {
    const s = m[0]
    const v = parseAmount(s)
    if (v !== undefined) found.add(cents(v))
    // Also each plain number inside it (a quantity next to a price).
    for (const part of s.split(/[ \u00a0\u202f]/)) {
      const p = parseAmount(part)
      if (p !== undefined) found.add(cents(p))
    }
  }
  return found
}

function parseAmount(s: string): number | undefined {
  const t = s.replace(/[\u00a0\u202f' ]/g, '')
  if (!t) return undefined
  const lastSep = Math.max(t.lastIndexOf(','), t.lastIndexOf('.'))
  let n: number
  if (lastSep >= 0 && t.length - lastSep - 1 <= 2) {
    n = Number(t.slice(0, lastSep).replace(/[.,]/g, '') + '.' + t.slice(lastSep + 1))
  } else n = Number(t.replace(/[.,]/g, ''))
  return Number.isFinite(n) ? n : undefined
}

// ---------------------------------------------------------------------------------------------------------------
// What the AI gives back

export type ReadingLineKind = 'room' | 'cityTax' | 'breakfast' | 'meal' | 'discount' | 'other'

export interface ReadingLine {
  kind: ReadingLineKind
  /** For rooms: the type it is billed as ("chambre deux lits" = twin, "double usage individuel" = single). */
  roomType?: RoomType
  label: string
  /** Rooms (or persons, for city tax) on the line. */
  quantity?: number
  /** Nights the line covers (a line per night counts 1). */
  nights?: number
  /** Price of one, as printed with VAT (TTC); and without it (HT) when printed. */
  unitPrice?: number
  unitPriceNet?: number
  vatRate?: number
  /** The line's total, VAT included. */
  amount: number
}

export interface InvoiceReading {
  lines: ReadingLine[]
  total: number
  vatAmount?: number
  payments: { due?: string; percent?: number; amount?: number }[]
}

const KINDS: ReadingLineKind[] = ['room', 'cityTax', 'breakfast', 'meal', 'discount', 'other']
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : undefined)
const isoDate = (v: unknown) => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : undefined)

/** The AI's JSON, checked field by field: anything malformed is dropped, a reading without a total is refused. */
export function parseReading(raw: unknown): InvoiceReading | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const r = raw as Record<string, unknown>
  const total = num(r.total)
  if (total === undefined || total <= 0) return undefined
  const lines: ReadingLine[] = []
  for (const l of Array.isArray(r.lines) ? r.lines : []) {
    if (!l || typeof l !== 'object') continue
    const x = l as Record<string, unknown>
    const amount = num(x.amount)
    const kind = KINDS.includes(x.kind as ReadingLineKind) ? (x.kind as ReadingLineKind) : 'other'
    if (amount === undefined) continue
    lines.push({
      kind,
      ...(kind === 'room' && TYPES.includes(x.roomType as RoomType) ? { roomType: x.roomType as RoomType } : {}),
      label: typeof x.label === 'string' ? x.label.slice(0, 120) : '',
      ...(num(x.quantity) !== undefined ? { quantity: num(x.quantity) } : {}),
      ...(num(x.nights) !== undefined ? { nights: num(x.nights) } : {}),
      ...(num(x.unitPrice) !== undefined ? { unitPrice: num(x.unitPrice) } : {}),
      ...(num(x.unitPriceNet) !== undefined ? { unitPriceNet: num(x.unitPriceNet) } : {}),
      ...(num(x.vatRate) !== undefined ? { vatRate: num(x.vatRate) } : {}),
      amount,
    })
  }
  const payments = (Array.isArray(r.payments) ? r.payments : [])
    .filter((p): p is Record<string, unknown> => Boolean(p) && typeof p === 'object')
    .map((p) => ({
      ...(isoDate(p.due) ? { due: isoDate(p.due) } : {}),
      ...(num(p.percent) !== undefined ? { percent: num(p.percent) } : {}),
      ...(num(p.amount) !== undefined ? { amount: num(p.amount) } : {}),
    }))
    .filter((p) => p.amount !== undefined || p.percent !== undefined)
  return { lines, total, ...(num(r.vatAmount) !== undefined ? { vatAmount: num(r.vatAmount) } : {}), payments }
}

/** Figures the AI returned that are not written in the text it was given (it may have made them up). */
export function unverifiedAmounts(reading: InvoiceReading, sent: string): number[] {
  const seen = amountsIn(sent)
  const figures = [
    reading.total,
    ...reading.lines.flatMap((l) => [l.amount, l.unitPrice, l.unitPriceNet]),
    ...reading.payments.map((p) => p.amount),
  ].filter((v): v is number => v !== undefined && v !== 0)
  return [...new Set(figures.filter((v) => !seen.has(cents(v))))]
}

// ---------------------------------------------------------------------------------------------------------------
// The invoice against the system

export type ReadingCheck =
  | { kind: 'rooms'; type: RoomType; ok: boolean; system: number; invoice: number }
  | { kind: 'rate'; type: RoomType; ok: boolean; system: number; invoice: number[] }
  | { kind: 'foc'; ok: boolean; system: number; invoice: number; type?: RoomType; place?: boolean }
  | { kind: 'cityTax'; ok: false; amount: number; persons?: number; pax: number }
  | { kind: 'extra'; ok: false; label: string; amount: number }
  | { kind: 'payments'; ok: boolean; system: DepositPart[]; invoice: InvoiceReading['payments'] }
  | { kind: 'sum'; ok: false; lines: number; total: number }
  | { kind: 'total'; ok: boolean; system: number; invoice: number; withoutCityTax?: number }

export interface ReadingContext {
  bill: StayBill
  terms: BillTerms
  rooms: RoomCounts
  rates: Partial<Record<RoomType, number>>
  pax: number
  /** The hotel's payment schedule as this booking's quote has it. */
  schedule?: DepositPart[]
}

const priceOk = (printed: number, rate: number, terms: BillTerms) => {
  const c = cents(printed)
  // As quoted, or with the VAT the quote said was not in it, or the net price of a quote with VAT in it.
  return c === cents(rate) || c === Math.round(cents(rate) * (1 + terms.vatPercent / 100))
}

/** Line by line: rooms, rates, free rooms, city tax, extras, payment schedule and total, each with what to fix. */
export function compareReading(reading: InvoiceReading, ctx: ReadingContext): ReadingCheck[] {
  const { bill, terms, rooms, rates } = ctx
  const out: ReadingCheck[] = []
  const nights = bill.nights || 1
  const roomLines = reading.lines.filter((l) => l.kind === 'room')
  const paid = (l: ReadingLine) => cents(l.unitPrice ?? l.amount) > 0 && cents(l.amount) > 0
  // A line per night and one line for the stay both come down to room-nights, divided by the stay's nights.
  const roomNights = (l: ReadingLine) => (l.quantity ?? 1) * (l.nights ?? 1)
  const asRooms = (roomNightCount: number) => Math.round((roomNightCount / nights) * 100) / 100
  // A free bed in a twin (FOC "en DBL"): the twin billed at half its price is that bed. Some hotels print the free
  // person on a line of its own at 0 next to it: that line is not a room. Without a half-price twin, a twin at 0 is two beds.
  const bed = bill.foc?.place && rates.twin !== undefined ? rates.twin : undefined
  const isTwin = (l: ReadingLine) => l.roomType === 'twin'
  const unit = (l: ReadingLine) => cents(l.unitPrice ?? l.amount / Math.max(1, roomNights(l)))
  const halfTwin = (l: ReadingLine) => bed !== undefined && isTwin(l) && paid(l) && Math.abs(unit(l) - Math.round(cents(bed) / 2)) <= 1
  const halves = asRooms(roomLines.filter(halfTwin).reduce((s, l) => s + roomNights(l), 0))
  const zeroTwins = asRooms(roomLines.filter((l) => !paid(l) && isTwin(l)).reduce((s, l) => s + roomNights(l), 0))
  /** Twins at 0 that only name the free person beside a half-price twin. */
  const placeholders = bed !== undefined && halves > 0 ? Math.min(zeroTwins, halves) : 0
  const freeOnInvoice =
    bed !== undefined
      ? halves > 0
        ? halves + (zeroTwins - placeholders) * 2
        : zeroTwins * 2
      : asRooms(roomLines.filter((l) => !paid(l)).reduce((s, l) => s + roomNights(l), 0)) +
        reading.lines.filter((l) => l.kind === 'discount').reduce((s, l) => s + (l.quantity ?? 1), 0)

  for (const type of TYPES) {
    const lines = roomLines.filter((l) => l.roomType === type)
    if (!(rooms[type] > 0) && lines.length === 0) continue
    const invoiceRooms = asRooms(lines.reduce((s, l) => s + roomNights(l), 0)) - (type === 'twin' ? placeholders : 0)
    out.push({ kind: 'rooms', type, ok: invoiceRooms === (rooms[type] ?? 0), system: rooms[type] ?? 0, invoice: invoiceRooms })
    const rate = rates[type]
    const charged = lines.filter((l) => paid(l) && !halfTwin(l))
    if (rate !== undefined && charged.length) {
      const price = (l: ReadingLine) => l.unitPrice ?? Math.round((l.amount / Math.max(1, roomNights(l))) * 100) / 100
      out.push({
        kind: 'rate',
        type,
        // Either the printed price (VAT in) or the net one matches the quote.
        ok: charged.every((l) => priceOk(price(l), rate, terms) || (l.unitPriceNet !== undefined && cents(l.unitPriceNet) === cents(rate))),
        system: rate,
        invoice: [...new Set(charged.map(price))],
      })
    }
  }

  const focSystem = bill.foc?.rooms ?? 0
  if (focSystem > 0 || freeOnInvoice > 0) out.push({ kind: 'foc', ok: freeOnInvoice === focSystem, system: focSystem, invoice: freeOnInvoice, type: bill.foc?.type, ...(bed !== undefined ? { place: true } : {}) })

  const taxLines = reading.lines.filter((l) => l.kind === 'cityTax')
  const taxAmount = taxLines.reduce((s, l) => s + cents(l.amount), 0) / 100
  if (taxLines.length) {
    const persons = taxLines.reduce((s, l) => s + (l.quantity ?? 0), 0)
    out.push({ kind: 'cityTax', ok: false, amount: taxAmount, ...(persons > 1 ? { persons } : {}), pax: ctx.pax })
  }
  for (const l of reading.lines.filter((x) => x.kind === 'breakfast' || x.kind === 'meal' || x.kind === 'other'))
    if (cents(l.amount) !== 0) out.push({ kind: 'extra', ok: false, label: l.label, amount: l.amount })

  if (reading.payments.length || ctx.schedule?.length) {
    const sys = ctx.schedule ?? []
    const same =
      sys.length === reading.payments.length &&
      sys.every((p, i) => reading.payments[i].percent === p.percent && (!reading.payments[i].due || reading.payments[i].due === p.due))
    out.push({ kind: 'payments', ok: same, system: sys, invoice: reading.payments })
  }

  // The AI's table must add up to the invoice's own total, or it misread something.
  const linesC = reading.lines.reduce((s, l) => s + cents(l.amount) * (l.kind === 'discount' && l.amount > 0 ? -1 : 1), 0)
  if (linesC !== cents(reading.total) && linesC + cents(reading.vatAmount ?? 0) !== cents(reading.total))
    out.push({ kind: 'sum', ok: false, lines: linesC / 100, total: reading.total })

  const ok = cents(reading.total) === cents(bill.total) || (bill.altTotal !== undefined && cents(reading.total) === cents(bill.altTotal))
  out.push({
    kind: 'total',
    ok,
    system: bill.total,
    invoice: reading.total,
    ...(taxLines.length ? { withoutCityTax: (cents(reading.total) - cents(taxAmount)) / 100 } : {}),
  })
  return out
}
