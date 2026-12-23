'use client'

import { useState } from 'react'
import { ArrowRightLeft, BellRing, ChevronDown, Copy, Mail, TrendingDown, TrendingUp } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { formatShortDate, getStays } from '@/lib/format'
import { hotelCurrency } from '@/lib/currency'
import { useMoneyText } from '@/components/money'
import { cityLabel } from '@/lib/i18n'
import { useApp } from '@/lib/store'
import { cn } from '@/lib/utils'
import { findTransferCandidates, stayRates, type TransferCandidate } from '@/lib/transfer'
import type { Hotel, Reservation } from '@/lib/types'
import { OutlookButton } from '@/components/outlook-button'
import { buildCancellationEmail, buildTransferEmail, groupStaysByHotel, useAgencyRef, type HotelGroup } from './spanish-email-dialog'
import { HandleGuard } from './assignee'
import { ReleaseWarning } from './hotel-terms'
import { hotelMailRecipients } from '@/lib/hotel-managed'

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

async function copyEmail(email: { subject: string; body: string }, ok: string, fail: string) {
  try {
    await navigator.clipboard.writeText(`${email.subject}\n\n${email.body}`)
    toast.success(ok)
  } catch {
    toast.error(fail)
  }
}

/** Other groups in the same city on the same dates that could take over this hotel's block. */
function TransferCandidates({
  source,
  group,
  transferredTo,
  onTransfer,
  onMarkTransferred,
  onOpenConfirmed,
}: {
  source: Reservation
  group: HotelGroup
  transferredTo?: string
  onTransfer: (c: TransferCandidate) => void
  onMarkTransferred: (c: TransferCandidate) => void
  onOpenConfirmed: (r: Reservation) => void
}) {
  const { t, lang, reservations, hotelById, agencyName } = useApp()
  const agencyRef = useAgencyRef()
  const [open, setOpen] = useState(true)
  const hotel = group.hotel!
  // The same city on both sides of a transfer, so one currency.
  const cur = hotelCurrency(hotel)
  const money = useMoneyText()
  const candidates = findTransferCandidates(source, hotel, group.stays, reservations, hotelById)
  const active = candidates.filter((c) => c.kind !== 'confirmed')
  const confirmed = candidates.filter((c) => c.kind === 'confirmed')
  const blockRates = stayRates(source, group.stays[0].id)
  const rateText = (['single', 'twin', 'triple'] as const)
    .filter((k) => blockRates[k] != null)
    .map((k) => `${k === 'single' ? 'S' : k === 'twin' ? 'T' : 'Tr'} ${money(blockRates[k], cur, lang)}`)
    .join(' · ')

  const row = (c: TransferCandidate) => {
    const email = buildTransferEmail(source, group, c.reservation, c.stay, c.unusedNights, agencyRef(c.reservation.agencyId).billing)
    const recipients = hotelMailRecipients(hotel)
    const done = transferredTo === c.reservation.id
    return (
      <li key={`${c.reservation.id}-${c.stay.id}`} className={cn('flex flex-col gap-1.5 rounded-md border bg-card p-2.5', done && 'border-success/50 bg-success/5')}>
        <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
          <span className="font-mono text-xs text-muted-foreground">{c.reservation.id}</span>
          <span className="text-sm font-semibold">{c.reservation.groupName}</span>
          <span className="text-xs text-muted-foreground">{agencyName(c.reservation.agencyId)}</span>
          <span
            className={cn(
              'rounded-sm px-1.5 py-px text-[10px] font-semibold',
              c.kind === 'confirmed' ? 'bg-primary text-primary-foreground' : c.kind === 'open' ? 'bg-success/15 text-success' : 'bg-warning/25 text-warning-foreground',
            )}
          >
            {t[`transferKind_${c.kind}`]}
          </span>
        </div>
        <div className="flex flex-wrap gap-1.5 text-[11px]">
          <span className={cn('rounded-sm px-1.5 py-0.5', c.fullOverlap ? 'bg-success/10 text-success' : 'bg-warning/20 text-warning-foreground')}>
            {formatShortDate(c.stay.checkIn, lang)}–{formatShortDate(c.stay.checkOut, lang)} ·{' '}
            {c.fullOverlap ? t.transferDatesFull : t.transferDatesPartial.replace('{n}', String(c.overlapNights.length))}
          </span>
          <span className={cn('rounded-sm px-1.5 py-0.5', c.roomShortfall.length ? 'bg-destructive/10 text-destructive' : 'bg-success/10 text-success')}>
            {t.transferRooms}: {c.roomsNeeded}/{c.roomsFreed}
            {c.roomShortfall.length > 0 && ` (${c.roomShortfall.map((x) => `${x.type} +${x.need - x.have}`).join(', ')})`}
          </span>
          <span className={cn('rounded-sm px-1.5 py-0.5', c.starsOk ? 'bg-success/10 text-success' : 'bg-destructive/10 text-destructive')}>
            {t.importGrade} {c.stay.stars}★ → {hotel.stars}★
          </span>
          {c.conditionsMet.map((k) => (
            <span key={k} className="rounded-sm bg-brand/15 px-1.5 py-0.5 font-semibold text-brand">
              {t.transferMeetsCondition} {k === 'parador' ? t.paradorLabel : '5★'}
            </span>
          ))}
        </div>
        <p className="text-[11px] text-muted-foreground">
          {c.currentHotel ? `${t.transferCurrentHotel}: ${c.currentHotel.nameEs}` : t.transferNoHotel}
          {c.costAtBlock != null && ` · ${t.transferAtBlock} ${money(c.costAtBlock, cur, lang)}${t.perNight}`}
          {c.costCurrent != null && ` · ${t.transferAtCurrent} ${money(c.costCurrent, cur, lang)}${t.perNight}`}
        </p>
        {c.savingPerNight != null && c.savingPerNight !== 0 && (
          <p className={cn('flex items-center gap-1 text-xs font-semibold', c.savingPerNight > 0 ? 'text-success' : 'text-destructive')}>
            {c.savingPerNight > 0 ? <TrendingDown className="size-3.5" aria-hidden="true" /> : <TrendingUp className="size-3.5" aria-hidden="true" />}
            {(c.savingPerNight > 0 ? t.transferCheaper : t.transferPricier)
              .replace('{n}', money(Math.abs(c.savingPerNight), cur, lang))
              .replace('{total}', money(Math.abs(c.savingPerNight) * c.overlapNights.length, cur, lang))}
          </p>
        )}
        {c.unusedNights.length > 0 && (
          <p className="text-[11px] text-warning-foreground">
            {t.transferUnused}: {c.unusedNights.map((d) => formatShortDate(d, lang)).join(', ')}
          </p>
        )}
        <div className="flex flex-wrap gap-1">
          {done ? (
            <span className="text-xs font-semibold text-success">✓ {t.transferDone}</span>
          ) : c.kind === 'confirmed' && c.alreadyAtHotel ? (
            <Button size="xs" onClick={() => onMarkTransferred(c)}>
              <ArrowRightLeft aria-hidden="true" />
              {t.transferMarkDone}
            </Button>
          ) : c.kind === 'confirmed' ? (
            <Button size="xs" variant="outline" onClick={() => onOpenConfirmed(c.reservation)}>
              <ArrowRightLeft aria-hidden="true" />
              {t.transferOpenConfirmed}
            </Button>
          ) : (
            <Button size="xs" onClick={() => onTransfer(c)}>
              <ArrowRightLeft aria-hidden="true" />
              {t.transferDo}
            </Button>
          )}
          <OutlookButton size="xs" variant="outline" hotel={hotel} draft={{ to: recipients, ...email }}>
            <Mail aria-hidden="true" />
            {t.transferEmail}
          </OutlookButton>
          <Button size="xs" variant="ghost" onClick={() => copyEmail(email, t.copied, t.copyFailed)}>
            <Copy aria-hidden="true" />
            {t.copy}
          </Button>
        </div>
      </li>
    )
  }

  return (
    <div className="flex flex-col gap-1.5 rounded-md border border-dashed border-primary/40 bg-secondary/30 p-2">
      <button type="button" onClick={() => setOpen((v) => !v)} aria-expanded={open} className="flex items-center gap-1.5 text-left text-xs font-semibold">
        <ArrowRightLeft className="size-3.5 text-primary" aria-hidden="true" />
        {t.transferTitle} ({active.length + confirmed.length})
        {rateText && <span className="font-normal text-muted-foreground">· {t.transferBlockRates}: {rateText}</span>}
        <ChevronDown className={cn('ml-auto size-3.5 transition-transform', open && 'rotate-180')} aria-hidden="true" />
      </button>
      {open &&
        (candidates.length === 0 ? (
          <p className="text-xs text-muted-foreground">{t.transferNone}</p>
        ) : (
          <>
            {active.length > 0 && (
              <>
                <p className="mt-1 text-[11px] font-semibold text-muted-foreground">{t.transferActiveGroup}</p>
                <ul className="flex flex-col gap-1.5">{active.map(row)}</ul>
              </>
            )}
            {confirmed.length > 0 && (
              <>
                <p className="mt-1 text-[11px] font-semibold text-muted-foreground">{t.transferConfirmedGroup}</p>
                <ul className="flex flex-col gap-1.5">{confirmed.map(row)}</ul>
              </>
            )}
          </>
        ))}
    </div>
  )
}

export function CancelRequestDialog({
  reservationId,
  onClose,
  onOpenConfirmed,
}: {
  reservationId: string
  onClose: () => void
  /** Opens the confirmation editor of another (confirmed) booking to switch its hotel. */
  onOpenConfirmed: (r: Reservation) => void
}) {
  const { t, lang, reservations, hotelById, updateReservation } = useApp()
  const agencyRef = useAgencyRef()
  const r = reservations.find((x) => x.id === reservationId)
  const [rejecting, setRejecting] = useState(false)
  const [rejectReason, setRejectReason] = useState('')
  if (!r || !r.cancelRequest) return null
  const request = r.cancelRequest
  const groups = contactedHotelGroups(r, hotelById)
  const notified = request.hotelNotified ?? {}
  const transferred = request.transferred ?? {}
  const allNotified = groups.every((g) => notified[g.key] || transferred[g.key])

  function markTransferred(g: HotelGroup, c: TransferCandidate) {
    updateReservation(r!.id, {
      cancelRequest: {
        ...request,
        transferred: { ...transferred, [g.key]: { reservationId: c.reservation.id, stayId: c.stay.id, at: new Date().toISOString() } },
      },
    })
    toast.success(t.transferDoneToast, { description: `${g.hotel!.nameEs} → ${c.reservation.id}` })
  }

  function transfer(g: HotelGroup, c: TransferCandidate) {
    const target = c.reservation
    const stays = getStays(target).map((s) => (s.id === c.stay.id ? { ...s, hotelId: g.hotel!.id } : s))
    const current = target.negotiation?.[c.stay.id] ?? { steps: [] }
    const hasRates = current.rate != null || Object.values(current.rates ?? {}).some((v) => v != null)
    const note = `${t.transferNote.replace('{id}', r!.id)}${current.note ? `\n${current.note}` : ''}`
    updateReservation(target.id, {
      stays,
      hotelId: stays[0].hotelId,
      negotiation: {
        ...target.negotiation,
        [c.stay.id]: { ...current, note, ...(hasRates ? {} : { rates: stayRates(r!, g.stays[0].id), rate: undefined }) },
      },
    })
    updateReservation(r!.id, {
      cancelRequest: {
        ...request,
        transferred: { ...transferred, [g.key]: { reservationId: target.id, stayId: c.stay.id, at: new Date().toISOString() } },
      },
    })
    toast.success(t.transferDoneToast, { description: `${g.hotel!.nameEs} → ${target.id}` })
  }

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
        <HandleGuard reservation={r}>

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
                const email = buildCancellationEmail(r, g, agencyRef(r.agencyId).billing)
                const recipients = hotelMailRecipients(g.hotel)
                            const done = Boolean(notified[g.key])
                return (
                  <li
                    key={g.key}
                    className={cn('flex flex-col gap-2 rounded-md border p-3', done ? 'border-success/40 bg-success/5' : 'border-destructive/40')}
                  >
                    <ReleaseWarning hotel={g.hotel} checkIn={g.stays[0].checkIn} terms={r.negotiation?.[g.stays[0].id]?.release} />
                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                      <p className="text-sm font-semibold">
                        {g.hotel?.nameEs}
                        <span className="ml-1.5 text-xs font-normal text-muted-foreground">
                          {cityLabel(g.stays[0].city, lang)} · {g.stays.map((s) => `${formatShortDate(s.checkIn, lang)}–${formatShortDate(s.checkOut, lang)}`).join(', ')}
                        </span>
                      </p>
                      <div className="flex gap-1">
                        <OutlookButton size="xs" variant="outline" hotel={g.hotel} draft={{ to: recipients, ...email }}>
                          <Mail aria-hidden="true" />
                          {t.cancelOpenEmail}
                        </OutlookButton>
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
                    {transferred[g.key] && (
                      <p className="text-xs font-semibold text-success">
                        ✓ {t.transferDone}: {transferred[g.key].reservationId}
                      </p>
                    )}
                    <TransferCandidates
                      source={r}
                      group={g}
                      transferredTo={transferred[g.key]?.reservationId}
                      onTransfer={(c) => transfer(g, c)}
                      onMarkTransferred={(c) => markTransferred(g, c)}
                      onOpenConfirmed={onOpenConfirmed}
                    />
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
      </HandleGuard>
      </DialogContent>
    </Dialog>
  )
}
