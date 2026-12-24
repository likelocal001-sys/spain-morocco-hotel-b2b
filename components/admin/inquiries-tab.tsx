'use client'

import { MAX_CAPTURES, splitFiles } from '@/components/evidence-links'
import { useMemo, useRef, useState } from 'react'
import { AlertTriangle, Check, ChevronRight, Copy, FileCheck2, Handshake, Mail, Send, SplitSquareHorizontal, Undo2, X } from 'lucide-react'
import { toast } from 'sonner'
import useSWR from 'swr'
import { copyText, OutlookButton, OutlookMethodPicker } from '@/components/outlook-button'
import { useAgencyRef } from './spanish-email-dialog'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectSeparator, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import { canHandleStay, staffRef } from '@/lib/assignee'
import { formatMonth, formatShortDate, getStays, nightsBetween } from '@/lib/format'
import { paxLine, stayPeticiones } from '@/lib/hotel-emails'
import { byHotelName, gapLabels, stayPriceGaps } from '@/lib/hotel-terms'
import { cityLabel } from '@/lib/i18n'
import { banFor, banLabel, isBanned } from '@/lib/hotel-bans'
import { approvalState, confirmDeadline, daysToConfirm } from '@/lib/hotel-approval'
import {
  acceptPatch,
  belowStars,
  blockProofPatch,
  byMonth,
  departureMonth,
  unprovenStays,
  buildInquiryEmail,
  buildReleaseEmail,
  fromInquiryRow,
  isSecured,
  isWaiting,
  nightRuns,
  openStays,
  tentativeHotelId,
  type Inquiry,
  type InquiryRow,
  type OpenStay,
} from '@/lib/inquiries'
import { useApp } from '@/lib/store'
import { createClient } from '@/lib/supabase/client'
import type { Hotel, Reservation, Stay } from '@/lib/types'
import { cn } from '@/lib/utils'
import { SpecialDateChip } from './special-dates'
import { StayQuoteDialog, type QuotePatch } from './stay-quote-dialog'
import { uploadAttachment, validateAttachment } from '@/lib/attachments'
import { gradeNeed, gradeShortfalls, hotelFits, securingBreaks } from '@/lib/conditions'
import { hotelManager, hotelMailRecipients } from '@/lib/hotel-managed'
import { ManagedBadge } from '@/components/managed-hotel'
import { useFavoriteHotels } from './favorite-hotels'

const KEY = 'hotel-inquiries'

async function fetchInquiries(): Promise<Inquiry[]> {
  const { data, error } = await createClient()
    .from('hotel_inquiries')
    .select('id, batch, hotel_id, reservation_id, stay_id, city, status, asked_at, asked_by_name, answered_at')
    .order('asked_at', { ascending: false })
    .limit(5000)
  if (error) throw error
  return (data as InquiryRow[]).map(fromInquiryRow)
}

export function useInquiries() {
  const { role } = useApp()
  const { data = [], mutate } = useSWR(role === 'client' ? null : KEY, fetchInquiries, { refreshInterval: 60_000 })
  return { inquiries: data, mutate }
}

interface Located {
  inquiry: Inquiry
  r: Reservation
  stay: Stay
}

/**
 * The hotel work of a city in one place: the stays still without a hotel, one email to a hotel for many
 * groups, the hotels' answers group by group, and the hotels to tell when a group went elsewhere.
 */
export function InquiriesTab() {
  const { t, lang, profile, role, reservations, hotels, hotelById, updateReservation } = useApp()
  const { inquiries, mutate } = useInquiries()
  const [scope, setScope] = useState<'mine' | 'all'>(role === 'admin' ? 'all' : 'mine')
  const [city, setCity] = useState<string | null>(null)
  const [month, setMonth] = useState<string | null>(null)
  const [hotelId, setHotelId] = useState('')
  const [openHotels, setOpenHotels] = useState<Set<string>>(() => new Set())
  // Star rating of the hotels offered in the picker (kept when switching city).
  const [stars, setStars] = useState<number | null>(null)
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const [composing, setComposing] = useState<{ hotel: Hotel; items: OpenStay[] } | null>(null)
  const [releasing, setReleasing] = useState<{ hotel: Hotel; items: Located[] } | null>(null)

  const can = (r: Reservation, stay: Stay) => canHandleStay(r, stay, profile)
  const all = useMemo(() => openStays(reservations), [reservations])
  const visible = scope === 'mine' ? all.filter(({ r, stay }) => can(r, stay)) : all

  // Every inquiry with its booking and stay; ones whose booking or stay is gone are dropped.
  const located = useMemo(() => {
    const out: Located[] = []
    for (const inquiry of inquiries) {
      const r = reservations.find((x) => x.id === inquiry.reservationId)
      const stay = r && getStays(r).find((s) => s.id === inquiry.stayId)
      if (r && stay) out.push({ inquiry, r, stay })
    }
    return out
  }, [inquiries, reservations])
  const inquiriesOf = (stayId: string) => located.filter((l) => l.inquiry.stayId === stayId)

  // The group no longer needs this hotel: it has another hotel (taken here or set by hand in the workspace) or was cancelled.
  // Until another hotel's block is secured the group can still come here, so the question stays open.
  const gone = (l: Located) =>
    l.r.status === 'cancelled' || (Boolean(l.stay.hotelId) && l.stay.hotelId !== l.inquiry.hotelId && isSecured(l.r, l.stay))
  // Only a hotel that answered and holds rooms has to be told; one that never answered just closes.
  const mustRelease = (l: Located) =>
    l.inquiry.status === 'to_release' ||
    (l.inquiry.status === 'negotiating' && gone(l)) ||
    (l.inquiry.status === 'accepted' && l.r.status === 'cancelled')
  const closed = (l: Located) => l.inquiry.status === 'closed' || (l.inquiry.status === 'asked' && gone(l))
  const mine = (l: Located) => scope === 'all' || can(l.r, l.stay)
  const waiting = located.filter((l) => isWaiting(l.inquiry) && !mustRelease(l) && !closed(l) && mine(l))
  const toRelease = located.filter((l) => mustRelease(l) && l.inquiry.status !== 'released' && mine(l))

  const cities = useMemo(() => {
    const map = new Map<string, { open: number; first: string }>()
    for (const { stay } of nightRuns(visible)) {
      const e = map.get(stay.city) ?? { open: 0, first: stay.checkIn }
      e.open += 1
      if (stay.checkIn < e.first) e.first = stay.checkIn
      map.set(stay.city, e)
    }
    return [...map.entries()].sort((a, b) => a[1].first.localeCompare(b[1].first))
  }, [visible])
  const current = city && cities.some(([c]) => c === city) ? city : (cities[0]?.[0] ?? null)
  const rows = visible.filter(({ stay }) => stay.city === current)
  const months = byMonth(nightRuns(rows))
  const currentMonth = month && months.some((m) => m.month === month) ? month : null
  const shown = currentMonth ? rows.filter(({ r, stay }) => departureMonth(r, stay) === currentMonth) : rows
  const cityHotels = hotels.filter((h) => current && h.city.toLowerCase() === current.toLowerCase()).sort(byHotelName)
  const hotel = cityHotels.find((h) => h.id === hotelId)
  const starCounts = [...new Set(cityHotels.map((h) => h.stars))].sort((a, b) => b - a).map((s) => [s, cityHotels.filter((h) => h.stars === s).length] as const)
  const currentStars = stars !== null && starCounts.some(([s]) => s === stars) ? stars : null
  // The chosen hotel stays in the list even if it has other stars.
  const pickerHotels = currentStars === null ? cityHotels : cityHotels.filter((h) => h.stars === currentStars || h.id === hotelId)
  // Only what is on screen goes into the email.
  const pickedShown = shown.filter(({ stay }) => picked.has(stay.id))
  // 5★ / Parador nights the group still needs from a stay in this city (from the order sheet).
  const gradeNeeds = (r: Reservation, stay: Stay) =>
    gradeShortfalls(r, hotelById).filter(({ c }) => !c.cities.length || c.cities.includes(stay.city))
  const needsFive = shown.some(({ r, stay }) => gradeNeeds(r, stay).some(({ c }) => c.kind === 'fiveStar'))
  // A 5★ hotel asked for a group that needs its 5★ night is asked at 5★, not at the trip's base grade.
  const forEmail = (h: Hotel, items: OpenStay[]) =>
    items.map((i) =>
      gradeNeeds(i.r, i.stay).some(({ c }) => c.kind === 'fiveStar' && hotelFits(c, h)) && h.stars > i.stay.stars
        ? { ...i, stay: { ...i.stay, stars: h.stars } }
        : i,
    )

  const askedHere = (stayId: string, id: string) =>
    inquiriesOf(stayId).some((l) => l.inquiry.hotelId === id && (isWaiting(l.inquiry) || l.inquiry.status === 'declined'))

  // Groups this hotel can be asked about: mine, and not asked (or turned down) there yet.
  // Groups whose agency does not allow the hotel are never offered to it.
  const eligible = (id: string, items: OpenStay[]) =>
    items.filter(({ r, stay }) => can(r, stay) && !askedHere(stay.id, id) && !isBanned(hotelById(id), r.groupName))
  // Checked by themselves: stays with a night still without any hotel, all their nights together (a group stays
  // in one hotel). A stay whose hotel is only waiting for its block is offered but left unchecked.
  const autoPick = (id: string, items: OpenStay[]) =>
    nightRuns(items)
      .filter((run) => run.items.some(({ r, stay }) => !tentativeHotelId(r, stay)))
      .flatMap((run) => eligible(id, run.items))
      .map(({ stay }) => stay.id)
  const chooseHotel = (id: string) => {
    setHotelId(id)
    setPicked(new Set(autoPick(id, shown)))
  }
  const chooseMonth = (m: string | null) => {
    setMonth(m)
    const items = m ? rows.filter(({ r, stay }) => departureMonth(r, stay) === m) : rows
    if (hotel) setPicked(new Set(autoPick(hotel.id, items)))
  }
  const chooseCity = (c: string) => {
    setCity(c)
    setMonth(null)
    setHotelId('')
    setPicked(new Set())
  }
  const toggleMany = (ids: string[], on: boolean) =>
    setPicked((prev) => {
      const next = new Set(prev)
      for (const id of ids) {
        if (on) next.add(id)
        else next.delete(id)
      }
      return next
    })

  const setStatus = async (ids: number[], status: Inquiry['status']) => {
    const { error } = await createClient().from('hotel_inquiries').update({ status }).in('id', ids)
    if (error) {
      toast.error(t.saveFailed)
      return false
    }
    mutate()
    return true
  }

  // A yes needs this booking's quote first (rates of these dates, deposit, the hotel's email). `take` are the nights
  // the hotel holds (one quote for all of them); `refuse` the nights of the same stay it cannot do.
  const [quoting, setQuoting] = useState<{ take: Located[]; refuse: Located[] } | null>(null)
  const [partial, setPartial] = useState<Located[] | null>(null)
  const startAccept = (take: Located[], refuse: Located[] = []) => {
    const h = hotelById(take[0]?.inquiry.hotelId)
    if (!h) return
    // Another hotel's block is secured: changed in the group's workspace, with a reason for the agency.
    if (take.some((l) => l.stay.hotelId && l.stay.hotelId !== h.id && isSecured(l.r, l.stay))) return toast.error(t.inqAlreadyPlaced)
    const ban = banFor(h, take[0].r.groupName)
    if (ban) return toast.error(t.banBlocked(take[0].r.groupName, h.nameEs, banLabel(ban, t.banExceptWord)))
    setQuoting({ take, refuse })
  }
  const accept = async ({ take, refuse }: { take: Located[]; refuse: Located[] }, quote: QuotePatch) => {
    const h = hotelById(take[0]?.inquiry.hotelId)
    if (!h) return
    // A hotel that said yes before for these nights (block not secured) holds rooms: it is to be told to let go.
    const before = take.flatMap((l) => inquiriesOf(l.stay.id).filter((o) => o.inquiry.status === 'accepted' && o.inquiry.hotelId !== h.id))
    if (before.length && !(await setStatus(before.map((o) => o.inquiry.id), 'to_release'))) return
    if (!(await setStatus(take.map((l) => l.inquiry.id), 'accepted'))) return
    if (refuse.length && !(await setStatus(refuse.map((l) => l.inquiry.id), 'declined'))) return
    // Hotels set by hand in the workspace (no question here) also hold rooms: named so staff tell them.
    const byHand = [
      ...new Set(
        take
          .map((l) => l.stay.hotelId)
          .filter((id): id is string => Boolean(id) && id !== h.id && !before.some((o) => o.inquiry.hotelId === id)),
      ),
    ]
    let next = take[0].r
    // One quote for all the nights taken: rates per night, the deposit % and its date apply to each.
    for (const l of take) {
      const patch = acceptPatch(next, l.stay.id, h, hotelById, staffRef(profile))
      const negotiation = { ...patch.negotiation, [l.stay.id]: { ...(patch.negotiation?.[l.stay.id] ?? { steps: [] }), ...quote } }
      next = { ...next, ...patch, negotiation }
    }
    updateReservation(next.id, {
      stays: next.stays,
      hotelId: next.hotelId,
      negotiation: next.negotiation,
      ...(take[0].r.status === 'pending' ? { status: 'in_progress' as const } : {}),
    })
    const others =
      before.length +
      take.flatMap((l) => inquiriesOf(l.stay.id).filter((o) => o.inquiry.hotelId !== h.id && o.inquiry.status === 'negotiating')).length
    toast.success(t.inqAccepted(take[0].r.groupName, h.nameEs), {
      description:
        [
          refuse.length ? t.inqPartialRest(refuse.length) : '',
          others ? t.inqOthersToRelease(others) : '',
          byHand.length ? t.inqTellPrevious(byHand.map((id) => hotelById(id)?.nameEs ?? id).join(', ')) : '',
        ]
          .filter(Boolean)
          .join(' ') || undefined,
      duration: byHand.length ? 15_000 : undefined,
    })
  }

  const statusLabel = (l: Located) =>
    mustRelease(l) && l.inquiry.status !== 'released'
      ? t.inqStatus.to_release
      : closed(l)
        ? t.inqStatus.closed
        : t.inqStatus[l.inquiry.status]

  return (
    <section className="flex flex-col gap-5">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h2 className="flex items-center gap-2 font-serif text-xl font-bold">
            <Mail className="size-5" aria-hidden="true" />
            {t.inqTitle}
          </h2>
          <p className="mt-1 max-w-3xl text-sm text-muted-foreground text-pretty">{t.inqDesc}</p>
        </div>
        <div className="flex gap-1" role="group" aria-label={t.inqScope}>
          {(['mine', 'all'] as const).map((s) => (
            <Button key={s} size="sm" variant={scope === s ? 'default' : 'outline'} aria-pressed={scope === s} onClick={() => setScope(s)}>
              {s === 'mine' ? t.inqScopeMine : t.inqScopeAll}
            </Button>
          ))}
        </div>
      </div>

      {toRelease.length > 0 && (
        <div className="flex flex-col gap-2 rounded-md border-2 border-destructive/60 bg-destructive/5 p-3">
          <h3 className="flex items-center gap-1.5 text-sm font-semibold text-destructive">
            <AlertTriangle className="size-4" aria-hidden="true" />
            {t.inqToRelease} {toRelease.length}
          </h3>
          <p className="text-xs text-muted-foreground">{t.inqToReleaseHint}</p>
          <ul className="flex flex-col gap-1.5">
            {byHotel(toRelease).map(([id, items]) => {
              const h = hotelById(id)
              return (
                <li key={id} className="flex flex-wrap items-center gap-2 rounded-md border bg-card px-3 py-2 text-sm">
                  <span className="font-medium">{h?.nameEs ?? id}</span>
                  <span className="text-xs text-muted-foreground">{items.map((l) => l.r.groupName).join(', ')}</span>
                  {h && items.every((l) => can(l.r, l.stay)) && (
                    <span className="ml-auto flex gap-1.5">
                      <Button size="xs" variant="outline" onClick={() => void setStatus(items.map((l) => l.inquiry.id), 'closed')}>
                        {t.inqNoRelease}
                      </Button>
                      <Button size="xs" variant="destructive" onClick={() => setReleasing({ hotel: h, items })}>
                        <Mail aria-hidden="true" />
                        {t.inqReleaseEmail}
                      </Button>
                    </span>
                  )}
                </li>
              )
            })}
          </ul>
        </div>
      )}

      {cities.length === 0 ? (
        <p className="rounded-md border bg-card p-4 text-sm text-muted-foreground">{t.inqNothingOpen}</p>
      ) : (
        <div className="flex flex-wrap gap-1.5" role="group" aria-label={t.city}>
          {cities.map(([c, info]) => (
            <Button
              key={c}
              size="sm"
              variant={c === current ? 'default' : 'outline'}
              aria-pressed={c === current}
              onClick={() => chooseCity(c)}
            >
              {cityLabel(c, lang)}
              <span className="font-mono text-xs opacity-80">{info.open}</span>
              <span className="text-[11px] opacity-70">{formatShortDate(info.first, lang)}~</span>
            </Button>
          ))}
        </div>
      )}

      {current && (
        <div className="flex flex-col gap-3">
          <div className="flex flex-wrap items-end gap-3">
            <div className="flex min-w-64 flex-col gap-1">
              <Label htmlFor="inq-hotel" className="text-xs">
                {t.inqHotel} · {cityLabel(current, lang)}
              </Label>
              <HotelPicker id="inq-hotel" hotels={pickerHotels} value={hotelId} onChange={chooseHotel} />
            </div>
            {starCounts.length > 1 && (
              <div className="flex flex-wrap gap-1.5" role="group" aria-label={t.inqStars}>
                <Button size="sm" variant={currentStars === null ? 'default' : 'outline'} aria-pressed={currentStars === null} onClick={() => setStars(null)}>
                  {t.inqStarsAll}
                  <span className="font-mono text-xs opacity-80">{cityHotels.length}</span>
                </Button>
                {starCounts.map(([s, n]) => (
                  <Button key={s} size="sm" variant={currentStars === s ? 'default' : 'outline'} aria-pressed={currentStars === s} onClick={() => setStars(s)}>
                    {s}★
                    <span className="font-mono text-xs opacity-80">{n}</span>
                    {s >= 5 && needsFive && <span className="text-[10px] font-bold text-destructive">· {t.condNeeded}</span>}
                  </Button>
                ))}
              </div>
            )}
            {hotel && (
              <Button disabled={pickedShown.length === 0} onClick={() => setComposing({ hotel, items: forEmail(hotel, pickedShown) })}>
                <Mail aria-hidden="true" />
                {t.inqCompose(nightRuns(pickedShown).length)}
              </Button>
            )}
            {hotel && !hotel.contacts.some((c) => c.email) && (
              <p className="text-xs font-medium text-destructive">{t.inqNoContact}</p>
            )}
          </div>
          {months.length > 1 && (
            <div className="flex flex-wrap gap-1.5" role="group" aria-label={t.inqMonth}>
              <Button size="xs" variant={currentMonth === null ? 'default' : 'outline'} aria-pressed={currentMonth === null} onClick={() => chooseMonth(null)}>
                {t.inqMonthAll}
                <span className="font-mono opacity-80">{nightRuns(rows).length}</span>
              </Button>
              {months.map((m) => (
                <Button
                  key={m.month}
                  size="xs"
                  variant={currentMonth === m.month ? 'default' : 'outline'}
                  aria-pressed={currentMonth === m.month}
                  onClick={() => chooseMonth(m.month)}
                >
                  {formatMonth(m.month, lang)}
                  <span className="font-mono opacity-80">{m.items.length}</span>
                </Button>
              ))}
            </div>
          )}
          <p className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            {hotel ? t.inqPickHint : t.inqChooseHotel}
            {hotel && pickedShown.length > 0 && (
              <Button size="xs" variant="outline" onClick={() => setPicked(new Set())}>
                {t.inqUnpickAll}
              </Button>
            )}
          </p>

          <ul className="flex flex-col divide-y rounded-md border bg-card">
            {byMonth(nightRuns(shown)).flatMap((group) => {
              const pickable = hotel ? eligible(hotel.id, group.items.flatMap((run) => run.items)).map(({ stay }) => stay.id) : []
              const pickedHere = pickable.filter((id) => picked.has(id)).length
              const header = (
                <li key={`m-${group.month}`} className="flex items-center gap-2 bg-muted/50 px-2.5 py-1.5 text-xs font-semibold">
                  <input
                    type="checkbox"
                    disabled={pickable.length === 0}
                    checked={pickable.length > 0 && pickedHere === pickable.length}
                    ref={(el) => {
                      if (el) el.indeterminate = pickedHere > 0 && pickedHere < pickable.length
                    }}
                    onChange={(e) => toggleMany(pickable, e.target.checked)}
                    aria-label={t.inqPickMonth(formatMonth(group.month, lang))}
                  />
                  <span>{formatMonth(group.month, lang)}</span>
                  <span className="font-mono font-normal text-muted-foreground">
                    {t.inqMonthCount(group.items.length)}
                    {hotel ? ` · ${t.inqMonthPicked(pickedHere)}` : ''}
                  </span>
                </li>
              )
              return [header, ...group.items.map((run) => {
              const { r, stay } = run
              const mineRow = run.items.every((i) => can(i.r, i.stay))
              const nights = run.stays.length
              // Other hotels asked for these nights, one chip per hotel; "1/2" when it was asked for some nights only.
              const others = [
                ...run.stays
                  .flatMap((s) => inquiriesOf(s.id).filter((l) => l.inquiry.status !== 'released' && !closed(l)))
                  .reduce((m, l) => m.set(l.inquiry.hotelId, [...(m.get(l.inquiry.hotelId) ?? []), l]), new Map<string, Located[]>())
                  .values(),
              ]
              // Nights whose hotel is set but not yet secured: other hotels can still be asked.
              const tentative = run.stays.flatMap((s) => {
                const id = tentativeHotelId(r, s)
                return id ? [{ s, id }] : []
              })
              const runIds = hotel ? eligible(hotel.id, run.items).map((i) => i.stay.id) : []
              const pickedRun = runIds.filter((id) => picked.has(id)).length
              const low = hotel && belowStars(hotel, stay)
              const asked = hotel && runIds.length === 0 && run.stays.some((s) => askedHere(s.id, hotel.id))
              const ban = hotel && banFor(hotel, r.groupName)
              const needs = gradeNeeds(r, stay)
              const fits = hotel && needs.some(({ c }) => hotelFits(c, hotel))
              const breaks = hotel && needs.length > 0 && !fits && securingBreaks(r, hotelById, { [stay.id]: hotel.id }).length > 0
              return (
                <li key={stay.id} className={cn('flex flex-col gap-1 p-2.5 text-sm sm:flex-row sm:items-start sm:gap-3', !mineRow && 'opacity-60')}>
                  <label className="flex min-w-0 flex-1 items-start gap-2">
                    <input
                      type="checkbox"
                      className="mt-1"
                      disabled={!hotel || !mineRow || runIds.length === 0 || Boolean(ban)}
                      checked={runIds.length > 0 && pickedRun === runIds.length}
                      ref={(el) => {
                        if (el) el.indeterminate = pickedRun > 0 && pickedRun < runIds.length
                      }}
                      onChange={(e) => toggleMany(runIds, e.target.checked)}
                      aria-label={`${r.groupName} ${stay.checkIn}`}
                    />
                    <span className="flex min-w-0 flex-col gap-0.5">
                      <span className="flex flex-wrap items-baseline gap-x-2">
                        <span className="font-medium">{r.groupName}</span>
                        <span className="font-mono text-xs text-muted-foreground">{r.id}</span>
                      </span>
                      <span className="font-mono text-xs">
                        {formatShortDate(stay.checkIn, lang)} – {formatShortDate(stay.checkOut, lang)} · {nightsBetween(stay.checkIn, stay.checkOut)}
                        {t.nightsUnit} · {paxLine(r.rooms)} · {stay.stars}★ · {r.breakfast ? 'AD' : 'SA'}
                      </span>
                      {[...new Set(run.stays.map(stayPeticiones).filter(Boolean))].map((p) => (
                        <span key={p} className="text-xs text-muted-foreground">{p}</span>
                      ))}
                      {tentative.map(({ s, id }) => (
                        <span key={s.id} className="w-fit rounded-sm bg-primary/10 px-1.5 py-0.5 text-[11px] font-semibold text-primary">
                          {t.inqTentative(
                            nights > 1 ? `${formatShortDate(s.checkIn, lang)}–${formatShortDate(s.checkOut, lang)}` : '',
                            hotelById(id)?.nameEs ?? id,
                          )}
                        </span>
                      ))}
                      {asked && <span className="text-xs text-muted-foreground">{t.inqAskedHere}</span>}
                      {ban && <span className="text-xs font-semibold text-destructive">⛔ {t.banInquiry} · {t.banBadge(banLabel(ban, t.banExceptWord))}</span>}
                      {low && <span className="text-xs font-semibold text-destructive">{t.inqBelowStars(hotel.stars, stay.stars)}</span>}
                      {needs.map(({ c, met }) => (
                        <span key={c.id} className="w-fit rounded-sm bg-destructive px-1.5 py-0.5 text-[11px] font-bold text-white">
                          ⚠ {t.condNeedChip(gradeNeed(c, t, lang), met)}
                        </span>
                      ))}
                      {fits && <span className="text-xs font-semibold text-success">✓ {t.condHotelFits}</span>}
                      {breaks && <span className="text-xs font-semibold text-destructive">⛔ {t.condHotelBreaks}</span>}
                      {!mineRow && stay.owner && <span className="text-xs text-muted-foreground">{t.cityOwnerOnly(stay.owner.name)}</span>}
                      <SpecialDateChip reservation={{ ...r, stays: [stay] }} />
                    </span>
                  </label>
                  {others.length > 0 && (
                    <span className="flex flex-wrap gap-1 sm:max-w-[45%] sm:justify-end">
                      {others.map((ls) => {
                        const l = ls.find((x) => x.inquiry.status !== 'declined') ?? ls[0]
                        return (
                          <span
                            key={l.inquiry.id}
                            className={cn(
                              'rounded-sm px-1.5 py-0.5 text-[11px] font-medium',
                              l.inquiry.status === 'declined' ? 'bg-muted text-muted-foreground line-through' : 'bg-warning/20 text-warning-foreground',
                            )}
                          >
                            {hotelById(l.inquiry.hotelId)?.nameEs ?? l.inquiry.hotelId} · {statusLabel(l)}
                            {nights > 1 && ls.length < nights ? ` · ${ls.length}/${nights}${t.nightsUnit}` : ''}
                          </span>
                        )
                      })}
                    </span>
                  )}
                </li>
              )
            })]
            })}
          </ul>
        </div>
      )}

      <div className="flex flex-col gap-2">
        <h3 className="text-sm font-semibold">
          {t.inqWaiting} {waiting.length}
        </h3>
        {waiting.length === 0 ? (
          <p className="rounded-md border bg-card p-3 text-sm text-muted-foreground">{t.inqWaitingEmpty}</p>
        ) : (
          byHotel(waiting).map(([id, items]) => {
            // One line per hotel; its groups open under it on click.
            const open = openHotels.has(id)
            const negotiating = nightRuns(items).filter((run) => run.items.some((l) => l.inquiry.status === 'negotiating')).length
            return (
            <div key={id} className="flex flex-col rounded-md border bg-card">
              <button
                type="button"
                aria-expanded={open}
                onClick={() =>
                  setOpenHotels((prev) => {
                    const next = new Set(prev)
                    if (next.has(id)) next.delete(id)
                    else next.add(id)
                    return next
                  })
                }
                className={cn('flex flex-wrap items-center gap-2 px-3 py-2 text-left text-sm hover:bg-muted/50', open && 'border-b')}
              >
                <ChevronRight className={cn('size-4 shrink-0 text-muted-foreground transition-transform', open && 'rotate-90')} aria-hidden="true" />
                <span className="font-semibold">{hotelById(id)?.nameEs ?? id}</span>
                <span className="rounded-full bg-muted px-2 py-0.5 font-mono text-[11px] font-semibold">{t.inqGroupsCount(nightRuns(items).length)}</span>
                {negotiating > 0 && (
                  <span className="rounded-full bg-warning/20 px-2 py-0.5 text-[11px] font-semibold text-warning-foreground">
                    {t.inqStatus.negotiating} {negotiating}
                  </span>
                )}
                <span className="text-xs text-muted-foreground">
                  {cityLabel(items[0].inquiry.city, lang)} · {t.inqAskedOn(formatShortDate(items[0].inquiry.askedAt.slice(0, 10), lang), items[0].inquiry.askedByName)}
                </span>
              </button>
              {open && (
              <ol className="flex flex-col divide-y">
                {nightRuns(items).map((run, index) => {
                  const ls = run.items
                  const ids = ls.map((l) => l.inquiry.id)
                  const mineRow = ls.every((l) => can(l.r, l.stay))
                  const isNegotiating = ls.some((l) => l.inquiry.status === 'negotiating')
                  const tentative = ls.flatMap((l) => {
                    const other = tentativeHotelId(l.r, l.stay)
                    return other && other !== id ? [other] : []
                  })
                  return (
                    <li key={ls[0].inquiry.id} className="flex flex-wrap items-center gap-2 px-3 py-2 text-sm">
                      <span className="font-mono text-xs text-muted-foreground">{index + 1}.</span>
                      <span className="font-medium">{run.r.groupName}</span>
                      <span className="font-mono text-xs">
                        {formatShortDate(run.stay.checkIn, lang)} – {formatShortDate(run.stay.checkOut, lang)}
                        {ls.length > 1 ? ` · ${ls.length}${t.nightsUnit}` : ''} · {paxLine(run.r.rooms)}
                      </span>
                      {isNegotiating && (
                        <span className="rounded-full bg-warning/20 px-2 py-0.5 text-[11px] font-semibold text-warning-foreground">{t.inqStatus.negotiating}</span>
                      )}
                      {[...new Set(tentative)].map((other) => (
                        <span key={other} className="rounded-sm bg-primary/10 px-1.5 py-0.5 text-[11px] font-semibold text-primary">
                          {t.inqTentative('', hotelById(other)?.nameEs ?? other)}
                        </span>
                      ))}
                      <span className="ml-auto flex flex-wrap gap-1.5" inert={!mineRow}>
                        <Button size="xs" onClick={() => startAccept(ls)}>
                          <Check aria-hidden="true" />
                          {t.inqYes}
                        </Button>
                        {ls.length > 1 && (
                          <Button size="xs" variant="outline" title={t.inqPartialHint} onClick={() => setPartial(ls)}>
                            <SplitSquareHorizontal aria-hidden="true" />
                            {t.inqPartial}
                          </Button>
                        )}
                        <Button size="xs" variant="outline" onClick={() => setStatus(ids, 'declined')}>
                          <X aria-hidden="true" />
                          {t.inqNo}
                        </Button>
                        <Button
                          size="xs"
                          variant={isNegotiating ? 'secondary' : 'outline'}
                          aria-pressed={isNegotiating}
                          title={t.inqNegotiatingHint}
                          onClick={() => setStatus(ids, isNegotiating ? 'asked' : 'negotiating')}
                        >
                          <Handshake aria-hidden="true" />
                          {t.inqNegotiating}
                        </Button>
                      </span>
                    </li>
                  )
                })}
              </ol>
              )}
            </div>
            )
          })
        )}
      </div>

      <BlockProofPanel city={current} scope={scope} />

      <AgencyConfirmPanel scope={scope} />

      <DeclinedList located={located.filter((l) => l.inquiry.status === 'declined' && !l.stay.hotelId && mine(l))} onUndo={(id) => setStatus([id], 'asked')} />

      {quoting && hotelById(quoting.take[0].inquiry.hotelId) && (
        <StayQuoteDialog
          reservation={quoting.take[0].r}
          // The nights taken, as one stay: the dialog shows their dates and nights.
          stay={{ ...quoting.take[0].stay, checkOut: quoting.take.at(-1)!.stay.checkOut }}
          hotel={hotelById(quoting.take[0].inquiry.hotelId)!}
          saveLabel={t.sq.saveAccept}
          notice={quoting.refuse.length ? t.inqPartialNotice(quoting.refuse.length) : undefined}
          onSave={(quote) => accept(quoting, quote)}
          onClose={() => setQuoting(null)}
        />
      )}

      {partial && (
        <PartialNightsDialog
          items={partial}
          onClose={() => setPartial(null)}
          onPick={(take, refuse) => {
            setPartial(null)
            startAccept(take, refuse)
          }}
        />
      )}

      {composing && (
        <InquiryEmailDialog
          hotel={composing.hotel}
          items={composing.items}
          onClose={() => setComposing(null)}
          onSent={() => {
            setComposing(null)
            setPicked(new Set())
            mutate()
          }}
        />
      )}
      {releasing && (
        <ReleaseEmailDialog
          hotel={releasing.hotel}
          items={releasing.items}
          onClose={() => setReleasing(null)}
          onSent={async () => {
            if (await setStatus(releasing.items.map((l) => l.inquiry.id), 'released')) {
              toast.success(t.inqReleased, { description: releasing.hotel.nameEs })
              setReleasing(null)
            }
          }}
        />
      )}
    </section>
  )
}

/**
 * The hotel can do only some nights of a stay ("solo tiene 1 noche"): staff tick the nights it holds. Those are
 * booked with it; the others are marked as refused by it and stay in the list to ask another hotel.
 */
function PartialNightsDialog({
  items,
  onPick,
  onClose,
}: {
  items: Located[]
  onPick: (take: Located[], refuse: Located[]) => void
  onClose: () => void
}) {
  const { t, lang, hotelById } = useApp()
  const [take, setTake] = useState<Set<number>>(() => new Set())
  const hotel = hotelById(items[0].inquiry.hotelId)
  const chosen = items.filter((l) => take.has(l.inquiry.id))
  // A group sleeps in one hotel per run of nights: the nights taken must follow each other.
  const gap = chosen.some((l, n) => n > 0 && chosen[n - 1].stay.checkOut !== l.stay.checkIn)
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t.inqPartialTitle(hotel?.nameEs ?? '')}</DialogTitle>
          <DialogDescription>{t.inqPartialDesc(items[0].r.groupName)}</DialogDescription>
        </DialogHeader>
        <ul className="flex flex-col gap-1.5">
          {items.map((l) => (
            <li key={l.inquiry.id}>
              <label className="flex items-center gap-2 rounded-md border px-3 py-2 text-sm">
                <input
                  type="checkbox"
                  checked={take.has(l.inquiry.id)}
                  onChange={(e) =>
                    setTake((prev) => {
                      const next = new Set(prev)
                      if (e.target.checked) next.add(l.inquiry.id)
                      else next.delete(l.inquiry.id)
                      return next
                    })
                  }
                />
                <span className="font-mono">
                  {formatShortDate(l.stay.checkIn, lang)} – {formatShortDate(l.stay.checkOut, lang)}
                </span>
                <span className={cn('ml-auto text-xs font-semibold', take.has(l.inquiry.id) ? 'text-success' : 'text-muted-foreground')}>
                  {take.has(l.inquiry.id) ? t.inqPartialYes : t.inqPartialNo}
                </span>
              </label>
            </li>
          ))}
        </ul>
        {gap && <p className="text-xs font-medium text-destructive">{t.inqPartialGap}</p>}
        <div className="-mx-4 -mb-4 flex flex-col-reverse gap-2 border-t bg-muted/50 p-4 sm:flex-row sm:justify-end">
          <Button variant="outline" onClick={onClose}>
            {t.cancel}
          </Button>
          <Button
            disabled={chosen.length === 0 || chosen.length === items.length || gap}
            onClick={() => onPick(chosen, items.filter((l) => !take.has(l.inquiry.id)))}
          >
            <Check aria-hidden="true" />
            {t.inqPartialNext(chosen.length)}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}

function byHotel(list: Located[]) {
  const map = new Map<string, Located[]>()
  for (const l of list) map.set(l.inquiry.hotelId, [...(map.get(l.inquiry.hotelId) ?? []), l])
  for (const items of map.values()) items.sort((a, b) => a.stay.checkIn.localeCompare(b.stay.checkIn))
  return [...map.entries()]
}

function HotelPicker({ id, hotels, value, onChange }: { id: string; hotels: Hotel[]; value: string; onChange: (id: string) => void }) {
  const { t } = useApp()
  const favorites = useFavoriteHotels()
  const label = (h: Hotel) =>
    `${favorites.has(h.id) ? '⭐ ' : ''}${h.nameEs} · ${h.stars}★${h.parador ? ' · Parador' : ''}${h.busParking ? '' : ` · ${t.inqNoBus}`}${
      h.bans?.length ? ` · ⛔ ${t.banBadge(h.bans.map((b) => banLabel(b, t.banExceptWord)).join(' / '))}` : ''
    }`
  // Grouped by category, highest first; alphabetical inside each group.
  // ⭐ (most used in the city) first within each category.
  const sorted = [...hotels].sort(
    (a, b) => b.stars - a.stars || Number(favorites.has(b.id)) - Number(favorites.has(a.id)) || a.nameEs.localeCompare(b.nameEs),
  )
  const groups = [...new Set(sorted.map((h) => h.stars))].map((stars) => ({ stars, hotels: sorted.filter((h) => h.stars === stars) }))
  const items = sorted.map((h) => ({ value: h.id, label: label(h) }))
  return (
    <Select items={items} value={value} onValueChange={(v) => v && onChange(v as string)}>
      <SelectTrigger id={id} className="w-full">
        <SelectValue placeholder={t.inqChooseHotel} />
      </SelectTrigger>
      <SelectContent>
        {groups.map((g, i) => (
          <SelectGroup key={g.stars}>
            {i > 0 && <SelectSeparator />}
            <SelectLabel className="font-semibold text-foreground">
              {g.stars}★ · {g.hotels.length}
            </SelectLabel>
            {g.hotels.map((h) => (
              <SelectItem key={h.id} value={h.id}>
                {label(h)}
              </SelectItem>
            ))}
          </SelectGroup>
        ))}
      </SelectContent>
    </Select>
  )
}

function DeclinedList({ located, onUndo }: { located: Located[]; onUndo: (id: number) => void }) {
  const { t, lang, hotelById } = useApp()
  if (!located.length) return null
  return (
    <details className="rounded-md border bg-card px-3 py-2 text-sm">
      <summary className="cursor-pointer font-semibold">
        {t.inqDeclined} {located.length}
      </summary>
      <ul className="mt-2 flex flex-col gap-1">
        {located.map((l) => (
          <li key={l.inquiry.id} className="flex flex-wrap items-center gap-2 text-xs">
            <span className="font-medium">{hotelById(l.inquiry.hotelId)?.nameEs ?? l.inquiry.hotelId}</span>
            <span>{l.r.groupName}</span>
            <span className="font-mono">{formatShortDate(l.stay.checkIn, lang)}</span>
            <Button size="xs" variant="ghost" onClick={() => onUndo(l.inquiry.id)}>
              <Undo2 aria-hidden="true" />
              {t.inqUndo}
            </Button>
          </li>
        ))}
      </ul>
    </details>
  )
}

function EmailEditor({
  hotel,
  initial,
  sentLabel,
  onSent,
  onClose,
  title,
  description,
}: {
  hotel: Hotel
  initial: { subject: string; body: string }
  sentLabel: string
  onSent: () => void
  onClose: () => void
  title: string
  description: string
}) {
  const { t } = useApp()
  const [email, setEmail] = useState(initial)
  const recipients = hotelMailRecipients(hotel)
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        <p className="font-mono text-sm">
          <span className="mr-2 text-xs text-muted-foreground">Para</span>
          {recipients.length ? recipients.join(', ') : hotelManager(hotel) ? <ManagedBadge hotel={hotel} /> : '—'}
        </p>
        <input
          aria-label="Asunto"
          value={email.subject}
          onChange={(e) => setEmail((p) => ({ ...p, subject: e.target.value }))}
          className="h-8 rounded-lg border border-input bg-transparent px-2.5 text-sm font-medium outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
        />
        <Textarea
          aria-label="Mensaje"
          rows={16}
          value={email.body}
          onChange={(e) => setEmail((p) => ({ ...p, body: e.target.value }))}
          className="max-h-[50vh] font-mono text-xs leading-relaxed"
        />
        <div className="-mx-4 -mb-4 flex flex-col-reverse gap-2 border-t bg-muted/50 p-4 sm:flex-row sm:flex-wrap sm:justify-end">
          <OutlookMethodPicker />
          <Button
            variant="outline"
            onClick={async () => {
              if (await copyText(`${email.subject}\n\n${email.body}`)) toast.success(t.copied)
              else toast.error(t.copyFailed)
            }}
          >
            <Copy aria-hidden="true" />
            {t.copy}
          </Button>
          <OutlookButton variant="outline" hotel={hotel} draft={{ to: recipients, subject: email.subject, body: email.body }}>
            <Send aria-hidden="true" />
            {t.openMail}
          </OutlookButton>
          <Button onClick={onSent}>
            <Check aria-hidden="true" />
            {sentLabel}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}

function InquiryEmailDialog({
  hotel,
  items,
  onClose,
  onSent,
}: {
  hotel: Hotel
  items: OpenStay[]
  onClose: () => void
  onSent: () => void
}) {
  const { t } = useApp()
  const agencyRef = useAgencyRef()
  const initial = buildInquiryEmail(
    hotel,
    items.map(({ r, stay }) => ({ r, stay })),
    items[0] && agencyRef(items[0].r.agencyId).billing,
  )
  const record = async () => {
    const batch = crypto.randomUUID()
    const { error } = await createClient()
      .from('hotel_inquiries')
      .insert(
        items.map(({ r, stay }) => ({ batch, hotel_id: hotel.id, reservation_id: r.id, stay_id: stay.id, city: stay.city })),
      )
    if (error) return toast.error(error.code === '23505' ? t.inqAlreadyAsked : t.saveFailed)
    toast.success(t.inqRecorded(items.length), { description: hotel.nameEs })
    onSent()
  }
  return (
    <EmailEditor
      hotel={hotel}
      initial={initial}
      title={t.inqEmailTitle(hotel.nameEs)}
      description={t.inqEmailDesc}
      sentLabel={t.inqMarkSent}
      onSent={record}
      onClose={onClose}
    />
  )
}

function ReleaseEmailDialog({
  hotel,
  items,
  onClose,
  onSent,
}: {
  hotel: Hotel
  items: Located[]
  onClose: () => void
  onSent: () => void
}) {
  const { t } = useApp()
  return (
    <EmailEditor
      hotel={hotel}
      initial={buildReleaseEmail(hotel, items)}
      title={t.inqReleaseTitle(hotel.nameEs)}
      description={t.inqReleaseDesc}
      sentLabel={t.inqMarkSent}
      onSent={onSent}
      onClose={onClose}
    />
  )
}

/**
 * One confirmation email from a hotel often covers several groups: attach it once and every ticked group
 * gets "block secured" with that proof.
 */
/** Booked hotels the agency still has to confirm, or turned down: the next step is ours or theirs. */
function AgencyConfirmPanel({ scope }: { scope: 'mine' | 'all' }) {
  const { t, lang, profile, reservations, hotelById } = useApp()
  const rank = { rejected: 0, noQuote: 1, pending: 2, internal: 3 } as Record<string, number>
  const list = reservations
    .filter((r) => r.status === 'pending' || r.status === 'in_progress')
    .flatMap((r) => getStays(r).map((stay) => ({ r, stay, state: approvalState(r, stay, hotelById(stay.hotelId)) })))
    .filter(({ r, stay, state }) => state in rank && (scope === 'all' || canHandleStay(r, stay, profile)))
    .sort(
      (a, b) =>
        rank[a.state] - rank[b.state] ||
        (a.r.negotiation?.[a.stay.id]?.confirmBy ?? '9999').localeCompare(b.r.negotiation?.[b.stay.id]?.confirmBy ?? '9999') ||
        a.stay.checkIn.localeCompare(b.stay.checkIn),
    )
  return (
    <div className="flex flex-col gap-2">
      <h3 className="text-sm font-semibold">
        {t.agencyConfirmTitle} {list.length}
      </h3>
      {list.length === 0 ? (
        <p className="rounded-md border bg-card p-3 text-sm text-muted-foreground">{t.agencyConfirmEmpty}</p>
      ) : (
        <ul className="flex flex-col divide-y rounded-md border bg-card">
          {list.map(({ r, stay, state }) => {
            const days = daysToConfirm(r, stay.id)
            const note = r.hotelRejections?.[stay.id]?.note
            return (
              <li key={`${r.id}-${stay.id}`} className="flex flex-wrap items-center gap-2 px-3 py-2 text-sm">
                <span className="font-medium">{r.groupName}</span>
                <span className="text-xs text-muted-foreground">
                  {cityLabel(stay.city, lang)} · {hotelById(stay.hotelId)?.nameEs} · {formatShortDate(stay.checkIn, lang)} – {formatShortDate(stay.checkOut, lang)}
                </span>
                {state === 'rejected' ? (
                  <span className="rounded-full bg-destructive/10 px-2 py-0.5 text-[11px] font-semibold text-destructive">
                    {r.hotelRejections?.[stay.id]?.internal ? t.internalReject : t.rejected}: {note}
                  </span>
                ) : state === 'internal' ? (
                  <span className="rounded-full bg-primary/10 px-2 py-0.5 text-[11px] font-semibold text-primary">{t.internalPending}</span>
                ) : state === 'noQuote' ? (
                  <span className="rounded-full bg-muted px-2 py-0.5 text-[11px] font-semibold text-muted-foreground">{t.noQuoteYet}</span>
                ) : (
                  <span
                    className={cn(
                      'rounded-full px-2 py-0.5 text-[11px] font-semibold',
                      days !== undefined && days <= 1 ? 'bg-destructive/10 text-destructive' : 'bg-warning/20 text-warning-foreground',
                    )}
                  >
                    {t.confirmPending}
                    {days !== undefined && ` · ${t.confirmBy(formatShortDate(confirmDeadline(r, stay.id)!.date, lang), days, confirmDeadline(r, stay.id)!.auto)}`}
                  </span>
                )}
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}

function BlockProofPanel({ city, scope }: { city: string | null; scope: 'mine' | 'all' }) {
  const { t, lang, profile, reservations, hotelById, updateReservation } = useApp()
  const fileRef = useRef<HTMLInputElement>(null)
  const [target, setTarget] = useState<{ hotelId: string; stayIds: string[] } | null>(null)
  const [unticked, setUnticked] = useState<Set<string>>(new Set())
  const [uploading, setUploading] = useState(false)
  const list = unprovenStays(reservations).filter(
    ({ r, stay }) => (!city || stay.city === city) && (scope === 'all' || canHandleStay(r, stay, profile)),
  )
  if (!list.length) return null
  const hotels = new Map<string, OpenStay[]>()
  for (const item of list) hotels.set(item.stay.hotelId!, [...(hotels.get(item.stay.hotelId!) ?? []), item])

  // One email may take several screenshots: all of them prove the block of every team ticked.
  const attach = async (picked: File[]) => {
    if (!picked.length || !target) return
    if (picked.length > MAX_CAPTURES) return toast.error(t.evidenceMany(MAX_CAPTURES))
    for (const file of picked) {
      const problem = validateAttachment(file, 'evidence')
      if (problem) return toast.error(problem === 'type' ? t.evidenceFileError : t.errFileSize)
    }
    const byBooking = new Map<string, string[]>()
    for (const { r, stay } of list) {
      if (target.stayIds.includes(stay.id)) byBooking.set(r.id, [...(byBooking.get(r.id) ?? []), stay.id])
    }
    // A hotel without its price terms is never blocked: the system could not tell what it will invoice.
    const hotel = hotelById(target.hotelId)
    const missing = hotel
      ? [
          ...new Set(
            list
              .filter(({ stay }) => target.stayIds.includes(stay.id))
              .flatMap(({ r, stay }) => stayPriceGaps(hotel, r.negotiation?.[stay.id])),
          ),
        ]
      : []
    if (missing.length) {
      return void toast.error(`${hotel!.nameEs}: ${t.priceGapsBlock(missing.map((g) => gapLabels(t)[g]).join(', '))}`, { duration: 12000 })
    }
    // A group needing a 5★ / Parador night is never secured with hotels that leave it impossible.
    for (const [id, stayIds] of byBooking) {
      const r = reservations.find((x) => x.id === id)
      if (!r) continue
      const stays = getStays(r)
      const broken = securingBreaks(r, hotelById, Object.fromEntries(stayIds.map((sid) => [sid, stays.find((s) => s.id === sid)?.hotelId])))
      if (broken.length) {
        return void toast.error(`${r.groupName}: ${t.condBreaks(broken.map((c) => gradeNeed(c, t, lang)).join(', '))}`, { duration: 12000 })
      }
    }
    setUploading(true)
    try {
      const uploaded = []
      for (const file of picked) uploaded.push(await uploadAttachment(file, 'evidence'))
      const { evidence, extra } = splitFiles(uploaded)
      const record = {
        at: new Date().toISOString(),
        byId: profile.id,
        byName: profile.fullName || profile.email,
        evidence,
        ...(extra ? { extra } : {}),
      }
      for (const [id, stayIds] of byBooking) {
        const r = reservations.find((x) => x.id === id)
        if (r) updateReservation(id, blockProofPatch(r, stayIds, record))
      }
      toast.success(t.proofAttached(target.stayIds.length), { description: hotelById(target.hotelId)?.nameEs })
    } catch {
      toast.error(t.uploadFailed)
    } finally {
      setUploading(false)
      setTarget(null)
    }
  }

  return (
    <div className="flex flex-col gap-2">
      <h3 className="flex items-center gap-1.5 text-sm font-semibold">
        <FileCheck2 className="size-4" aria-hidden="true" />
        {t.proofTitle} {list.length}
      </h3>
      <p className="text-xs text-muted-foreground">{t.proofDesc}</p>
      <input
        ref={fileRef}
        type="file"
        multiple
        className="hidden"
        aria-label={t.proofUpload}
        onChange={(e) => {
          void attach([...(e.target.files ?? [])])
          e.target.value = ''
        }}
      />
      {[...hotels.entries()].map(([hotelId, items]) => {
        // Only my own groups can be marked; someone else's stay at the same hotel is shown but left out.
        const isMine = (r: Reservation, stay: Stay) => canHandleStay(r, stay, profile)
        const chosen = items.filter(({ r, stay }) => isMine(r, stay) && !unticked.has(stay.id)).map(({ stay }) => stay.id)
        const anyMine = items.some(({ r, stay }) => isMine(r, stay))
        return (
          <div key={hotelId} className="flex flex-col rounded-md border bg-card">
            <p className="flex flex-wrap items-center gap-2 border-b px-3 py-2 text-sm">
              <span className="font-semibold">{hotelById(hotelId)?.nameEs ?? hotelId}</span>
              {anyMine && (
                <Button
                  size="xs"
                  className="ml-auto"
                  disabled={uploading || chosen.length === 0}
                  onClick={() => {
                    setTarget({ hotelId, stayIds: chosen })
                    fileRef.current?.click()
                  }}
                >
                  <FileCheck2 aria-hidden="true" />
                  {t.proofUploadFor(chosen.length)}
                </Button>
              )}
            </p>
            <ul className="flex flex-col divide-y">
              {items.map(({ r, stay }) => (
                <li key={stay.id} className={cn('px-3 py-1.5 text-sm', !isMine(r, stay) && 'opacity-60')}>
                  <label className="flex flex-wrap items-center gap-2">
                    <input
                      type="checkbox"
                      checked={isMine(r, stay) && !unticked.has(stay.id)}
                      disabled={!isMine(r, stay)}
                      onChange={(e) =>
                        setUnticked((prev) => {
                          const next = new Set(prev)
                          if (e.target.checked) next.delete(stay.id)
                          else next.add(stay.id)
                          return next
                        })
                      }
                    />
                    <span className="font-medium">{r.groupName}</span>
                    <span className="font-mono text-xs">
                      {formatShortDate(stay.checkIn, lang)} – {formatShortDate(stay.checkOut, lang)} · {paxLine(r.rooms)}
                    </span>
                    {!isMine(r, stay) && (
                      <span className="text-xs text-muted-foreground">
                        {t.cityOwnerOnly(stay.owner?.name ?? r.assignee?.name ?? t.assigneeNone)}
                      </span>
                    )}
                  </label>
                </li>
              ))}
            </ul>
          </div>
        )
      })}
    </div>
  )
}
