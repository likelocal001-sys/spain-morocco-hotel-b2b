import type { FocRule, Hotel, RoomType } from './types'

/**
 * Every price a hotel gave, by date, kept in the hotel's internal notes (never shown to agencies): hotels change
 * their prices from one group and season to the next, so the sheet's one rate table is not enough.
 */

export interface PriceLogEntry {
  /** The day the price was entered (YYYY-MM-DD). */
  on: string
  group: string
  checkIn: string
  checkOut: string
  rates: Partial<Record<RoomType, number>>
  currency: string
  board?: 'bb' | 'hb' | 'ro'
  vatIncluded?: boolean
  foc?: Pick<FocRule, 'every' | 'free' | 'basis'>
  focNone?: boolean
  deposit?: number
  /** 'quote': from the comparison table · 'block': the conditions email of step 4. */
  source: 'quote' | 'block'
  by: string
}

const HEADER = '— Precios / 가격 기록 —'
const dm = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`
const n = (v: number) => (Number.isInteger(v) ? String(v) : v.toFixed(2))

/** The part that says what was quoted (the same quote typed again is not logged twice). */
function body(e: PriceLogEntry) {
  const rates = (['single', 'twin', 'triple'] as const)
    .filter((k) => e.rates[k] != null)
    .map((k) => `${{ single: 'SGL', twin: 'TWN', triple: 'TPL' }[k]} ${n(e.rates[k]!)}`)
    .join(' / ')
  return [
    e.group,
    `${dm(e.checkIn)}–${dm(e.checkOut)}`,
    `${rates} ${e.currency}`,
    e.board ? e.board.toUpperCase() : null,
    e.vatIncluded == null ? null : e.vatIncluded ? 'IVA incl.' : '+IVA',
    e.focNone ? 'FOC no' : e.foc ? `FOC ${e.foc.free}/${e.foc.every}${e.foc.basis === 'persons' ? ' pax' : ''}` : null,
    e.deposit != null ? `Dep. ${e.deposit}%` : null,
  ]
    .filter(Boolean)
    .join(' · ')
}

export function priceLogLine(e: PriceLogEntry) {
  return `${e.on} · ${body(e)} · ${e.source === 'block' ? 'mail' : 'cotización'} (${e.by})`
}

/** The hotel with this price added to its notes, or undefined when the same price is already there. */
export function withPriceLog(hotel: Hotel, e: PriceLogEntry): Hotel | undefined {
  const notes = hotel.notes ?? ''
  if (notes.includes(body(e))) return undefined
  const line = priceLogLine(e)
  const next = notes.includes(HEADER) ? `${notes.trimEnd()}\n${line}` : `${notes.trimEnd()}${notes.trim() ? '\n\n' : ''}${HEADER}\n${line}`
  return { ...hotel, notes: next }
}
