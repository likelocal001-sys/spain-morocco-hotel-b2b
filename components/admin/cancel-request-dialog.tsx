'use client'

import { useState } from 'react'
import { BellRing, Copy, Mail } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { formatShortDate, getStays } from '@/lib/format'
import { cityLabel } from '@/lib/i18n'
import { useApp } from '@/lib/store'
import { cn } from '@/lib/utils'
import type { Hotel, Reservation } from '@/lib/types'
import { buildCancellationEmail, groupStaysByHotel } from './spanish-email-dialog'

export function hasOpenCancelRequest(r: Reservation) {
  return r.status !== 'cancelled' && r.cancelRequest?.status === 'open'
}

/** Hotels the team has already been in touch with for this booking (any negotiation step or email sent). */
export function contactedHotelGroups(r: Reservation, hotelById: (id?: string) => Hotel | undefined) {
  return groupStaysByHotel(getStays(r), hotelById).filter(
    (g) =>
      g.hotel &&
      g.stays.some((s) => {
        const n = r.negotiation?.[s.id]
        return Boolean(n?.emailSentAt || n?.steps?.length || n?.amount || n?.rates)
      }),
  )
}

/** Flashing pipeline badge for an open cancel request. */
export function CancelRequestBadge({ reservation, onClick }: { reservation: Reservation; onClick: () => void }) {
  const { t, lang } = useApp()
  if (!hasOpenCancelRequest(reservation)) return null
  return (
    <button
      type="button"
      onClick={onClick}
      className="mt-1 flex w-fit animate-pulse items-center gap-1 rounded-sm bg-destructive px-2 py-0.5 text-[11px] font-bold text-white focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none motion-reduce:animate-none"
    >
      <BellRing className="size-3" aria-hidden="true" />
      {t.cancelRequested} · {formatShortDate(reservation.cancelRequest!.requestedAt.slice(0, 10), lang)}
    </button>
  )
}

export function CancelRequestDialog({ reservationId, onClose }: { reservationId: string; onClose: () => void }) {
  const { t, lang, reservations, hotelById, updateReservation } = useApp()
  const r = reservations.find((x) => x.id === reservationId)
  const [rejecting, setRejecting] = useState(false)
  const [rejectReason, setRejectReason] = useState('')
  if (!r || !r.cancelRequest) return null
  const request = r.cancelRequest
  const groups = contactedHotelGroups(r, hotelById)
  const notified = request.hotelNotified ?? {}
  const allNotified = groups.every((g) => notified[g.key])

  function setNotified(key: string, on: boolean) {
    const next = { ...notified }
    if (on) next[key] = new Date().toISOString()
    else delete next[key]
    updateReservation(r!.id, { cancelRequest: { ...request, hotelNotified: next } })
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-destructive">
            <BellRing className="size-5" aria-hidden="true" />
            {t.cancelRequestTitle}
          </DialogTitle>
          <DialogDescription>
            <span className="font-mono">{r.id}</span> · {r.groupName}
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-col gap-1 rounded-md border-2 border-destructive/40 bg-destructive/[0.05] px-3 py-2.5 text-sm">
          <p>
            <span className="text-muted-foreground">{t.cancelRequestedAt}: </span>
            {new Date(request.requestedAt).toLocaleString(lang === 'ko' ? 'ko-KR' : 'es-ES')}
          </p>
          <p>
            <span className="text-muted-foreground">{t.cancelReason}: </span>
            {request.reason?.trim() || '—'}
          </p>
        </div>

        <section className="flex flex-col gap-2">
          <h3 className="text-sm font-semibold">
            {t.cancelContactedHotels} ({groups.length})
          </h3>
          {groups.length === 0 ? (
            <p className="rounded-md bg-muted px-3 py-2 text-sm text-muted-foreground">{t.cancelNoHotelContacted}</p>
          ) : (
            <ul className="flex flex-col gap-2">
              {groups.map((g) => {
                const email = buildCancellationEmail(r, g)
                const recipients = (g.hotel?.contacts ?? []).map((c) => c.email).filter(Boolean)
                const mailto = `mailto:${recipients.join(',')}?subject=${encodeURIComponent(email.subject)}&body=${encodeURIComponent(email.body)}`
                const done = Boolean(notified[g.key])
                return (
                  <li
                    key={g.key}
                    className={cn('flex flex-col gap-2 rounded-md border p-3', done ? 'border-success/40 bg-success/5' : 'border-destructive/40')}
                  >
                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                      <p className="text-sm font-semibold">
                        {g.hotel?.nameEs}
                        <span className="ml-1.5 text-xs font-normal text-muted-foreground">
                          {cityLabel(g.stays[0].city, lang)} · {g.stays.map((s) => `${formatShortDate(s.checkIn, lang)}–${formatShortDate(s.checkOut, lang)}`).join(', ')}
                        </span>
                      </p>
                      <div className="flex gap-1">
                        <Button size="xs" variant="outline" nativeButton={false} render={<a href={mailto} />}>
                          <Mail aria-hidden="true" />
                          {t.cancelOpenEmail}
                        </Button>
                        <Button
                          size="xs"
                          variant="ghost"
                          onClick={async () => {
                            try {
                              await navigator.clipboard.writeText(`${email.subject}\n\n${email.body}`)
                              toast.success(t.copied)
                            } catch {
                              toast.error(t.copyFailed)
                            }
                          }}
                        >
                          <Copy aria-hidden="true" />
                          {t.copy}
                        </Button>
                      </div>
                    </div>
                    <Label className="flex items-center gap-2 text-sm font-normal">
                      <Checkbox checked={done} onCheckedChange={(on) => setNotified(g.key, Boolean(on))} />
                      {t.cancelEmailSent}
                      {done && (
                        <span className="text-xs text-muted-foreground">
                          · {formatShortDate(notified[g.key].slice(0, 10), lang)}
                        </span>
                      )}
                    </Label>
                  </li>
                )
              })}
            </ul>
          )}
        </section>

        {rejecting && (
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="reject-reason">{t.cancelRejectReason}</Label>
            <Textarea
              id="reject-reason"
              rows={2}
              value={rejectReason}
              onChange={(e) => setRejectReason(e.target.value)}
              placeholder={t.cancelRejectReasonPh}
            />
          </div>
        )}

        {!allNotified && <p className="text-xs font-medium text-destructive">{t.cancelNotifyAllFirst}</p>}

        <div className="-mx-4 -mb-4 flex flex-col-reverse gap-2 border-t bg-muted/50 p-4 sm:flex-row sm:justify-end">
          {rejecting ? (
            <>
              <Button variant="outline" onClick={() => setRejecting(false)}>
                {t.goBack}
              </Button>
              <Button
                variant="outline"
                disabled={!rejectReason.trim()}
                onClick={() => {
                  updateReservation(r.id, {
                    cancelRequest: { ...request, status: 'rejected', rejectedAt: new Date().toISOString(), rejectReason: rejectReason.trim() },
                  })
                  toast(t.cancelRejectedToast, { description: r.id })
                  onClose()
                }}
              >
                {t.cancelRejectConfirm}
              </Button>
            </>
          ) : (
            <>
              <Button variant="outline" onClick={() => setRejecting(true)}>
                {t.cancelReject}
              </Button>
              <Button
                variant="destructive"
                disabled={!allNotified}
                onClick={() => {
                  updateReservation(r.id, {
                    status: 'cancelled',
                    cancelledAt: new Date().toISOString(),
                    cancelledBy: 'agency',
                  })
                  toast(t.cancelledToast, { description: `${r.id} · ${r.groupName}` })
                  onClose()
                }}
              >
                {t.cancelConfirmRequest}
              </Button>
            </>
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}
