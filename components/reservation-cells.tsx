'use client'

import { useState } from 'react'
import { HotelInfoDialog } from '@/components/hotel-info-dialog'
import { HotelTalkButton } from '@/components/hotel-talk'
import { HotelMapButton, RouteLink } from '@/components/hotel-map'
import { RequestTagChips } from '@/components/stay-request-tags'
import { FlightLine, LegIcon, TransportIcon, useModeLabel } from '@/components/transport'
import { AlertTriangle, CheckCheck, CheckCircle2, Clock, Mail, Square, XCircle } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { toast } from 'sonner'
import { confirmSchedule } from '@/lib/confirm-mail'
import { approvalState, confirmDeadline, confirmedHotelsTotal, daysToConfirm, hotelBooked, recordFiles, stayRates, staysToApprove } from '@/lib/hotel-approval'
import { EvidenceLinks } from '@/components/evidence-links'
import { cityLabel } from '@/lib/i18n'
import { cityCurrency, eurGuide, formatMoney, moneyText, toEUR } from '@/lib/currency'
import { useFx, useMoneyText } from '@/components/money'
import { stayQuote } from '@/lib/stay-quote'
import {
  type DeadlineLevel,
  formatDate,
  formatShortDate,
  getDeadline,
  getStays,
  isBlockSecured,
  nightsBetween,
  totalRooms,
} from '@/lib/format'
import { useApp } from '@/lib/store'
import { stayLegs, tripFlights } from '@/lib/transport'
import { cn } from '@/lib/utils'
import type { Hotel, Reservation, ReservationStatus, RoomSource, Stay } from '@/lib/types'
import { buildRoomUpdate, hasOpenRoomChange } from '@/lib/room-change'
import { hotelHeldRooms, roomsShort, ruleDrift } from '@/lib/room-rule'

const STATUS_STYLES: Record<ReservationStatus, string> = {
  pending: 'border-border text-muted-foreground',
  in_progress: 'border-brand/40 text-brand',
  confirmed: 'border-success/40 text-success',
  cancelled: 'border-transparent text-muted-foreground line-through decoration-destructive/50',
}

export function StatusBadge({ status }: { status: ReservationStatus }) {
  const { t } = useApp()
  return (
    <span
      className={cn(
        'inline-flex h-6 items-center gap-1.5 rounded-sm border bg-card px-2 text-xs font-medium whitespace-nowrap',
        STATUS_STYLES[status],
      )}
    >
      <span
        aria-hidden="true"
        className="size-1.5 bg-current"
      />
      {t[`status_${status}`]}
    </span>
  )
}

export function DeadlineBadge({ reservation }: { reservation: Reservation }) {
  const { level, days } = getDeadline(reservation)
  return <DeadlineChip level={level} days={days} />
}

export function DeadlineChip({ level, days }: { level: DeadlineLevel; days?: number }) {
  const { t } = useApp()
  if (level === 'none') return null
  if (level === 'paid') {
    return (
      <span className="inline-flex h-5 items-center gap-1 rounded px-1.5 text-[11px] font-semibold text-success">
        <CheckCircle2 className="size-3" aria-hidden="true" />
        {t.paid}
      </span>
    )
  }

  const label = level === 'expired' ? t.expired : days === 0 ? 'D-Day' : `D-${days}`
  return (
    <span
      className={cn(
        'inline-flex h-5 items-center gap-1 rounded px-1.5 font-mono text-[11px] font-bold whitespace-nowrap',
        level === 'ok' && 'bg-muted text-muted-foreground',
        level === 'warn' && 'animate-deadline bg-warning text-warning-foreground',
        (level === 'critical' || level === 'expired') && 'animate-deadline bg-destructive text-white',
      )}
    >
      {level === 'ok' ? (
        <Clock className="size-3" aria-hidden="true" />
      ) : (
        <AlertTriangle className="size-3" aria-hidden="true" />
      )}
      {label}
    </span>
  )
}

export function DeadlineCell({ reservation }: { reservation: Reservation }) {
  const { t, lang, hotelById } = useApp()
  const deadline = getDeadline(reservation)
  if (deadline.level === 'none' || !deadline.limit) {
    return <span className="text-xs text-muted-foreground">{reservation.status === 'cancelled' ? '—' : t.undecided}</span>
  }
  const { role } = useApp()
  // Agencies see a hotel's name only once it is booked.
  const nextHotel = deadline.next && (role !== 'client' || hotelBooked(reservation, deadline.next.stay)) ? hotelById(deadline.next.stay.hotelId) : undefined
  return (
    <div className="flex flex-col items-start gap-1">
      <span className="font-mono text-xs tabular-nums">{formatDate(deadline.limit, lang)}</span>
      <DeadlineChip level={deadline.level} days={deadline.days} />
      {deadline.total > 1 && deadline.unpaid > 0 && (
        <span className="max-w-[150px] truncate text-[11px] text-muted-foreground">
          {nextHotel ? nextHotel.nameEs : deadline.next && cityLabel(deadline.next.stay.city, lang)} ·{' '}
          <span className="font-medium text-foreground">
            {t.unpaidHotels} {deadline.unpaid}/{deadline.total}
          </span>
        </span>
      )}
    </div>
  )
}

export function StayCell({ reservation }: { reservation: Reservation }) {
  const { t, lang } = useApp()
  return (
    <div className="flex flex-col">
      <span className="font-mono text-xs whitespace-nowrap tabular-nums">
        {formatShortDate(reservation.checkIn, lang)} → {formatShortDate(reservation.checkOut, lang)}
      </span>
      <span className="text-[11px] text-muted-foreground">
        {nightsBetween(reservation.checkIn, reservation.checkOut)}
        {t.nightsUnit} · {reservation.checkIn.slice(0, 4)}
      </span>
    </div>
  )
}

export function HotelCell({
  reservation,
  showRequests = false,
  showBooked = false,
  editTransport = false,
}: {
  reservation: Reservation
  showRequests?: boolean
  /** Mark the hotels whose booking is confirmed (block secured). */
  showBooked?: boolean
  /** Operations can change how the group reaches each city. */
  editTransport?: boolean
}) {
  const { t, lang, hotelById, role, approveHotels, rejectHotel } = useApp()
  const money = useMoneyText()
  const agency = role === 'client'
  const modeLabel = useModeLabel()
  const [approving, setApproving] = useState(false)
  const toApprove = agency ? staysToApprove(reservation, hotelById) : []
  async function approve(stayIds: string[]) {
    setApproving(true)
    const ok = await approveHotels(reservation.id, stayIds)
    setApproving(false)
    if (ok) toast.success(t.approveDone(stayIds.length))
  }
  const [rejecting, setRejecting] = useState<{ stay: Stay; hotel: Hotel } | null>(null)
  const [rejectNote, setRejectNote] = useState('')
  async function reject() {
    if (!rejecting || !rejectNote.trim()) return
    setApproving(true)
    const ok = await rejectHotel(reservation.id, rejecting.stay.id, rejectNote.trim())
    setApproving(false)
    if (ok) {
      toast.success(t.rejectDone)
      setRejecting(null)
      setRejectNote('')
    }
  }
  const stays = getStays(reservation)
  const legs = stayLegs(reservation)
  const { arrival, departure } = tripFlights(reservation)
  const [info, setInfo] = useState<{ hotel: Hotel; booked: boolean } | null>(null)
  const booked = (stayId: string, hotel?: Hotel) =>
    Boolean(hotel) && (reservation.status === 'confirmed' || isBlockSecured(reservation, stayId))
  const bookedCount = stays.filter((s) => booked(s.id, hotelById(s.hotelId))).length
  return (
    <ul className="flex min-w-0 flex-col gap-0.5">
      {info && (
        <HotelInfoDialog hotel={info.hotel} booked={info.booked} agencyId={reservation.agencyId} reservation={reservation} onClose={() => setInfo(null)} />
      )}
      {rejecting && (
        <Dialog open onOpenChange={(o) => !o && setRejecting(null)}>
          <DialogContent className="sm:max-w-md">
            <DialogHeader>
              <DialogTitle>{t.rejectTitle}</DialogTitle>
              <DialogDescription>{t.rejectDesc(cityLabel(rejecting.stay.city, lang), rejecting.hotel.nameEs)}</DialogDescription>
            </DialogHeader>
            <Label htmlFor="reject-note" className="text-xs">
              {t.rejectNote}
            </Label>
            <Textarea id="reject-note" value={rejectNote} onChange={(e) => setRejectNote(e.target.value)} className="min-h-20 text-sm" />
            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={() => setRejecting(null)}>
                {t.cancel}
              </Button>
              <Button variant="destructive" disabled={!rejectNote.trim() || approving} onClick={() => void reject()}>
                {t.rejectSend}
              </Button>
            </div>
          </DialogContent>
        </Dialog>
      )}
      {showBooked && reservation.status !== 'cancelled' && (
        <li
          className={cn(
            'w-fit rounded-sm px-1.5 py-0.5 font-mono text-[10px] font-semibold tabular-nums',
            bookedCount === stays.length ? 'bg-success/15 text-success' : bookedCount ? 'bg-success/10 text-success' : 'bg-muted text-muted-foreground',
          )}
        >
          {t.hotelBookedCount.replace('{n}', String(bookedCount)).replace('{total}', String(stays.length))}
        </li>
      )}
      <ScheduleLine reservation={reservation} agency={agency} />
      <li>
        <HotelTalkButton reservation={reservation} />
      </li>
      {toApprove.length > 1 && (
        <li>
          <button
            type="button"
            disabled={approving}
            onClick={() => approve(toApprove.map((s) => s.id))}
            className="my-0.5 flex w-fit items-center gap-1 rounded-sm bg-primary px-2 py-0.5 text-[11px] font-bold text-primary-foreground hover:bg-primary/90 disabled:opacity-50"
          >
            <CheckCheck className="size-3.5" aria-hidden="true" />
            {t.approveAll(toApprove.length)}
          </button>
        </li>
      )}
      {arrival && <FlightLine flight={arrival} kind="arrival" />}
      {stays.map((stay, index) => {
        const assigned = hotelById(stay.hotelId)
        // An agency sees the hotel only once it is booked; while negotiated it reads "(negotiating)".
        const hidden = agency && Boolean(assigned) && !hotelBooked(reservation, stay)
        const hotel = hidden ? undefined : assigned
        const nextStay = stays[index + 1]
        const nextHotel = nextStay && (!agency || hotelBooked(reservation, nextStay)) ? hotelById(nextStay.hotelId) : undefined
        const isBooked = showBooked && booked(stay.id, hotel)
        const approval = approvalState(reservation, stay, assigned)
        const rates = hotel && hotelBooked(reservation, stay) ? stayRates(reservation, stay, hotel) : undefined
        const quote = stayQuote(reservation, stay.id)
        const confirmDays = daysToConfirm(reservation, stay.id)
        return (
          <li key={stay.id} className={cn('flex min-w-0 flex-col gap-0.5 py-0.5', isBooked && '-mx-1 rounded-sm bg-success/10 px-1')}>
            <div className="flex min-w-0 flex-wrap items-baseline gap-x-1.5">
              <span className="shrink-0 text-xs font-medium">{cityLabel(stay.city, lang)}</span>
              {legs[stay.id] ? (
                <LegIcon reservation={reservation} leg={legs[stay.id]} editable={editTransport} />
              ) : (
                // First night: the group is taken from the airport to the hotel by bus (the flight is on the line above).
                index === 0 && (
                  <TransportIcon
                    mode="bus"
                    className="self-center"
                    title={t.transportInto.replace('{city}', cityLabel(stay.city, lang)).replace('{mode}', modeLabel('bus'))}
                  />
                )
              )}
              <span className="font-mono text-[10px] text-muted-foreground" title={`${stay.checkIn} → ${stay.checkOut}`}>
                {formatShortDate(stay.checkIn, lang)}~{formatShortDate(stay.checkOut, lang)} · {nightsBetween(stay.checkIn, stay.checkOut)}
                {t.nightsUnit}
              </span>
              {hotel ? (
                <button
                  type="button"
                  onClick={() => setInfo({ hotel, booked: booked(stay.id, hotel) })}
                  title={t.hotelInfoOpen}
                  className={cn(
                    'max-w-[160px] truncate text-left text-[11px] underline decoration-dotted underline-offset-2 hover:text-foreground',
                    isBooked ? 'font-semibold text-success' : 'text-muted-foreground',
                  )}
                >
                  {hotel.nameEs}
                </button>
              ) : hidden ? (
                <span className="text-[11px] font-medium text-warning-foreground">({t.hotelNegotiating})</span>
              ) : (
                <span className="max-w-[160px] truncate text-[11px] text-muted-foreground">{`${t.unassigned} · ${stay.stars}★`}</span>
              )}
              {hotel && <span className="shrink-0 font-mono text-[10px] text-warning-foreground">{hotel.stars}★</span>}
              {agency && rates && (rates.single != null || rates.twin != null) && (
                <span className="shrink-0 font-mono text-[10px] text-foreground tabular-nums">
                  {[rates.single != null && `S ${money(rates.single, cityCurrency(stay.city), lang)}`, rates.twin != null && `T ${money(rates.twin, cityCurrency(stay.city), lang)}`]
                    .filter(Boolean)
                    .join(' · ')}
                </span>
              )}
              {rates && quote && (
                <span className="shrink-0 text-[10px] font-semibold text-foreground">{t.sq.depositShort(quote.deposit)}</span>
              )}
              {rates && quote?.evidence && (
                <EvidenceLinks
                  files={recordFiles(quote.quote)}
                  label={t.sq.viewMail}
                  icon={Mail}
                  className="shrink-0 self-center text-[10px]"
                />
              )}
              {isBooked && (
                <span className="flex shrink-0 items-center gap-0.5 self-center rounded-sm bg-success px-1 py-px text-[10px] font-bold text-white">
                  <CheckCircle2 className="size-3" aria-hidden="true" />
                  {t.hotelBooked}
                </span>
              )}
              {isBooked && !agency && hotel && (
                <StayRoomsChip reservation={reservation} hotelId={hotel.id} />
              )}
              {approval === 'approved' && (
                <span className="flex shrink-0 items-center gap-0.5 self-center rounded-sm border border-success px-1 py-px text-[10px] font-bold text-success">
                  <CheckCheck className="size-3" aria-hidden="true" />
                  {reservation.hotelApprovals?.[stay.id]?.internal
                    ? agency
                      ? t.internalApproved
                      : t.internalApprovedShort
                    : reservation.hotelApprovals?.[stay.id]?.auto
                      ? t.autoApproved
                      : t.approved}
                </span>
              )}
              {approval === 'rejected' && (
                <span
                  title={reservation.hotelRejections?.[stay.id]?.note}
                  className="flex shrink-0 items-center gap-0.5 self-center rounded-sm border border-destructive px-1 py-px text-[10px] font-bold text-destructive"
                >
                  <XCircle className="size-3" aria-hidden="true" />
                  {reservation.hotelRejections?.[stay.id]?.internal ? t.internalReject : t.rejected}
                </span>
              )}
              {approval === 'noQuote' && <span className="shrink-0 text-[10px] text-muted-foreground">({t.quotePreparing})</span>}
              {approval === 'internal' &&
                (agency ? (
                  <span className="shrink-0 text-[10px] text-muted-foreground">({t.internalAgency})</span>
                ) : (
                  <span className="shrink-0 rounded-sm bg-warning/20 px-1 py-px text-[10px] font-semibold text-warning-foreground">{t.internalPending}</span>
                ))}
              {approval === 'pending' && !agency && (
                <span className="shrink-0 rounded-sm bg-warning/20 px-1 py-px text-[10px] font-semibold text-warning-foreground">{t.confirmPending}</span>
              )}
              {agency && (approval === 'pending' || approval === 'rejected') && (
                <>
                  <button
                    type="button"
                    disabled={approving}
                    onClick={() => approve([stay.id])}
                    aria-label={`${t.approveOne}: ${cityLabel(stay.city, lang)} · ${hotel?.nameEs ?? ''}`}
                    className="flex shrink-0 items-center gap-1 self-center rounded-sm border border-primary px-1 py-px text-[10px] font-bold text-primary hover:bg-primary/10 disabled:opacity-50"
                  >
                    <Square className="size-3" aria-hidden="true" />
                    {t.approveOne}
                  </button>
                  {approval === 'pending' && hotel && (
                    <button
                      type="button"
                      disabled={approving}
                      onClick={() => setRejecting({ stay, hotel })}
                      aria-label={`${t.rejectOne}: ${cityLabel(stay.city, lang)} · ${hotel.nameEs}`}
                      className="flex shrink-0 items-center gap-1 self-center rounded-sm border border-destructive/60 px-1 py-px text-[10px] font-bold text-destructive hover:bg-destructive/10 disabled:opacity-50"
                    >
                      <XCircle className="size-3" aria-hidden="true" />
                      {t.rejectOne}
                    </button>
                  )}
                </>
              )}
              <HotelMapButton hotel={hotel} compact className="self-center" />
            </div>
            {approval === 'pending' && confirmDays !== undefined && (
              <span className={cn('text-[10px] font-semibold', confirmDays <= 1 ? 'text-destructive' : 'text-warning-foreground')}>
                {t.confirmBy(formatShortDate(confirmDeadline(reservation, stay.id)!.date, lang), confirmDays, confirmDeadline(reservation, stay.id)!.auto)}
              </span>
            )}
            {showRequests && <RequestTagChips tags={stay.requestTags ?? []} note={stay.requestNote} compact />}
            <RouteLink from={hotel} to={nextHotel} label={`${t.routeShort} → ${cityLabel(stays[index + 1]?.city ?? '', lang)}`} />
          </li>
        )
      })}
      {departure && <FlightLine flight={departure} kind="departure" />}
      {reservation.status !== 'cancelled' && <ConfirmedTotalLine reservation={reservation} />}
    </ul>
  )
}

/**
 * The group's place on the confirmation schedule (lib/confirm-mail.ts): for operations the D-40 booking target
 * while hotels are missing, the D-32 request email; for both, the D-30 automatic confirmation once it happened.
 */
function ScheduleLine({ reservation: r, agency }: { reservation: Reservation; agency: boolean }) {
  const { t, lang } = useApp()
  if (r.status === 'cancelled') return null
  const today = new Date().toISOString().slice(0, 10)
  const s = confirmSchedule(r)
  if (s.departure < today) return null
  const days = (iso: string) => Math.round((Date.parse(iso) - Date.parse(today)) / 86_400_000)
  const stays = getStays(r)
  const missing = stays.filter((x) => !hotelBooked(r, x)).length
  const lines: { text: string; tone: 'muted' | 'warn' | 'bad' | 'ok' }[] = []
  if (!agency && s.blockBy && missing > 0 && days(s.blockBy) <= 14) {
    lines.push({ text: t.schedBlockBy(formatShortDate(s.blockBy, lang), days(s.blockBy), missing), tone: days(s.blockBy) <= 0 ? 'bad' : 'warn' })
  }
  if (!agency && r.confirmMail) {
    lines.push(
      r.confirmMail.sentAt
        ? { text: t.schedMailSent(formatShortDate(r.confirmMail.sentAt.slice(0, 10), lang), r.confirmMail.fromName ?? r.confirmMail.from ?? ''), tone: 'muted' }
        : { text: t.schedMailQueued, tone: 'warn' },
    )
  }
  if (r.autoConfirmed?.stays.length) lines.push({ text: t.schedAutoDone(formatShortDate(r.autoConfirmed.at.slice(0, 10), lang)), tone: 'ok' })
  return lines.map((l) => (
    <li
      key={l.text}
      className={cn(
        'w-fit rounded-sm px-1.5 py-0.5 text-[10px] font-semibold',
        l.tone === 'bad' && 'bg-destructive/10 text-destructive',
        l.tone === 'warn' && 'bg-warning/20 text-warning-foreground',
        l.tone === 'ok' && 'bg-success/10 text-success',
        l.tone === 'muted' && 'bg-muted text-muted-foreground',
      )}
    >
      {l.text}
    </li>
  ))
}

/** Under the hotels: what the hotels the agency confirmed cost in all. */
function ConfirmedTotalLine({ reservation }: { reservation: Reservation }) {
  const { t, lang, hotelById } = useApp()
  const sum = confirmedHotelsTotal(reservation, hotelById)
  const fx = useFx()
  if (!sum.confirmed) return null
  // Moroccan hotels in dirhams with their euro guide; with Spanish ones too, the whole in euros at today's rate.
  const parts = [sum.total > 0 && formatMoney(sum.total, 'EUR', lang), sum.mad > 0 && moneyText(sum.mad, 'MAD', lang, fx)].filter(Boolean)
  const main =
    sum.mad > 0 && sum.total > 0
      ? `≈ ${formatMoney(sum.total + toEUR(sum.mad, 'MAD', fx), 'EUR', lang)}`
      : sum.mad > 0
        ? formatMoney(sum.mad, 'MAD', lang)
        : formatMoney(sum.total, 'EUR', lang)
  return (
    <li title={t.confirmedTotalHint} className="mt-1 flex flex-col gap-0.5 rounded-sm border border-success/40 bg-success/10 px-2 py-1">
      <span className="font-mono text-sm font-bold text-success tabular-nums">{t.confirmedTotal(main)}</span>
      {sum.mad > 0 && (
        <span className="font-mono text-[11px] text-muted-foreground tabular-nums" data-testid="confirmed-total-mad">
          {sum.total > 0 ? parts.join(' + ') : eurGuide(sum.mad, fx, lang)}
        </span>
      )}
      <span className="text-[11px] text-muted-foreground">
        {t.confirmedTotalCount(sum.confirmed, sum.stays)}
        {sum.unpriced > 0 && <span className="font-semibold text-destructive"> · {t.confirmedTotalUnpriced(sum.unpriced)}</span>}
      </span>
    </li>
  )
}

export function RoomsCell({ reservation }: { reservation: Reservation }) {
  const { t, lang, role, updateReservation } = useApp()
  const { single, twin, triple } = reservation.rooms
  const ops = role !== 'client'
  // The latest head count or rooming list asks for other rooms and no change is open: it was closed unapplied.
  const drift = ops ? ruleDrift(reservation) : undefined
  const change = hasOpenRoomChange(reservation) ? reservation.roomChange : undefined
  return (
    <div className="flex flex-col gap-0.5">
      <span className="font-mono text-xs font-semibold tabular-nums">
        {totalRooms(reservation.rooms)}
        <span className="ml-0.5 font-sans font-normal text-muted-foreground">{t.roomsUnit}</span>
      </span>
      <span className="font-mono text-[11px] whitespace-nowrap text-muted-foreground tabular-nums">
        {ops ? roomsShort(reservation.rooms) : `S${single} · T${twin} · Tr${triple}`}
      </span>
      {ops && change && (
        <span className="font-mono text-[11px] font-semibold whitespace-nowrap text-warning-foreground tabular-nums">
          → {roomsShort(change.to)} · {t.roomsPending}
        </span>
      )}
      {drift && (
        <div role="alert" className="mt-0.5 flex max-w-48 flex-col gap-1 rounded-sm border border-destructive/60 bg-destructive/10 p-1 text-[10px]">
          <span className="font-bold text-destructive">
            <AlertTriangle className="mr-0.5 inline size-3" aria-hidden="true" />
            {t.ruleDriftTitle}
          </span>
          <span>
            {t.ruleDriftDesc(roomsShort(drift.target), roomsShort(reservation.rooms), formatShortDate(drift.version.at.slice(0, 10), lang))}
          </span>
          <Button
            type="button"
            size="xs"
            variant="destructive"
            onClick={() => {
              updateReservation(
                reservation.id,
                buildRoomUpdate(
                  reservation,
                  { rooms: drift.target, pax: drift.version.pax ?? reservation.pax, tc: drift.version.tc ?? reservation.tc, source: drift.version.source as RoomSource, fileName: drift.version.fileName },
                  'ops',
                ),
              )
              toast.success(t.ruleDriftReopened, { description: reservation.groupName })
            }}
          >
            {t.ruleDriftReopen}
          </Button>
        </div>
      )}
    </div>
  )
}

/** Operations: the rooms this hotel holds for the group now, and the new rooms while a change is asked. */
function StayRoomsChip({ reservation, hotelId }: { reservation: Reservation; hotelId: string }) {
  const { t } = useApp()
  const { held, pending } = hotelHeldRooms(reservation, hotelId)
  const changed = hasOpenRoomChange(reservation) && !pending
  return (
    <span
      title={t.roomsHeldTitle}
      className={cn(
        'shrink-0 self-center rounded-sm border px-1 py-px font-mono text-[10px] font-semibold tabular-nums',
        pending ? 'border-warning/60 bg-warning/15 text-warning-foreground' : 'border-success/40 text-success',
      )}
    >
      {roomsShort(held)}
      {pending && ` → ${roomsShort(pending)} ${t.roomsPending}`}
      {changed && ` ✓ ${t.roomsAccepted}`}
    </span>
  )
}
