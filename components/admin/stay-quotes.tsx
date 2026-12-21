'use client'

// Candidate hotels' prices for one stay (lib/stay-quotes.ts): each hotel's answer is written down, compared with
// the others, and one is chosen. Operations only: the agency never sees this list.
import { useState } from 'react'
import useSWR from 'swr'
import { toast } from 'sonner'
import { AlertTriangle, Check, ClipboardList, Pencil, Plus, Trash2 } from 'lucide-react'
import { ChoiceButtons } from '@/components/choice-buttons'
import { Money } from '@/components/money'
import { ManagedBadge } from '@/components/managed-hotel'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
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
import {
  missingRates,
  quoteNightly,
  readQuoteText,
  sortQuotes,
  stayQuoteFromRow,
  type QuoteBoard,
  type ReadIssue,
  type StayQuote,
  type StayQuoteRow,
} from '@/lib/stay-quotes'
import { createClient } from '@/lib/supabase/client'
import type { Reservation, RoomCounts, RoomType, Stay } from '@/lib/types'
import { cn } from '@/lib/utils'

const TYPES: RoomType[] = ['single', 'twin', 'triple']

async function fetchQuotes(reservationId: string): Promise<StayQuote[]> {
  const { data, error } = await createClient()
    .from('stay_quotes')
    .select('id, reservation_id, stay_id, hotel_id, rates, board, note, mail_text, created_at, created_by_name, updated_at, updated_by_name')
    .eq('reservation_id', reservationId)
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
  /** The block is secured: the hotel can no longer be switched from here. */
  secured: boolean
  onChoose: (quote: StayQuote) => void
}) {
  const { t, lang, hotelById } = useApp()
  const { quotes: all, mutate } = useStayQuotes(reservation.id)
  const [editing, setEditing] = useState<StayQuote | 'new' | null>(null)
  const [viewing, setViewing] = useState<StayQuote | null>(null)
  const cur = cityCurrency(stay.city)
  const quotes = sortQuotes(
    all.filter((q) => q.stayId === stay.id),
    rooms,
  )
  const cheapest = quotes.find((q) => quoteNightly(q, rooms) != null)
  const roomName = (k: RoomType) => t.rtRoom[k]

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
      <div className="flex items-center justify-between gap-2">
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
        <ul className="flex flex-col gap-1.5">
          {quotes.map((q) => {
            const hotel = hotelById(q.hotelId)
            const nightly = quoteNightly(q, rooms)
            const missing = missingRates(q, rooms)
            const chosen = stay.hotelId === q.hotelId
            const ban = hotel ? banFor(hotel, reservation.groupName) : undefined
            return (
              <li
                key={q.id}
                data-testid="stay-quote"
                className={cn('flex flex-col gap-1 rounded-md border bg-card px-2.5 py-2 text-xs', chosen && 'border-success/60 bg-success/5')}
              >
                <span className="flex flex-wrap items-center gap-1.5">
                  <span className="font-semibold">{hotel?.nameEs ?? q.hotelId}</span>
                  {hotel && <span className="font-mono text-[11px] text-muted-foreground">{hotel.stars}★</span>}
                  <ManagedBadge hotel={hotel} />
                  {ban && <span className="rounded-sm border border-destructive px-1.5 py-px text-[10px] font-bold text-destructive">⛔ {banLabel(ban, t.banExceptWord)}</span>}
                  {cheapest?.id === q.id && quotes.length > 1 && (
                    <span className="rounded-sm bg-success/15 px-1.5 py-px text-[10px] font-semibold text-success">{t.cq.cheapest}</span>
                  )}
                  {q.board && <span className="rounded-sm bg-muted px-1.5 py-px text-[10px]">{q.board.toUpperCase()}</span>}
                </span>
                <span className="flex flex-wrap gap-x-3 gap-y-0.5 font-mono">
                  {TYPES.filter((k) => rooms[k] > 0 || q.rates[k] != null).map((k) => (
                    <span key={k} className={cn(rooms[k] > 0 && q.rates[k] == null && 'text-destructive')}>
                      {roomName(k)} {q.rates[k] != null ? formatMoney(q.rates[k]!, cur, lang) : '—'}
                    </span>
                  ))}
                </span>
                {nightly != null ? (
                  <span className="flex flex-wrap items-baseline gap-x-2 tabular-nums">
                    <span className="text-muted-foreground">
                      {t.cq.perNight} {formatMoney(nightly, cur, lang)} · {t.cq.total(nights)}
                    </span>
                    <Money amount={nightly * nights} currency={cur} lang={lang} inline className="font-semibold" />
                  </span>
                ) : (
                  <span className="font-medium text-destructive">{t.cq.missing(missing.map(roomName).join(', '))}</span>
                )}
                {q.note && <span className="whitespace-pre-wrap text-muted-foreground">{q.note}</span>}
                <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <span className="text-[11px] text-muted-foreground">
                    {t.cq.by(q.updatedByName || q.createdByName, formatShortDate(q.updatedAt.slice(0, 10), lang))}
                  </span>
                  {q.mailText.trim() && (
                    <button type="button" className="text-[11px] font-medium text-primary hover:underline" onClick={() => setViewing(q)}>
                      {t.cq.mail}
                    </button>
                  )}
                  <span className="ml-auto flex gap-1">
                    {chosen ? (
                      <span className="flex items-center gap-1 font-semibold text-success">
                        <Check className="size-3.5" aria-hidden="true" />
                        {t.cq.chosen}
                      </span>
                    ) : (
                      <Button
                        type="button"
                        size="sm"
                        className="h-6 px-2 text-[11px]"
                        disabled={secured || Boolean(ban)}
                        title={secured ? t.cq.chooseLocked : undefined}
                        onClick={() => onChoose(q)}
                      >
                        {t.cq.choose}
                      </Button>
                    )}
                    <Button type="button" size="sm" variant="ghost" className="h-6 px-1.5 text-[11px]" aria-label={`${t.cq.edit}: ${hotel?.nameEs ?? ''}`} onClick={() => setEditing(q)}>
                      <Pencil aria-hidden="true" />
                    </Button>
                    {!chosen && (
                      <Button type="button" size="sm" variant="ghost" className="h-6 px-1.5 text-[11px] text-destructive" aria-label={`${t.cq.del}: ${hotel?.nameEs ?? ''}`} onClick={() => void remove(q)}>
                        <Trash2 aria-hidden="true" />
                      </Button>
                    )}
                  </span>
                </span>
              </li>
            )
          })}
        </ul>
      )}
      {secured && quotes.length > 0 && <p className="text-[11px] text-muted-foreground">{t.cq.chooseLocked}</p>}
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
      {viewing && (
        <Dialog open onOpenChange={(o) => !o && setViewing(null)}>
          <DialogContent className="sm:max-w-xl">
            <DialogHeader>
              <DialogTitle>{t.cq.mail}</DialogTitle>
              <DialogDescription>{hotelById(viewing.hotelId)?.nameEs}</DialogDescription>
            </DialogHeader>
            <pre className="max-h-[60vh] overflow-auto rounded-md bg-muted p-3 text-xs whitespace-pre-wrap">{viewing.mailText}</pre>
          </DialogContent>
        </Dialog>
      )}
    </section>
  )
}

const num = (v: string) => {
  const s = v.trim().replace(',', '.')
  if (s === '') return undefined
  const n = Number(s)
  return Number.isFinite(n) && n > 0 ? n : NaN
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
  /** Hotels that already have an answer for this stay. */
  taken: Set<string>
  onSaved: () => void
  onClose: () => void
}) {
  const { t, lang, hotels } = useApp()
  const cur = cityCurrency(stay.city)
  const cityHotels = hotels.filter((h) => h.city === stay.city).sort(byHotelName)
  const [hotelId, setHotelId] = useState(quote?.hotelId ?? '')
  const [rates, setRates] = useState<Record<RoomType, string>>(() => ({
    single: quote?.rates.single?.toString() ?? '',
    twin: quote?.rates.twin?.toString() ?? '',
    triple: quote?.rates.triple?.toString() ?? '',
  }))
  const [board, setBoard] = useState<QuoteBoard | undefined>(quote?.board)
  const [note, setNote] = useState(quote?.note ?? '')
  const [mailText, setMailText] = useState(quote?.mailText ?? '')
  const [sources, setSources] = useState<Partial<Record<RoomType, string>>>({})
  const [issues, setIssues] = useState<ReadIssue[]>([])
  const [checkedKey, setCheckedKey] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [tried, setTried] = useState(false)
  const key = JSON.stringify([hotelId, rates, board])
  const checked = checkedKey === key
  const values = Object.fromEntries(TYPES.map((k) => [k, num(rates[k])])) as Record<RoomType, number | undefined>
  const bad = (k: RoomType) => Number.isNaN(values[k])
  const low = (k: RoomType) => values[k] != null && !Number.isNaN(values[k]) && values[k]! < MIN_PLAUSIBLE_RATE
  const anyRate = TYPES.some((k) => values[k] != null && !Number.isNaN(values[k]))
  const duplicate = !quote && taken.has(hotelId)
  const problems = [
    !hotelId && t.cq.needHotel,
    duplicate && t.cq.duplicate,
    !anyRate && t.cq.needRate,
    TYPES.some(bad) && t.cq.needRate,
    !checked && t.cq.checkNeeded,
  ].filter(Boolean) as string[]

  function read(text: string) {
    const found = readQuoteText(text, cityHotels)
    let n = 0
    if (found.hotelId && !quote) {
      setHotelId(found.hotelId)
      n++
    }
    const next = { ...rates }
    for (const k of TYPES)
      if (found.rates[k] != null) {
        next[k] = String(found.rates[k])
        n++
      }
    setRates(next)
    if (found.board) {
      setBoard(found.board)
      n++
    }
    setSources(found.sources)
    setIssues(found.issues)
    if (n) toast.info(t.cq.pasteRead(n))
    else toast.warning(t.cq.pasteNothing)
  }

  const issueText = (i: ReadIssue) => {
    switch (i.code) {
      case 'conflict':
        return t.cq.issueConflict(t.rtRoom[i.type], i.values.map((v) => formatMoney(v, cur, lang)).join(' / '))
      case 'perPerson':
        return t.cq.issuePerPerson(t.rtRoom[i.type], i.line)
      case 'supplement':
        return t.cq.issueSupplement(t.rtRoom[i.type], i.line)
      case 'board':
        return t.cq.issueBoard
      case 'hotel':
        return t.cq.issueHotel
    }
  }

  async function save() {
    setTried(true)
    if (problems.length) return
    setSaving(true)
    const row = {
      rates: Object.fromEntries(TYPES.filter((k) => values[k] != null).map((k) => [k, values[k]])),
      board: board ?? null,
      note: note.trim(),
      mail_text: mailText.trim(),
    }
    const db = createClient().from('stay_quotes')
    const { error } = quote
      ? await db.update(row).eq('id', quote.id)
      : await db.insert({ ...row, reservation_id: reservation.id, stay_id: stay.id, hotel_id: hotelId })
    setSaving(false)
    if (error) return void toast.error(error.code === '23505' ? t.cq.duplicate : t.saveFailed)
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
          <Label htmlFor="cq-mail" className="text-xs">
            {t.cq.pasteLabel}
          </Label>
          <Textarea
            id="cq-mail"
            value={mailText}
            placeholder={t.cq.pastePh}
            onChange={(e) => setMailText(e.target.value)}
            onPaste={(e) => {
              const text = e.clipboardData.getData('text')
              if (!text.trim()) return
              e.preventDefault()
              setMailText(text)
              read(text)
            }}
            className="max-h-48 min-h-24 font-mono text-xs"
          />
          <span className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[11px] text-muted-foreground">{t.cq.pasteLocal}</span>
            <Button type="button" size="sm" variant="outline" className="h-7 px-2 text-xs" disabled={!mailText.trim()} onClick={() => read(mailText)}>
              {t.cq.readAgain}
            </Button>
          </span>
          {issues.length > 0 && (
            <ul role="alert" className="flex flex-col gap-0.5 rounded-md border border-destructive/50 bg-destructive/10 px-2.5 py-1.5 text-[11px] font-medium text-destructive">
              {issues.map((i, n) => (
                <li key={n} className="flex gap-1">
                  <AlertTriangle className="mt-px size-3 shrink-0" aria-hidden="true" />
                  {issueText(i)}
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="flex flex-col gap-1">
          <Label htmlFor="cq-hotel" className="text-xs">
            {t.cq.hotel}
          </Label>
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
                    setSources((s) => ({ ...s, [k]: undefined }))
                  }}
                  aria-invalid={bad(k) || low(k) || (tried && rooms[k] > 0 && values[k] == null) || undefined}
                  className="h-8 font-mono text-sm"
                />
                {sources[k] && (
                  <span className="truncate text-[10px] text-primary" title={sources[k]}>
                    ↳ {sources[k]}
                  </span>
                )}
                {low(k) && <span className="text-[10px] font-semibold text-destructive">{currencyLabel(t.rateTooLow, cur)}</span>}
              </div>
            ))}
          </div>
        </div>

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
          <Label htmlFor="cq-note" className="text-xs">
            {t.cq.note}
          </Label>
          <Input id="cq-note" value={note} onChange={(e) => setNote(e.target.value)} className="h-8 text-sm" />
        </div>

        <Label className={cn('flex items-start gap-2 rounded-md border px-3 py-2 text-xs font-medium', tried && !checked && 'border-destructive text-destructive')}>
          <Checkbox checked={checked} onCheckedChange={(c) => setCheckedKey(c ? key : null)} className="mt-px" />
          {t.cq.check}
        </Label>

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
