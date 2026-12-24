// A hotel's conditions email (rates, FOC, VAT, deposit, release, cancellation) read by the AI into the step 4 form.
//
// Staff paste the email's text. Before anything leaves the server, lines that name a person, a company, an account
// or a way of contact are dropped, and so is anything about commission. The AI only copies the figures and terms
// into fields; the room prices are worked out here (a price per person becomes a price per room), never by the AI,
// and every figure it returns is looked up in the text it was given.
import type { QuoteDraft } from './stay-quote'
import type { FocRule, RoomType } from './types'

const SECRET_LINE =
  /\b(iban|bic|swift|rib|cuenta|compte|banco|banque|bank|nif|cif|siret|vat\s*(no|number|id)|tel[eé]?(phone|fono)?|t[eé]l\.?|m[oó]vil|mobile|whatsapp|fax|e-?mail|correo|courriel|www\.|https?:|direcci[oó]n|address|adresse|saludos|regards|cordialement|atentamente|comisi[oó]n|commission|comission|provisi[oó]n)\b/i
const MAX_LINES = 120
const MAX_LINE = 300
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** The email cut down to what may be sent: no contact details, accounts, names or commission. */
export function redactConditionsText(text: string, strip: string[] = []): string[] {
  const names = [...strip, 'TON EURASIA', 'TON TOUR', 'Like Local', 'LIKELOCAL']
    .map((s) => s.trim())
    .filter((s) => s.length >= 3)
    .map((s) => new RegExp(escapeRe(s).replace(/\s+/g, '\\s*'), 'gi'))
  const out: string[] = []
  for (const raw of text.split(/\r?\n/)) {
    let line = raw.replace(/\s+/g, ' ').trim()
    if (!line) continue
    if (SECRET_LINE.test(line) || /@/.test(line)) continue
    if (/[A-Z]{2}\d{2}(?:\s?[A-Z0-9]{4}){3,}/.test(line)) continue
    // Phone and account numbers: a long run of digits.
    if (/\d{8,}/.test(line.replace(/[\s.()+-]/g, ''))) continue
    for (const re of names) line = line.replace(re, '[…]')
    out.push(line.slice(0, MAX_LINE))
    if (out.length >= MAX_LINES) break
  }
  return out
}

export const CONDITIONS_SCHEMA = {
  type: 'OBJECT',
  properties: {
    priceBasis: { type: 'STRING', enum: ['room', 'person'] },
    single: { type: 'NUMBER' },
    twin: { type: 'NUMBER' },
    triple: { type: 'NUMBER' },
    singleSupplement: { type: 'NUMBER' },
    thirdPersonDiscountPercent: { type: 'NUMBER' },
    maxSingles: { type: 'NUMBER' },
    board: { type: 'STRING', enum: ['ro', 'bb', 'hb', 'fb'] },
    vatIncluded: { type: 'BOOLEAN' },
    focEvery: { type: 'NUMBER' },
    focFree: { type: 'NUMBER' },
    focBasis: { type: 'STRING', enum: ['rooms', 'persons'] },
    focUnit: { type: 'STRING', enum: ['single', 'twin', 'bedInTwin'] },
    noFoc: { type: 'BOOLEAN' },
    cityTaxPerPerson: { type: 'NUMBER' },
    cityTaxIncluded: { type: 'BOOLEAN' },
    noCityTax: { type: 'BOOLEAN' },
    releaseDays: { type: 'NUMBER' },
    deposits: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          percent: { type: 'NUMBER' },
          when: { type: 'STRING', enum: ['atRelease', 'daysBeforeArrival', 'onDate', 'onBooking'] },
          days: { type: 'NUMBER' },
          date: { type: 'STRING' },
        },
        required: ['percent', 'when'],
      },
    },
    noDeposit: { type: 'BOOLEAN' },
    cancellation: { type: 'STRING' },
    warnings: { type: 'ARRAY', items: { type: 'STRING' } },
  },
}

export const CONDITIONS_PROMPT = [
  "These lines are a hotel's conditions for a tour group (Spanish, French, Portuguese or English).",
  'Fill the JSON fields from them. Copy numbers exactly as written (decimal comma = decimal point); never compute.',
  '- priceBasis "person" when prices are per person (ppax, por persona, par personne), else "room".',
  '- twin = the double/twin price as written (per person if priceBasis is person). single = a single price if written.',
  '  singleSupplement = the single supplement (supl. sgl / DUI) if written. triple = a triple price if written.',
  '  thirdPersonDiscountPercent = the 3rd person discount in % if written (e.g. "-10%" → 10). maxSingles = a limit on singles/DUI.',
  '- board: ro (solo alojamiento), bb (AD, alojamiento y desayuno, petit-déjeuner), hb (media pensión), fb (pensión completa).',
  '- vatIncluded: true for "IVA incluido / TVA incluse / TTC", false for "+ IVA / HT".',
  '- FOC (gratuidad, free, gratuité): focEvery = every how many, focFree = how many free, focBasis "persons" if counted in',
  '  pax/personas, "rooms" if in rooms. focUnit "bedInTwin" when the free one is a place in a double (e.g. "1 free cada 25',
  '  pax de pago en DBL"), "single" for a single room, "twin" for a whole double room. noFoc true if it says there is none.',
  '- City tax (tasa turística, taxe de séjour): cityTaxPerPerson per person and night; cityTaxIncluded if included; noCityTax if none.',
  '- releaseDays: days before arrival of the release.',
  '- deposits: each payment before arrival in order: percent, and when: "atRelease" (al vencimiento del release),',
  '  "daysBeforeArrival" with days (e.g. "1 semana antes" → 7), "onDate" with date YYYY-MM-DD, "onBooking" (to confirm).',
  '  "the rest" is the remaining percent. noDeposit true if it says no deposit or payment after the stay.',
  '- cancellation: the cancellation conditions copied word for word, one rule per line.',
  '- warnings: short notes (in English) on anything else that changes the price or the booking, e.g. "max 2 singles",',
  '  "no block made yet", "prices for standard rooms".',
  'Leave out any field that is not written.',
].join('\n')

export interface ConditionsReading {
  priceBasis?: 'room' | 'person'
  single?: number
  twin?: number
  triple?: number
  singleSupplement?: number
  thirdPersonDiscountPercent?: number
  maxSingles?: number
  board?: 'ro' | 'bb' | 'hb' | 'fb'
  vatIncluded?: boolean
  focEvery?: number
  focFree?: number
  focBasis?: 'rooms' | 'persons'
  focUnit?: 'single' | 'twin' | 'bedInTwin'
  noFoc?: boolean
  cityTaxPerPerson?: number
  cityTaxIncluded?: boolean
  noCityTax?: boolean
  releaseDays?: number
  deposits?: { percent: number; when: 'atRelease' | 'daysBeforeArrival' | 'onDate' | 'onBooking'; days?: number; date?: string }[]
  noDeposit?: boolean
  cancellation?: string
  warnings?: string[]
}

const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : undefined)
const bool = (v: unknown) => (typeof v === 'boolean' ? v : undefined)
const oneOf = <T extends string>(v: unknown, all: readonly T[]) => (all.includes(v as T) ? (v as T) : undefined)

export function parseConditions(raw: unknown): ConditionsReading | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const r = raw as Record<string, unknown>
  const deposits = Array.isArray(r.deposits)
    ? r.deposits
        .map((d) => {
          const x = (d ?? {}) as Record<string, unknown>
          const percent = num(x.percent)
          const when = oneOf(x.when, ['atRelease', 'daysBeforeArrival', 'onDate', 'onBooking'] as const)
          if (percent == null || !when) return undefined
          return {
            percent,
            when,
            ...(num(x.days) != null ? { days: num(x.days) } : {}),
            ...(typeof x.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(x.date) ? { date: x.date } : {}),
          }
        })
        .filter((d): d is NonNullable<typeof d> => Boolean(d))
    : undefined
  return {
    priceBasis: oneOf(r.priceBasis, ['room', 'person'] as const),
    single: num(r.single),
    twin: num(r.twin),
    triple: num(r.triple),
    singleSupplement: num(r.singleSupplement),
    thirdPersonDiscountPercent: num(r.thirdPersonDiscountPercent),
    maxSingles: num(r.maxSingles),
    board: oneOf(r.board, ['ro', 'bb', 'hb', 'fb'] as const),
    vatIncluded: bool(r.vatIncluded),
    focEvery: num(r.focEvery),
    focFree: num(r.focFree),
    focBasis: oneOf(r.focBasis, ['rooms', 'persons'] as const),
    focUnit: oneOf(r.focUnit, ['single', 'twin', 'bedInTwin'] as const),
    noFoc: bool(r.noFoc),
    cityTaxPerPerson: num(r.cityTaxPerPerson),
    cityTaxIncluded: bool(r.cityTaxIncluded),
    noCityTax: bool(r.noCityTax),
    releaseDays: num(r.releaseDays),
    deposits: deposits?.length ? deposits : undefined,
    noDeposit: bool(r.noDeposit),
    cancellation: typeof r.cancellation === 'string' && r.cancellation.trim() ? r.cancellation.trim().slice(0, 3000) : undefined,
    warnings: Array.isArray(r.warnings) ? r.warnings.filter((w): w is string => typeof w === 'string').map((w) => w.slice(0, 200)).slice(0, 8) : undefined,
  }
}

/** Figures the AI returned that are not in the text it was sent (to be checked by hand). */
export function unreadFigures(reading: ConditionsReading, sent: string): number[] {
  const text = sent.replace(/(\d),(\d)/g, '$1.$2')
  const has = (n: number) => {
    const s = String(n)
    const alt = Number.isInteger(n) ? [s, `${s}.00`, `${s}.0`] : [s, n.toFixed(2)]
    return alt.some((a) => new RegExp(`(^|[^\\d.])${a.replace('.', '\\.')}(?![\\d])`).test(text))
  }
  return [reading.single, reading.twin, reading.triple, reading.singleSupplement, reading.cityTaxPerPerson].filter(
    (n): n is number => n != null && n > 0 && !has(n),
  )
}

const r2 = (n: number) => Math.round(n * 100) / 100
const minusDays = (iso: string, days: number) => {
  const d = new Date(`${iso}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() - days)
  return d.toISOString().slice(0, 10)
}

/** Room prices per night: a price per person becomes the room's (2 in a twin, 3 in a triple, 1 in a single). */
export function roomRates(c: ConditionsReading): Partial<Record<RoomType, number>> {
  const out: Partial<Record<RoomType, number>> = {}
  if (c.priceBasis === 'person') {
    if (c.twin != null) out.twin = r2(c.twin * 2)
    if (c.single != null) out.single = r2(c.single)
    else if (c.twin != null && c.singleSupplement != null) out.single = r2(c.twin + c.singleSupplement)
    if (c.triple != null) out.triple = r2(c.triple * 3)
    else if (c.twin != null && c.thirdPersonDiscountPercent != null) out.triple = r2(c.twin * 2 + c.twin * (1 - c.thirdPersonDiscountPercent / 100))
  } else {
    if (c.twin != null) out.twin = r2(c.twin)
    if (c.single != null) out.single = r2(c.single)
    else if (c.twin != null && c.singleSupplement != null) out.single = r2(c.twin + c.singleSupplement)
    if (c.triple != null) out.triple = r2(c.triple)
  }
  return out
}

/** What the reading fills in on the step 4 form (only what it found; staff check it against the email). */
export function conditionsToDraft(c: ConditionsReading, ctx: { checkIn: string; today?: string }): Partial<QuoteDraft> {
  const out: Partial<QuoteDraft> = {}
  const rates = roomRates(c)
  if (Object.keys(rates).length) out.rates = rates
  if (c.vatIncluded != null) out.vatIncluded = c.vatIncluded
  if (c.board === 'ro' || c.board === 'bb' || c.board === 'hb') out.board = c.board
  if (c.noFoc) out.focNone = true
  else if (c.focEvery && c.focFree) {
    const foc: FocRule = {
      every: c.focEvery,
      free: c.focFree,
      basis: c.focBasis ?? 'rooms',
      roomType: c.focUnit === 'single' ? 'single' : c.focUnit ? 'twin' : undefined,
      ...(c.focUnit === 'bedInTwin' ? { place: true } : {}),
    }
    out.foc = foc
  }
  if (c.noCityTax) out.cityTaxNone = true
  else if (c.cityTaxIncluded) out.cityTax = { amount: 0, included: true }
  else if (c.cityTaxPerPerson) out.cityTax = { amount: c.cityTaxPerPerson }
  if (c.releaseDays != null && Number.isInteger(c.releaseDays)) out.releaseDays = c.releaseDays
  if (c.cancellation) out.cancelPolicy = c.cancellation
  if (c.noDeposit) out.depositChoice = 'none'
  else if (c.deposits?.length) {
    const today = ctx.today ?? new Date().toISOString().slice(0, 10)
    out.depositChoice = 'yes'
    out.depositParts = c.deposits.map((d) => {
      const due =
        d.when === 'atRelease' && c.releaseDays != null
          ? minusDays(ctx.checkIn, c.releaseDays)
          : d.when === 'daysBeforeArrival' && d.days != null
            ? minusDays(ctx.checkIn, d.days)
            : d.when === 'onDate'
              ? d.date
              : d.when === 'onBooking'
                ? today
                : undefined
      return { percent: Math.round(d.percent), ...(due ? { due } : {}) }
    })
  }
  return out
}
