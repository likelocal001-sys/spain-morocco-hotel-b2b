'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { BellRing, CheckCheck, ChevronDown, Mail, XCircle } from 'lucide-react'
import { toast } from 'sonner'
import { EvidenceLinks } from '@/components/evidence-links'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { formatEUR, formatShortDate, nightsBetween } from '@/lib/format'
import { confirmDeadline, daysToConfirm, quoteKey, recordFiles, stayRates, staysToApprove } from '@/lib/hotel-approval'
import { cityLabel } from '@/lib/i18n'
import { stayQuote } from '@/lib/stay-quote'
import { useApp } from '@/lib/store'
import { cn } from '@/lib/utils'
import type { Hotel, Reservation, Stay } from '@/lib/types'

const SEEN_KEY = 'approval-popup-seen'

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

type Item = { reservation: Reservation; stay: Stay; hotel: Hotel; key: string }

/**
 * Fixed at the bottom right of the agency's window while any booked hotel waits for its confirmation: the
 * hotel, its rates and deposit, the capture of the hotel's email and the date to answer by, with confirm and
 * turn-down buttons. It can be folded to a small button but stays until every hotel is answered. A new hotel
 * also raises a Windows notification that stays on screen until clicked (when the agency allowed them).
 */
export function ApprovalPopup() {
  const { t, lang, reservations, currentAgencyId, hotelById, approveHotels, rejectHotel } = useApp()
  const items = useMemo<Item[]>(
    () =>
      reservations
        .filter((r) => r.agencyId === currentAgencyId)
        .flatMap((r) =>
          staysToApprove(r, hotelById).flatMap((stay) => {
            const hotel = hotelById(stay.hotelId)
            if (!hotel) return []
            return [{ reservation: r, stay, hotel, key: `${r.id}:${stay.id}:${quoteKey(r.negotiation?.[stay.id]?.quote) ?? ''}` }]
          }),
        )
        .sort((a, b) => a.stay.checkIn.localeCompare(b.stay.checkIn)),
    [reservations, currentAgencyId, hotelById],
  )
  const [folded, setFolded] = useState(false)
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
    setFolded(false)
    if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
      const first = fresh[0]
      const n = new Notification(`Hotel Like Local · ${t.popupTitle(items.length)}`, {
        body: fresh
          .slice(0, 3)
          .map((i) => `${i.reservation.groupName} · ${cityLabel(i.stay.city, lang)} · ${i.hotel.nameEs}`)
          .join('\n'),
        tag: `approval-${first.key}`,
        requireInteraction: true,
      })
      n.onclick = () => {
        window.focus()
        setFolded(false)
        n.close()
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [keys])

  if (!items.length) return null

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
      {folded ? (
        <button
          type="button"
          onClick={() => setFolded(false)}
          className="fixed right-4 bottom-4 z-40 flex items-center gap-2 rounded-full bg-primary px-4 py-2.5 text-sm font-bold text-primary-foreground shadow-lg hover:bg-primary/90"
        >
          <BellRing className="size-4 animate-pulse motion-reduce:animate-none" aria-hidden="true" />
          {t.popupTitle(items.length)}
        </button>
      ) : (
        <section
          role="alertdialog"
          aria-labelledby="approval-popup-title"
          className="fixed right-4 bottom-4 left-4 z-40 flex max-h-[70dvh] flex-col overflow-hidden rounded-lg border-2 border-primary bg-card shadow-2xl sm:left-auto sm:w-[400px]"
        >
          <header className="flex items-start gap-2 bg-primary px-4 py-3 text-primary-foreground">
            <BellRing className="mt-0.5 size-5 shrink-0 animate-pulse motion-reduce:animate-none" aria-hidden="true" />
            <div className="min-w-0 flex-1">
              <h2 id="approval-popup-title" className="text-sm font-bold">
                {t.popupTitle(items.length)}
              </h2>
              <p className="text-xs text-primary-foreground/85">{t.popupDesc}</p>
            </div>
            <button
              type="button"
              onClick={() => setFolded(true)}
              aria-label={t.popupFold}
              title={t.popupFold}
              className="rounded-sm p-1 hover:bg-primary-foreground/15"
            >
              <ChevronDown className="size-4" aria-hidden="true" />
            </button>
          </header>
          <ul className="flex flex-col divide-y overflow-y-auto">
            {items.map((item) => {
              const { reservation: r, stay, hotel } = item
              const rates = stayRates(r, stay, hotel)
              const quote = stayQuote(r, stay.id)
              const deadline = confirmDeadline(r, stay.id)
              const days = daysToConfirm(r, stay.id)
              return (
                <li key={item.key} className="flex flex-col gap-1 px-4 py-3 text-sm">
                  <span className="text-xs text-muted-foreground">
                    <span className="font-semibold text-foreground">{r.groupName}</span> · {cityLabel(stay.city, lang)} ·{' '}
                    {formatShortDate(stay.checkIn, lang)} {nightsBetween(stay.checkIn, stay.checkOut)}
                    {t.nightsUnit}
                  </span>
                  <span className="font-semibold">
                    {hotel.nameEs} <span className="font-mono text-xs text-warning-foreground">{hotel.stars}★</span>
                  </span>
                  <span className="flex flex-wrap items-center gap-x-2 font-mono text-xs tabular-nums">
                    {rates.single != null && <span>S {formatEUR(rates.single, lang)}</span>}
                    {rates.twin != null && <span>T {formatEUR(rates.twin, lang)}</span>}
                    {quote && <span className="font-sans font-semibold">{t.sq.depositShort(quote.deposit)}</span>}
                  </span>
                  {quote?.evidence && (
                    <EvidenceLinks files={recordFiles(quote.quote)} label={t.sq.viewMail} icon={Mail} className="text-xs" />
                  )}
                  {deadline && days !== undefined && (
                    <span className={cn('text-xs font-semibold', days <= 1 ? 'text-destructive' : 'text-warning-foreground')}>
                      {t.confirmBy(formatShortDate(deadline.date, lang), days, deadline.auto)}
                    </span>
                  )}
                  <span className="mt-1 flex gap-2">
                    <Button size="sm" disabled={busy} onClick={() => void approve([item])}>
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
          {(items.length > 1 || permission === 'default') && (
            <footer className="flex flex-wrap gap-2 border-t bg-muted/40 px-4 py-2.5">
              {items.length > 1 && (
                <Button size="sm" disabled={busy} onClick={() => void approve(items)}>
                  <CheckCheck aria-hidden="true" />
                  {t.approveAll(items.length)}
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
      )}
    </>
  )
}
