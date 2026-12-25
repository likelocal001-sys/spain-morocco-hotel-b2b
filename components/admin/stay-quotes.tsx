'use client'

// Hotels' quotes for one stay (lib/stay-quotes.ts), typed by staff from the hotels' emails, like the staff's
// comparison spreadsheet: cheapest first, and one is chosen. Operations only: the agency never sees this list.
import { listedCity, OtherCityPicker } from './other-city-hotels'
import { useState } from 'react'
import useSWR from 'swr'
import { toast } from 'sonner'
import { Check, ClipboardList, Pencil, Plus, Trash2 } from 'lucide-react'
import { ChoiceButtons } from '@/components/choice-buttons'
import { ManagedBadge } from '@/components/managed-hotel'
import { Money } from '@/components/money'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import { cityCurrency, currencyLabel, formatMoney } from '@/lib/currency'
import { formatShortDate } from '@/lib/format'
import { banFor, banLabel } from '@/lib/hotel-bans'
import { byHotelName } from '@/lib/hotel-terms'
import { MIN_PLAUSIBLE_RATE } from '@/lib/inquiries'
import { useApp } from '@/lib/store'
import { blockShortfall, missingRates, quoteNightly, sortQuotes, stayQuoteFromRow, type QuoteBoard, type StayQuote, type StayQuoteRow } from '@/lib/stay-quotes'
import { noDepositGroup } from '@/lib/hotel-deposit'
import { staffRef } from '@/lib/assignee'
import { withPriceLog } from '@/lib/hotel-price-log'
import { createClient } from '@/lib/supabase/client'
import type { Reservation, RoomCounts, RoomType, Stay } from '@/lib/types'
import { cn } from '@/lib/utils'

const TYPES: RoomType[] = ['single', 'twin', 'triple']
const COLUMNS = 'id, reservation_id, stay_id, hotel_id, rates, board, vat_included, foc_every, foc_free, block_rooms, deposit, conditions, created_at, created_by_name, updated_at, updated_by_name'

async function fetchQuotes(reservationId: string): Promise<StayQuote[]> {
  const { data, error } = await createClient().from('stay_quotes').select(COLUMNS).eq('reservation_id', reservationId)
  if (error) throw error
  return (data as StayQuoteRow[]).map(stayQuoteFromRow)
}

export function useStayQuotes(reservationId: string) {
  const { role } = useApp()
  const { data = [], mutate } = useSWR(role === 'client' ? null : ['stay_quotes', reservationId], ([, id]) => fetchQuotes(id))
  return { quotes: data, mutate }
}

export function StayQuotesPanel({
  reservation,
  stay,
  rooms,
  nights,
  secured,
  onChoose,
}: {
  reservation: Reservation
  stay: Stay
  rooms: RoomCounts
  nights: number
  /** The block is secured: choosing another hotel starts step 4 again with its proof. */
  secured: boolean
  onChoose: (quote: StayQuote) => void
}) {
  const { t, lang, hotelById } = useApp()
  const { quotes: all, mutate } = useStayQuotes(reservation.id)
  const [editing, setEditing] = useState<StayQuote | 'new' | null>(null)
  const cur = cityCurrency(stay.city)
  const quotes = sortQuotes(
    all.filter((q) => q.stayId === stay.id),
    rooms,
  )
  const cheapest = quotes.find((q) => quoteNightly(q, rooms) != null)
  const used = TYPES.filter((k) => rooms[k] > 0)
  const shown = used.length ? used : TYPES

  async function remove(q: StayQuote) {
    const name = hotelById(q.hotelId)?.nameEs ?? q.hotelId
    if (!window.confirm(t.cq.delConfirm(name))) return
    const { error } = await createClient().from('stay_quotes').delete().eq('id', q.id)
    if (error) return void toast.error(t.saveFailed)
    toast.success(t.cq.deleted)
    void mutate()
  }

  return (
    <section aria-label={t.cq.title} className="flex flex-col gap-2 rounded-lg border border-primary/30 bg-primary/[0.03] p-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="flex items-center gap-1.5 text-xs font-semibold">
          <ClipboardList className="size-3.5" aria-hidden="true" />
          {t.cq.title}
          {quotes.length > 0 && <span className="font-mono font-normal text-muted-foreground">({quotes.length})</span>}
        </span>
        <Button type="button" size="sm" variant="outline" className="h-7 px-2 text-xs" onClick={() => setEditing('new')}>
          <Plus aria-hidden="true" />
          {t.cq.add}
        </Button>
      </div>
      <p className="text-[11px] text-muted-foreground text-pretty">{t.cq.hint}</p>
      {quotes.length === 0 ? (
        <p className="text-[11px] text-muted-foreground">{t.cq.empty}</p>
      ) : (
        <div className="overflow-x-auto rounded-md border bg-card">
          <table className="w-full min-w-[640px] text-xs">
            <thead className="bg-muted/60 text-[11px] text-muted-foreground">
              <tr className="text-left">
                <th className="px-2 py-1.5 font-medium">{t.cq.hotel}</th>
                {shown.map((k) => (
                  <th key={k} className="px-2 py-1.5 text-right font-medium">
                    {t.rtRoom[k]}
                  </th>
                ))}
                <th className="px-2 py-1.5 text-right font-medium">{t.cq.total(nights)}</th>
                <th className="px-2 py-1.5 font-medium">{t.cq.board}</th>
                <th className="px-2 py-1.5 text-right font-medium">{t.cq.focShort}</th>
                <th className="px-2 py-1.5 text-right font-medium">{t.cq.blockShort}</th>
                <th className="px-2 py-1.5 text-right font-medium">{t.cq.depositShort}</th>
                <th className="px-2 py-1.5 font-medium">
                  <span className="sr-only">{t.cq.actions}</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {quotes.map((q) => {
                const hotel = hotelById(q.hotelId)
                const nightly = quoteNightly(q, rooms)
                const missing = missingRates(q, rooms)
                const short = blockShortfall(q, rooms)
                const chosen = stay.hotelId === q.hotelId
                const ban = hotel ? banFor(hotel, reservation.groupName) : undefined
                return (
                  <tr key={q.id} data-testid="stay-quote" className={cn('border-t align-top', chosen && 'bg-success/10')}>
                    <td className="px-2 py-1.5">
                      <span className="flex flex-wrap items-center gap-1">
                        <span className="font-semibold">{hotel?.nameEs ?? q.hotelId}</span>
                        {hotel && <span className="font-mono text-[11px] text-muted-foreground">{hotel.stars}★</span>}
                        {cheapest?.id === q.id && quotes.length > 1 && (
                          <span className="rounded-sm bg-success/15 px-1.5 py-px text-[10px] font-semibold text-success">{t.cq.cheapest}</span>
                        )}
                        <ManagedBadge hotel={hotel} />
                        {ban && (
                          <span className="rounded-sm border border-destructive px-1.5 py-px text-[10px] font-bold text-destructive">⛔ {banLabel(ban, t.banExceptWord)}</span>
                        )}
                      </span>
                      {q.conditions && <span className="mt-0.5 block whitespace-pre-wrap text-[11px] text-muted-foreground">{q.conditions}</span>}
                      <span className="mt-0.5 block text-[10px] text-muted-foreground">
                        {t.cq.by(q.updatedByName || q.createdByName, formatShortDate(q.updatedAt.slice(0, 10), lang))}
                      </span>
                    </td>
                    {shown.map((k) => (
                      <td key={k} className={cn('px-2 py-1.5 text-right font-mono tabular-nums', missing.includes(k) && 'text-destructive')}>
                        {q.rates[k] != null ? formatMoney(q.rates[k]!, cur, lang) : '—'}
                      </td>
                    ))}
                    <td className="px-2 py-1.5 text-right font-mono tabular-nums">
                      {nightly != null ? (
                        <Money amount={nightly * nights} currency={cur} lang={lang} className="font-semibold" />
                      ) : (
                        <span className="font-sans text-[11px] font-medium text-destructive">{t.cq.missing(missing.map((k) => t.rtRoom[k]).join(', '))}</span>
                      )}
                    </td>
                    <td className="px-2 py-1.5">
                      {q.board ? q.board.toUpperCase() : '—'}
                      {q.vatIncluded != null && <span className="block text-[10px] text-muted-foreground">{q.vatIncluded ? t.cq.vatIn : t.cq.vatOut}</span>}
                    </td>
                    <td className="px-2 py-1.5 text-right font-mono">{q.foc ? `${q.foc.free}/${q.foc.every}` : '—'}</td>
                    <td className={cn('px-2 py-1.5 text-right font-mono', short > 0 && 'font-semibold text-destructive')} title={short > 0 ? t.cq.blockShortfall(short) : undefined}>
                      {q.blockRooms ?? '—'}
                    </td>
                    <td className="px-2 py-1.5 text-right font-mono">{q.deposit != null ? `${q.deposit}%` : '—'}</td>
                    <td className="px-2 py-1.5">
                      <span className="flex items-center justify-end gap-1">
                        {chosen ? (
                          <span className="flex items-center gap-1 font-semibold whitespace-nowrap text-success">
                            <Check className="size-3.5" aria-hidden="true" />
                            {t.cq.chosen}
                          </span>
                        ) : (
                          <Button
                            type="button"
                            size="sm"
                            className="h-6 px-2 text-[11px] whitespace-nowrap"
                            disabled={Boolean(ban)}
                            title={secured ? t.cq.chooseSecured : undefined}
                            onClick={() => onChoose(q)}
                          >
                            {t.cq.choose}
                          </Button>
                        )}
                        <Button type="button" size="sm" variant="ghost" className="h-6 px-1.5" aria-label={`${t.cq.edit}: ${hotel?.nameEs ?? ''}`} onClick={() => setEditing(q)}>
                          <Pencil aria-hidden="true" />
                        </Button>
                        {!chosen && (
                          <Button type="button" size="sm" variant="ghost" className="h-6 px-1.5 text-destructive" aria-label={`${t.cq.del}: ${hotel?.nameEs ?? ''}`} onClick={() => void remove(q)}>
                            <Trash2 aria-hidden="true" />
                          </Button>
                        )}
                      </span>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
      {secured && quotes.length > 0 && <p className="text-[11px] text-muted-foreground">{t.cq.chooseSecured}</p>}
      {editing && (
        <QuoteDialog
          reservation={reservation}
          stay={stay}
          rooms={rooms}
          quote={editing === 'new' ? undefined : editing}
          taken={new Set(quotes.map((q) => q.hotelId))}
          onSaved={() => void mutate()}
          onClose={() => setEditing(null)}
        />
      )}
    </section>
  )
}

/** '' → undefined, a number → it, anything else → NaN (shown as an error). */
function numberOf(v: string, int = false) {
  const s = v.trim().replace(',', '.')
  if (s === '') return undefined
  const n = Number(s)
  return Number.isFinite(n) && n >= 0 && (!int || Number.isInteger(n)) ? n : NaN
}

function QuoteDialog({
  reservation,
  stay,
  rooms,
  quote,
  taken,
  onSaved,
  onClose,
}: {
  reservation: Reservation
  stay: Stay
  rooms: RoomCounts
  quote?: StayQuote
  /** Hotels that already have a quote for this stay. */
  taken: Set<string>
  onSaved: () => void
  onClose: () => void
}) {
  const { t, lang, hotels, saveHotel, profile } = useApp()
  const cur = cityCurrency(stay.city)
  const [hotelId, setHotelId] = useState(quote?.hotelId ?? '')
  // A group can sleep in another city than the itinerary's: its hotels can be quoted too.
  const [chosenCity, setChosenCity] = useState<string | null>(null)
  const hotelCity = listedCity(stay.city, chosenCity, hotels.find((h) => h.id === quote?.hotelId))
  const cityHotels = hotels.filter((h) => h.city === hotelCity).sort(byHotelName)
  const text = (v?: number) => (v == null ? '' : String(v))
  const [rates, setRates] = useState<Record<RoomType, string>>(() => ({
    single: text(quote?.rates.single),
    twin: text(quote?.rates.twin),
    triple: text(quote?.rates.triple),
  }))
  const [board, setBoard] = useState<QuoteBoard | undefined>(quote?.board)
  const [vat, setVat] = useState<'in' | 'out' | undefined>(quote?.vatIncluded == null ? undefined : quote.vatIncluded ? 'in' : 'out')
  const [focEvery, setFocEvery] = useState(text(quote?.foc?.every))
  const [focFree, setFocFree] = useState(text(quote?.foc?.free))
  const [block, setBlock] = useState(text(quote?.blockRooms))
  const [deposit, setDeposit] = useState(text(quote?.deposit))
  const [conditions, setConditions] = useState(quote?.conditions ?? '')
  const [saving, setSaving] = useState(false)
  const [tried, setTried] = useState(false)

  const values = Object.fromEntries(TYPES.map((k) => [k, numberOf(rates[k])])) as Record<RoomType, number | undefined>
  const rateBad = (k: RoomType) => Number.isNaN(values[k]) || values[k] === 0
  const low = (k: RoomType) => values[k] != null && !rateBad(k) && values[k]! < MIN_PLAUSIBLE_RATE
  const anyRate = TYPES.some((k) => values[k] != null && !rateBad(k))
  const every = numberOf(focEvery, true)
  const free = numberOf(focFree, true)
  const blockN = numberOf(block, true)
  // The agency arranges this hotel group's deposit itself: none is entered here.
  const noDeposit = noDepositGroup(hotels.find((h) => h.id === hotelId))
  const depositN = noDeposit ? undefined : numberOf(deposit)
  const focBad = Number.isNaN(every) || Number.isNaN(free) || (every == null) !== (free == null) || every === 0 || free === 0
  const blockBad = Number.isNaN(blockN)
  const depositBad = Number.isNaN(depositN) || (depositN != null && depositN > 100)
  const duplicate = !quote && taken.has(hotelId)
  const problems = [
    !hotelId && t.cq.needHotel,
    duplicate && t.cq.duplicate,
    (!anyRate || TYPES.some(rateBad)) && t.cq.needRate,
    focBad && t.cq.focBad,
    blockBad && t.cq.blockBad,
    depositBad && t.cq.depositBad,
  ].filter(Boolean) as string[]

  async function save() {
    setTried(true)
    if (problems.length) return
    setSaving(true)
    const row = {
      rates: Object.fromEntries(TYPES.filter((k) => values[k] != null).map((k) => [k, values[k]])),
      board: board ?? null,
      vat_included: vat == null ? null : vat === 'in',
      foc_every: every ?? null,
      foc_free: free ?? null,
      block_rooms: blockN ?? null,
      deposit: depositN ?? null,
      conditions: conditions.trim(),
    }
    const db = createClient().from('stay_quotes')
    const { error } = quote
      ? await db.update(row).eq('id', quote.id)
      : await db.insert({ ...row, reservation_id: reservation.id, stay_id: stay.id, hotel_id: hotelId })
    setSaving(false)
    if (error) return void toast.error(error.code === '23505' ? t.cq.duplicate : t.saveFailed)
    // The hotel's notes keep every price it gave, by date (prices change from group to group).
    const h = hotels.find((x) => x.id === hotelId)
    const logged =
      h &&
      withPriceLog(h, {
        on: new Date().toISOString().slice(0, 10),
        group: reservation.groupName,
        checkIn: stay.checkIn,
        checkOut: stay.checkOut,
        rates: row.rates,
        currency: cur,
        board: board ?? undefined,
        vatIncluded: vat == null ? undefined : vat === 'in',
        foc: every && free ? { every, free } : undefined,
        deposit: depositN ?? undefined,
        source: 'quote',
        by: staffRef(profile).name,
      })
    if (logged) saveHotel(logged)
    toast.success(t.cq.saved)
    onSaved()
    onClose()
  }

  const hotelItems = cityHotels.map((h) => {
    const ban = banFor(h, reservation.groupName)
    return {
      value: h.id,
      label: `${ban ? '⛔ ' : ''}${h.nameEs} · ${h.stars}★${ban ? ` · ${t.banBadge(banLabel(ban, t.banExceptWord))}` : ''}${!quote && taken.has(h.id) ? ` · ${t.cq.already}` : ''}`,
    }
  })
  const field = 'h-8 font-mono text-sm'

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{quote ? t.cq.dialogEdit : t.cq.dialogAdd}</DialogTitle>
          <DialogDescription>
            {t.cq.dialogDesc(reservation.groupName, `${formatShortDate(stay.checkIn, lang)} – ${formatShortDate(stay.checkOut, lang)}`)}
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-col gap-1">
          <Label htmlFor="cq-hotel" className="text-xs">
            {t.cq.hotel}
          </Label>
          {!quote && (
            <OtherCityPicker
              id="cq-hotel-city"
              stayCity={stay.city}
              value={hotelCity}
              onChange={(c) => {
                setChosenCity(c)
                setHotelId('')
              }}
            />
          )}
          <Select items={hotelItems} value={hotelId || null} onValueChange={(v) => v && setHotelId(v as string)} disabled={Boolean(quote)}>
            <SelectTrigger id="cq-hotel" className="w-full" aria-invalid={(tried && (!hotelId || duplicate)) || undefined}>
              <SelectValue placeholder={t.cq.hotelPick} />
            </SelectTrigger>
            <SelectContent>
              {hotelItems.map((item) => (
                <SelectItem key={item.value} value={item.value}>
                  {item.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <div className="flex flex-col gap-1">
          <span className="text-xs font-medium">{currencyLabel(t.ratesByType, cur)}</span>
          <div className="grid grid-cols-3 gap-2">
            {TYPES.map((k) => (
              <div key={k} className={cn('flex flex-col gap-0.5', rooms[k] === 0 && 'opacity-60')}>
                <Label htmlFor={`cq-rate-${k}`} className="flex justify-between text-[11px] text-muted-foreground">
                  {t.rtRoom[k]}
                  <span className="font-mono">
                    {rooms[k]}
                    {t.roomsSuffix}
                  </span>
                </Label>
                <Input
                  id={`cq-rate-${k}`}
                  inputMode="decimal"
                  value={rates[k]}
                  onChange={(e) => {
                    const v = e.target.value
                    setRates((r) => ({ ...r, [k]: v }))
                  }}
                  aria-invalid={(tried && rateBad(k)) || low(k) || undefined}
                  className={field}
                />
                {low(k) && <span className="text-[10px] font-semibold text-destructive">{currencyLabel(t.rateTooLow, cur)}</span>}
                {tried && rooms[k] > 0 && values[k] == null && <span className="text-[10px] text-warning-foreground">{t.cq.rateMissing}</span>}
              </div>
            ))}
          </div>
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <div className="flex flex-col gap-1">
            <span className="text-xs font-medium">{t.cq.board}</span>
            <ChoiceButtons
              size="xs"
              label={t.cq.board}
              value={board}
              onChange={(v) => setBoard(v)}
              options={[
                { value: 'bb', label: t.ratesBB },
                { value: 'hb', label: t.ratesHB },
                { value: 'ro', label: t.ratesRO },
              ]}
            />
          </div>
          <div className="flex flex-col gap-1">
            <span className="text-xs font-medium">{t.cq.vat}</span>
            <ChoiceButtons
              size="xs"
              label={t.cq.vat}
              value={vat}
              onChange={(v) => setVat(v)}
              options={[
                { value: 'in', label: t.cq.vatIn },
                { value: 'out', label: t.cq.vatOut },
              ]}
            />
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          <div className="flex flex-col gap-1">
            <span className="text-xs font-medium">{t.cq.foc}</span>
            <span className="flex items-center gap-1 text-xs">
              <Input aria-label={t.cq.focFree} inputMode="numeric" value={focFree} onChange={(e) => setFocFree(e.target.value)} aria-invalid={(tried && focBad) || undefined} className={cn(field, 'w-12')} />
              <span className="shrink-0">{t.cq.focPer}</span>
              <Input aria-label={t.cq.focEvery} inputMode="numeric" value={focEvery} onChange={(e) => setFocEvery(e.target.value)} aria-invalid={(tried && focBad) || undefined} className={cn(field, 'w-14')} />
              <span className="shrink-0">{t.cq.focPax}</span>
            </span>
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor="cq-block" className="text-xs">
              {t.cq.block}
            </Label>
            <Input id="cq-block" inputMode="numeric" value={block} onChange={(e) => setBlock(e.target.value)} aria-invalid={(tried && blockBad) || undefined} className={field} />
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor="cq-deposit" className="text-xs">
              {t.cq.deposit}
            </Label>
            <Input
              id="cq-deposit"
              inputMode="decimal"
              value={noDeposit ? '' : deposit}
              disabled={Boolean(noDeposit)}
              placeholder={noDeposit ? t.sq.depositNone : undefined}
              onChange={(e) => setDeposit(e.target.value)}
              aria-invalid={(tried && depositBad) || undefined}
              className={field}
            />
          </div>
        </div>
        {noDeposit && (
          <div role="note" className="flex flex-col gap-1 rounded-md border border-warning/50 bg-warning/10 p-2 text-xs">
            <span className="font-semibold">{t.noDepositTitle(noDeposit)}</span>
            <span className="text-muted-foreground">{t.noDepositWhy(noDeposit)}</span>
          </div>
        )}

        <div className="flex flex-col gap-1">
          <Label htmlFor="cq-conditions" className="text-xs">
            {t.cq.conditions}
          </Label>
          <Textarea id="cq-conditions" value={conditions} onChange={(e) => setConditions(e.target.value)} placeholder={t.cq.conditionsPh} className="min-h-16 text-sm" />
        </div>

        {tried && problems.length > 0 && (
          <ul role="alert" className="list-disc pl-5 text-xs text-destructive">
            {[...new Set(problems)].map((p) => (
              <li key={p}>{p}</li>
            ))}
          </ul>
        )}
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={onClose}>
            {t.cancel}
          </Button>
          <Button onClick={() => void save()} disabled={saving}>
            {t.cq.save}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
