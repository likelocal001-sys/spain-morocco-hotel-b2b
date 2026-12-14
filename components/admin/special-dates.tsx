'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import useSWR from 'swr'
import { CalendarHeart, Check, ExternalLink, RefreshCw, Trash2, X } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { formatDate, formatShortDate } from '@/lib/format'
import { CITIES, cityLabel } from '@/lib/i18n'
import {
  CITY_PLACE,
  COLLECT_EVERY_DAYS,
  fromRow,
  specialDatesFor,
  toRow,
  type SpecialDate,
  type SpecialDateRow,
  type SpecialKind,
} from '@/lib/special-dates'
import { useApp } from '@/lib/store'
import { createClient } from '@/lib/supabase/client'
import type { Reservation } from '@/lib/types'
import { cn } from '@/lib/utils'

const KEY = 'special-dates'
const RUN_KEY = 'special-date-runs'

async function fetchSpecialDates(): Promise<SpecialDate[]> {
  const today = new Date().toISOString().slice(0, 10)
  const { data, error } = await createClient()
    .from('special_dates')
    .select('*')
    .neq('status', 'rejected')
    .gte('end_date', today)
    .order('start_date')
    .limit(2000)
  if (error) throw error
  return (data as SpecialDateRow[]).map(fromRow)
}

async function fetchLastRun(): Promise<string | null> {
  const { data, error } = await createClient()
    .from('special_date_runs')
    .select('ran_at')
    .order('ran_at', { ascending: false })
    .limit(1)
  if (error) throw error
  return (data?.[0]?.ran_at as string | undefined) ?? null
}

export function useSpecialDates() {
  const { role } = useApp()
  const { data = [], mutate } = useSWR(role === 'client' ? null : KEY, fetchSpecialDates, { revalidateOnFocus: false })
  return { dates: data, mutate }
}

async function collect() {
  const res = await fetch('/api/special-dates/collect', { method: 'POST' })
  if (!res.ok) throw new Error(String(res.status))
  return (await res.json()) as { holidays: number; candidates: number; events: 'on' | 'off' }
}

/** Looks for new holidays and events once a month, the first time someone in operations opens the app. */
export function useSpecialDatesAutoCollect() {
  const { role } = useApp()
  const { mutate } = useSpecialDates()
  const { data: lastRun, isLoading, error } = useSWR(role === 'client' ? null : RUN_KEY, fetchLastRun, {
    revalidateOnFocus: false,
  })
  const started = useRef(false)
  useEffect(() => {
    if (role === 'client' || isLoading || error || started.current) return
    const stale = !lastRun || Date.now() - Date.parse(lastRun) > COLLECT_EVERY_DAYS * 86_400_000
    if (!stale) return
    started.current = true
    collect()
      .then(() => mutate())
      .catch(() => {
        // Tried again next time the app is opened.
      })
  }, [role, lastRun, isLoading, error, mutate])
}

/** "⚠ 4/25 세비야 국왕컵 결승" on a booking whose nights fall on a special date. */
export function SpecialDateChip({ reservation, className }: { reservation: Reservation; className?: string }) {
  const { t, lang } = useApp()
  const { dates } = useSpecialDates()
  const hits = useMemo(() => specialDatesFor(reservation, dates), [reservation, dates])
  if (!hits.length) return null
  const unique = [...new Map(hits.map((h) => [h.date.id, h])).values()]
  const first = unique[0]
  const title = unique
    .map((h) => `${formatShortDate(h.date.startDate, lang)} ${cityLabel(h.city, lang)} · ${lang === 'ko' ? h.date.titleKo : h.date.titleEs}`)
    .join('\n')
  return (
    <span
      title={`${t.specialDatesHint}\n${title}`}
      className={cn(
        'mt-1 flex w-fit max-w-full items-center gap-1 rounded-sm px-2 py-0.5 text-[11px] font-bold',
        first.date.impact === 'high' ? 'bg-destructive text-white' : 'bg-warning text-warning-foreground',
        className,
      )}
    >
      <CalendarHeart className="size-3 shrink-0" aria-hidden="true" />
      <span className="truncate">
        {formatShortDate(first.date.startDate, lang)} {cityLabel(first.city, lang)} ·{' '}
        {lang === 'ko' ? first.date.titleKo : first.date.titleEs}
      </span>
      {unique.length > 1 && <span className="shrink-0">+{unique.length - 1}</span>}
    </span>
  )
}

const KINDS: SpecialKind[] = ['sport', 'fair', 'festival', 'concert', 'holiday', 'other']
const UPCOMING_MONTHS = 6

function place(d: SpecialDate, lang: 'ko' | 'es', all: string) {
  if (d.city) return cityLabel(d.city, lang)
  return `${d.country}${d.region ? ` · ${d.region}` : ''} ${all}`
}

export function SpecialDatesTab() {
  const { t, lang, role } = useApp()
  const isManager = role === 'admin'
  const { dates, mutate } = useSpecialDates()
  const [busy, setBusy] = useState(false)
  const [showHolidays, setShowHolidays] = useState(false)

  const limit = new Date()
  limit.setMonth(limit.getMonth() + UPCOMING_MONTHS)
  const until = limit.toISOString().slice(0, 10)
  const candidates = dates.filter((d) => d.status === 'candidate')
  const upcoming = dates.filter(
    (d) => d.status === 'approved' && d.startDate <= until && (showHolidays || d.kind !== 'holiday'),
  )

  const review = async (d: SpecialDate, status: 'approved' | 'rejected') => {
    const { error } = await createClient().from('special_dates').update({ status }).eq('id', d.id)
    if (error) return toast.error(t.saveFailed)
    mutate()
  }
  const remove = async (d: SpecialDate) => {
    const { error } = await createClient().from('special_dates').delete().eq('id', d.id)
    if (error) return toast.error(t.saveFailed)
    mutate()
  }
  const runNow = async () => {
    setBusy(true)
    try {
      const r = await collect()
      toast.success(t.specialDatesCollected(r.holidays, r.candidates), {
        description: r.events === 'off' ? t.specialDatesNoKey : undefined,
      })
      mutate()
    } catch {
      toast.error(t.specialDatesCollectFailed)
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="flex flex-col gap-5">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h2 className="flex items-center gap-2 font-serif text-xl font-bold">
            <CalendarHeart className="size-5" aria-hidden="true" />
            {t.specialDatesTitle}
          </h2>
          <p className="mt-1 max-w-2xl text-sm text-muted-foreground text-pretty">{t.specialDatesDesc}</p>
        </div>
        <Button size="sm" variant="outline" onClick={runNow} disabled={busy}>
          <RefreshCw className={cn(busy && 'animate-spin motion-reduce:animate-none')} aria-hidden="true" />
          {t.specialDatesCollect}
        </Button>
      </div>

      {candidates.length > 0 && (
        <div className="flex flex-col gap-2 rounded-md border-2 border-warning bg-warning/10 p-3">
          <h3 className="text-sm font-semibold">
            {t.specialDatesCandidates} {candidates.length}
          </h3>
          <p className="text-xs text-muted-foreground">{isManager ? t.specialDatesReviewHint : t.specialDatesManagerOnly}</p>
          <ul className="flex flex-col divide-y rounded-md border bg-card">
            {candidates.map((d) => (
              <li key={d.id} className="flex flex-col gap-2 p-2.5 text-sm sm:flex-row sm:items-center">
                <DateLine d={d} lang={lang} all={t.specialDatesAll} />
                {isManager && (
                  <span className="flex gap-1.5 sm:ml-auto">
                    <Button size="xs" onClick={() => review(d, 'approved')}>
                      <Check aria-hidden="true" />
                      {t.specialDatesApprove}
                    </Button>
                    <Button size="xs" variant="outline" onClick={() => review(d, 'rejected')}>
                      <X aria-hidden="true" />
                      {t.specialDatesReject}
                    </Button>
                  </span>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center gap-3">
          <h3 className="text-sm font-semibold">{t.specialDatesUpcoming(UPCOMING_MONTHS)}</h3>
          <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <input type="checkbox" checked={showHolidays} onChange={(e) => setShowHolidays(e.target.checked)} />
            {t.specialDatesShowHolidays}
          </label>
        </div>
        {upcoming.length === 0 ? (
          <p className="rounded-md border bg-card p-4 text-sm text-muted-foreground">{t.specialDatesEmpty}</p>
        ) : (
          <ul className="flex flex-col divide-y rounded-md border bg-card">
            {upcoming.map((d) => (
              <li key={d.id} className="flex flex-col gap-2 p-2.5 text-sm sm:flex-row sm:items-center">
                <DateLine d={d} lang={lang} all={t.specialDatesAll} />
                {isManager && d.source !== 'holiday' && (
                  <Button size="xs" variant="ghost" className="sm:ml-auto" onClick={() => remove(d)} aria-label={t.specialDatesRemove}>
                    <Trash2 aria-hidden="true" />
                  </Button>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>

      <AddSpecialDate onAdded={() => mutate()} />
    </section>
  )
}

function hostOf(url: string) {
  try {
    return new URL(url).hostname
  } catch {
    return url
  }
}

function DateLine({ d, lang, all }: { d: SpecialDate; lang: 'ko' | 'es'; all: string }) {
  return (
    <span className="flex min-w-0 flex-col gap-0.5">
      <span className="flex flex-wrap items-center gap-1.5">
        <span
          className={cn(
            'rounded-sm px-1.5 text-[11px] font-bold',
            d.impact === 'high' ? 'bg-destructive text-white' : 'bg-warning text-warning-foreground',
          )}
        >
          {formatDate(d.startDate, lang)}
          {d.endDate !== d.startDate && ` – ${formatDate(d.endDate, lang)}`}
        </span>
        <span className="font-medium">{lang === 'ko' ? d.titleKo : d.titleEs}</span>
      </span>
      <span className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
        {place(d, lang, all)}
        {d.sourceUrl && (
          <a href={d.sourceUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-0.5 underline">
            <ExternalLink className="size-3" aria-hidden="true" />
            {hostOf(d.sourceUrl)}
          </a>
        )}
      </span>
    </span>
  )
}

function AddSpecialDate({ onAdded }: { onAdded: () => void }) {
  const { t, lang } = useApp()
  const [city, setCity] = useState('')
  const [title, setTitle] = useState('')
  const [start, setStart] = useState('')
  const [end, setEnd] = useState('')
  const [kind, setKind] = useState<SpecialKind>('sport')
  const [high, setHigh] = useState(true)
  const cityItems = CITIES.filter((c) => CITY_PLACE[c]).map((c) => ({ value: c, label: cityLabel(c, lang) }))
  const kindItems = KINDS.map((k) => ({ value: k, label: t.specialDatesKind[k] }))
  const valid = city && title.trim() && start && (!end || end >= start)

  const save = async () => {
    if (!valid) return
    const row = toRow({
      sourceKey: `manual:${city}:${start}:${Date.now()}`,
      country: CITY_PLACE[city]?.country ?? 'ES',
      region: null,
      city,
      startDate: start,
      endDate: end || start,
      titleKo: title.trim(),
      titleEs: title.trim(),
      kind,
      impact: high ? 'high' : 'medium',
      source: 'manual',
      sourceUrl: null,
    })
    const { error } = await createClient().from('special_dates').insert(row)
    if (error) return toast.error(t.saveFailed)
    toast.success(t.specialDatesAdded)
    setTitle('')
    setStart('')
    setEnd('')
    onAdded()
  }

  return (
    <div className="flex flex-col gap-3 rounded-md border bg-card p-3">
      <h3 className="text-sm font-semibold">{t.specialDatesAdd}</h3>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <div className="flex flex-col gap-1">
          <Label htmlFor="sd-title" className="text-xs">
            {t.specialDatesName}
          </Label>
          <Input id="sd-title" value={title} onChange={(e) => setTitle(e.target.value)} placeholder={t.specialDatesNamePh} />
        </div>
        <div className="flex flex-col gap-1">
          <Label htmlFor="sd-city" className="text-xs">
            {t.city}
          </Label>
          <Select items={cityItems} value={city} onValueChange={(v) => setCity((v as string) ?? '')}>
            <SelectTrigger id="sd-city" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {cityItems.map((c) => (
                <SelectItem key={c.value} value={c.value}>
                  {c.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="flex flex-col gap-1">
          <Label htmlFor="sd-kind" className="text-xs">
            {t.specialDatesKindLabel}
          </Label>
          <Select items={kindItems} value={kind} onValueChange={(v) => v && setKind(v as SpecialKind)}>
            <SelectTrigger id="sd-kind" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {kindItems.map((k) => (
                <SelectItem key={k.value} value={k.value}>
                  {k.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="flex flex-col gap-1">
          <Label htmlFor="sd-start" className="text-xs">
            {t.specialDatesStart}
          </Label>
          <Input id="sd-start" type="date" value={start} onChange={(e) => setStart(e.target.value)} />
        </div>
        <div className="flex flex-col gap-1">
          <Label htmlFor="sd-end" className="text-xs">
            {t.specialDatesEnd}
          </Label>
          <Input id="sd-end" type="date" value={end} min={start || undefined} onChange={(e) => setEnd(e.target.value)} />
        </div>
        <label className="flex items-center gap-2 self-end pb-2 text-sm">
          <input type="checkbox" checked={high} onChange={(e) => setHigh(e.target.checked)} />
          {t.specialDatesHigh}
        </label>
      </div>
      <Button size="sm" className="w-fit" disabled={!valid} onClick={save}>
        {t.specialDatesAddButton}
      </Button>
    </div>
  )
}
