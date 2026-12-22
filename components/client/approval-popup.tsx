'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { AlertTriangle, BellRing, CheckCheck, ChevronDown, ChevronUp, Mail, XCircle } from 'lucide-react'
import { toast } from 'sonner'
import { AGENCY_KINDS, AgencyDecisionPopup, LEDGER_KINDS } from '@/components/admin/agency-decision-popup'
import { EvidenceLinks } from '@/components/evidence-links'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { REQUEST_DAYS, departureOf } from '@/lib/confirm-mail'
import { formatShortDate, nightsBetween } from '@/lib/format'
import { cityCurrency } from '@/lib/currency'
import { Money } from '@/components/money'
import { confirmDeadline, daysToConfirm, quoteKey, recordFiles, stayRates, staysToApprove } from '@/lib/hotel-approval'
import { cityLabel } from '@/lib/i18n'
import { stayQuote } from '@/lib/stay-quote'
import { useApp } from '@/lib/store'
import { useAlertedReservation } from '@/lib/alert-scope'
import { cn } from '@/lib/utils'
import type { Hotel, Reservation, Stay } from '@/lib/types'

const SEEN_KEY = 'approval-popup-seen'
/** Lowered popups come back up by themselves after this long, so nothing is forgotten. */
const RAISE_AFTER_MS = 10 * 60_000

function readSeen(): Set<string> | null {
  try {
    const raw = localStorage.getItem(SEEN_KEY)
    return raw ? new Set(JSON.parse(raw) as string[]) : null
  } catch {
    return null
  }
}

function writeSeen(keys: string[]) {
  try {
    localStorage.setItem(SEEN_KEY, JSON.stringify(keys))
  } catch {
    // Private window or blocked storage: the popup still shows, only the desktop alert may repeat.
  }
}

type Item = { reservation: Reservation; stay: Stay; hotel: Hotel; key: string; days: number }

const daysUntil = (iso: string, today = new Date().toISOString().slice(0, 10)) =>
  Math.round((Date.parse(`${iso}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000)

/**
 * Fixed at the bottom right of the agency's window while any booked hotel waits for its confirmation: the
 * hotel, its rates and deposit, the capture of the hotel's email and the date to answer by, with confirm and
 * turn-down buttons. It cannot be folded or closed: it stays until every hotel is answered. A new hotel
 * also raises a Windows notification that stays on screen until clicked (when the agency allowed them).
 */
export function ApprovalPopup({ onFind }: { onFind?: (groupName: string) => void } = {}) {
  const { t, lang, reservations, notifications, currentAgencyId, hotelById, approveHotels, rejectHotel } = useApp()
  // Only the booking team is alerted about every group; other members about their own.
  const alerted = useAlertedReservation()
  const items = useMemo<Item[]>(
    () =>
      reservations
        .filter((r) => r.agencyId === currentAgencyId && alerted(r))
        .flatMap((r) =>
          staysToApprove(r, hotelById).flatMap((stay) => {
            const hotel = hotelById(stay.hotelId)
            if (!hotel) return []
            return [
              {
                reservation: r,
                stay,
                hotel,
                // Reaching D-32 unanswered counts as new: the red warning opens and alerts again.
                key: `${r.id}:${stay.id}:${quoteKey(r.negotiation?.[stay.id]?.quote) ?? ''}${daysUntil(departureOf(r)) <= REQUEST_DAYS ? ':late' : ''}`,
                days: daysUntil(departureOf(r)),
              },
            ]
          }),
        )
        .sort((a, b) => a.stay.checkIn.localeCompare(b.stay.checkIn)),
    [reservations, currentAgencyId, hotelById, alerted],
  )
  // Unread messages from operations shown in the same stack (AgencyDecisionPopup).
  const messages = notifications.filter((n) => AGENCY_KINDS.has(n.kind) && !n.readAt)
  const [lowered, setLowered] = useState(false)
  const [busy, setBusy] = useState(false)
  const [rejecting, setRejecting] = useState<Item | null>(null)
  const [note, setNote] = useState('')
  const [permission, setPermission] = useState<NotificationPermission | 'unsupported'>('unsupported')

  useEffect(() => {
    setPermission(typeof Notification === 'undefined' ? 'unsupported' : Notification.permission)
  }, [])

  // Something new to confirm: open the popup again and, when allowed, a desktop notification.
  const known = useRef<Set<string> | null>(null)
  const keys = items.map((i) => i.key).join(',')
  useEffect(() => {
    if (known.current === null) known.current = readSeen() ?? new Set()
    const fresh = items.filter((i) => !known.current!.has(i.key))
    known.current = new Set(items.map((i) => i.key))
    writeSeen([...known.current])
    if (!fresh.length) return
    setLowered(false)
    if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
      const first = fresh[0]
      const lateNow = fresh.some((i) => i.days <= REQUEST_DAYS)
      const n = new Notification(`Hotel Like Local · ${lateNow ? `⚠ ${t.popupLateShort}` : t.popupTitle(items.length)}`, {
        body: fresh
          .slice(0, 3)
          .map((i) => `${i.reservation.groupName} · ${cityLabel(i.stay.city, lang)} · ${i.hotel.nameEs}`)
          .join('\n'),
        tag: `approval-${first.key}`,
        requireInteraction: true,
      })
      n.onclick = () => {
        window.focus()
        n.close()
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [keys])


  // A new message also brings the stack back up (its own popup raises the Windows notification).
  const lastMessage = messages.reduce((max, n) => Math.max(max, n.id), 0)
  const seenMessage = useRef(lastMessage)
  useEffect(() => {
    if (lastMessage > seenMessage.current) setLowered(false)
    seenMessage.current = lastMessage
  }, [lastMessage])

  // Lowered, it comes back up after a while.
  useEffect(() => {
    if (!lowered) return
    const timer = setTimeout(() => setLowered(false), RAISE_AFTER_MS)
    return () => clearTimeout(timer)
  }, [lowered])

  // The tab title counts what waits, also while lowered or behind another window.
  const waiting = items.length + messages.length
  useEffect(() => {
    if (!waiting) return
    const prefix = `(${waiting}) `
    const apply = () => {
      const base = document.title.replace(/^\(\d+\) /, '')
      if (document.title !== prefix + base) document.title = prefix + base
    }
    apply()
    // The page's own title can be set again after this (e.g. while the page finishes loading): keep the count on it.
    const observer = new MutationObserver(apply)
    observer.observe(document.head, { subtree: true, childList: true, characterData: true })
    return () => {
      observer.disconnect()
      document.title = document.title.replace(/^\(\d+\) /, '')
    }
  }, [waiting])

  async function approve(list: Item[]) {
    setBusy(true)
    const byBooking = new Map<string, string[]>()
    list.forEach((i) => byBooking.set(i.reservation.id, [...(byBooking.get(i.reservation.id) ?? []), i.stay.id]))
    let done = 0
    for (const [id, stayIds] of byBooking) if (await approveHotels(id, stayIds)) done += stayIds.length
    setBusy(false)
    if (done) toast.success(t.approveDone(done))
  }

  async function reject() {
    if (!rejecting || !note.trim()) return
    setBusy(true)
    const ok = await rejectHotel(rejecting.reservation.id, rejecting.stay.id, note.trim())
    setBusy(false)
    if (ok) {
      toast.success(t.rejectDone)
      setRejecting(null)
      setNote('')
    }
  }

  // Groups within 32 days of departure that still have hotels to answer get their own red warning.
  const late = items.filter((i) => i.days <= REQUEST_DAYS)
  const upcoming = items.filter((i) => i.days > REQUEST_DAYS)

  function panel(kind: 'late' | 'new', list: Item[]) {
    const warn = kind === 'late'
    const title = warn ? t.popupLateTitle(new Set(list.map((i) => i.reservation.id)).size, list.length) : t.popupTitle(list.length)
    const Icon = warn ? AlertTriangle : BellRing
    return (
      <section
        role="alertdialog"
        aria-labelledby={`approval-popup-${kind}`}
        className={cn(
          'flex w-full flex-col overflow-hidden rounded-lg border-2 bg-card shadow-2xl',
          late.length && upcoming.length ? 'max-h-[42dvh]' : 'max-h-[70dvh]',
          warn ? 'border-destructive' : 'border-primary',
        )}
      >
        <header className={cn('flex items-start gap-2 px-4 py-3', warn ? 'bg-destructive text-white' : 'bg-primary text-primary-foreground')}>
          <Icon className="mt-0.5 size-5 shrink-0 animate-pulse motion-reduce:animate-none" aria-hidden="true" />
          <div className="min-w-0 flex-1">
            <h2 id={`approval-popup-${kind}`} className="text-sm font-bold">
              {title}
            </h2>
            <p className="text-xs opacity-90">{warn ? t.popupLateDesc : t.popupDesc}</p>
          </div>
        </header>
        <ul className="flex flex-col divide-y overflow-y-auto">
          {list.map((item) => {
            const { reservation: r, stay, hotel } = item
            const rates = stayRates(r, stay, hotel)
            const quote = stayQuote(r, stay.id)
            const deadline = confirmDeadline(r, stay.id)
            const days = daysToConfirm(r, stay.id)
            return (
              <li key={item.key} className={cn('flex flex-col gap-1 px-4 py-3 text-sm', warn && 'bg-destructive/5')}>
                <span className="text-xs text-muted-foreground">
                  <button
                    type="button"
                    onClick={() => onFind?.(r.groupName)}
                    title={t.popupFind}
                    className="font-semibold text-foreground underline decoration-dotted underline-offset-2 hover:text-primary"
                  >
                    {r.groupName}
                  </button> · {cityLabel(stay.city, lang)} ·{' '}
                  {formatShortDate(stay.checkIn, lang)} {nightsBetween(stay.checkIn, stay.checkOut)}
                  {t.nightsUnit}
                </span>
                {warn && (
                  <span className="w-fit rounded-sm bg-destructive px-1.5 py-0.5 text-[11px] font-bold text-white">
                    {t.popupLateDeparture(formatShortDate(departureOf(r), lang), item.days)}
                  </span>
                )}
                <span className="font-semibold">
                  {hotel.nameEs} <span className="font-mono text-xs text-warning-foreground">{hotel.stars}★</span>
                </span>
                <span className="flex flex-wrap items-center gap-x-2 font-mono text-xs tabular-nums">
                  {rates.single != null && (
                    <span className="inline-flex items-start gap-1">
                      S <Money amount={rates.single} currency={cityCurrency(stay.city)} lang={lang} />
                    </span>
                  )}
                  {rates.twin != null && (
                    <span className="inline-flex items-start gap-1">
                      T <Money amount={rates.twin} currency={cityCurrency(stay.city)} lang={lang} />
                    </span>
                  )}
                  {quote && <span className="font-sans font-semibold">{t.sq.depositShort(quote.deposit)}</span>}
                </span>
                {quote?.evidence && <EvidenceLinks files={recordFiles(quote.quote)} label={t.sq.viewMail} icon={Mail} className="text-xs" />}
                {deadline && days !== undefined && (
                  <span className={cn('text-xs font-semibold', days <= 1 ? 'text-destructive' : 'text-warning-foreground')}>
                    {t.confirmBy(formatShortDate(deadline.date, lang), days, deadline.auto)}
                  </span>
                )}
                <span className="mt-1 flex gap-2">
                  <Button size="sm" variant={warn ? 'destructive' : 'default'} disabled={busy} onClick={() => void approve([item])}>
                    <CheckCheck aria-hidden="true" />
                    {t.approveOne}
                  </Button>
                  <Button size="sm" variant="outline" disabled={busy} onClick={() => setRejecting(item)} className="text-destructive">
                    <XCircle aria-hidden="true" />
                    {t.rejectOne}
                  </Button>
                </span>
              </li>
            )
          })}
        </ul>
        {(list.length > 1 || permission === 'default') && (
          <footer className="flex flex-wrap gap-2 border-t bg-muted/40 px-4 py-2.5">
            {list.length > 1 && (
              <Button size="sm" variant={warn ? 'destructive' : 'default'} disabled={busy} onClick={() => void approve(list)}>
                <CheckCheck aria-hidden="true" />
                {t.approveAll(list.length)}
              </Button>
            )}
            {permission === 'default' && (
              <Button size="sm" variant="outline" onClick={async () => setPermission(await Notification.requestPermission())}>
                {t.popupEnableNotify}
              </Button>
            )}
          </footer>
        )}
      </section>
    )
  }

  return (
    <>
      {rejecting && (
        <Dialog open onOpenChange={(o) => !o && setRejecting(null)}>
          <DialogContent className="sm:max-w-md">
            <DialogHeader>
              <DialogTitle>{t.rejectTitle}</DialogTitle>
              <DialogDescription>{t.rejectDesc(cityLabel(rejecting.stay.city, lang), rejecting.hotel.nameEs)}</DialogDescription>
            </DialogHeader>
            <Label htmlFor="popup-reject-note" className="text-xs">
              {t.rejectNote}
            </Label>
            <Textarea id="popup-reject-note" value={note} onChange={(e) => setNote(e.target.value)} className="min-h-20 text-sm" />
            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={() => setRejecting(null)}>
                {t.cancel}
              </Button>
              <Button variant="destructive" disabled={!note.trim() || busy} onClick={() => void reject()}>
                {t.rejectSend}
              </Button>
            </div>
          </DialogContent>
        </Dialog>
      )}
      {lowered && waiting > 0 && (
        <button
          type="button"
          onClick={() => setLowered(false)}
          className={cn(
            'fixed right-4 bottom-4 z-40 flex items-center gap-2 rounded-full px-4 py-2.5 text-sm font-bold text-white shadow-2xl ring-4 hover:opacity-90',
            late.length ? 'bg-destructive ring-destructive/30' : 'bg-primary ring-primary/30',
          )}
        >
          <span className="relative flex size-3" aria-hidden="true">
            <span className="absolute inline-flex size-full animate-ping rounded-full bg-white opacity-75 motion-reduce:animate-none" />
            <span className="relative inline-flex size-3 rounded-full bg-white" />
          </span>
          {late.length ? <AlertTriangle className="size-4 animate-pulse motion-reduce:animate-none" aria-hidden="true" /> : <BellRing className="size-4 animate-pulse motion-reduce:animate-none" aria-hidden="true" />}
          {t.popupLowered(
            items.length,
            messages.filter((n) => !LEDGER_KINDS.has(n.kind)).length,
            late.length > 0,
            messages.filter((n) => LEDGER_KINDS.has(n.kind)).length,
          )}
          <ChevronUp className="size-4" aria-hidden="true" />
        </button>
      )}
      <div
        className={cn(
          'fixed right-4 bottom-4 left-4 z-40 flex flex-col items-end gap-2 sm:left-auto sm:w-[400px]',
          lowered && 'hidden',
        )}
      >
        {waiting > 0 && (
          <button
            type="button"
            onClick={() => setLowered(true)}
            title={t.popupLowerHint}
            className="flex items-center gap-1 rounded-full border bg-card px-3 py-1 text-xs font-semibold text-muted-foreground shadow-md hover:text-foreground"
          >
            <ChevronDown className="size-3.5" aria-hidden="true" />
            {t.popupLower}
          </button>
        )}
        {late.length > 0 && panel('late', late)}
        {upcoming.length > 0 && panel('new', upcoming)}
        {/* Messages from operations and hotels they reopened (the hotel chat). */}
        <AgencyDecisionPopup embedded />
      </div>
    </>
  )
}
