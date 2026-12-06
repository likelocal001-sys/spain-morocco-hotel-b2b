'use client'

import { BedDouble, Copy, History, Mail } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { formatShortDate, getStays } from '@/lib/format'
import { cityLabel } from '@/lib/i18n'
import { ROOM_SHORT, applyRoomChange, formatRooms, hasOpenRoomChange, roomDiff } from '@/lib/room-change'
import { useApp } from '@/lib/store'
import { cn } from '@/lib/utils'
import type { CheckRecord, Reservation } from '@/lib/types'
import { urgentChangeDays } from '@/lib/proposal'
import { CheckItem } from './check-item'
import { buildRoomChangeEmail, groupStaysByHotel, useAgencyNameEs } from './spanish-email-dialog'
import { UrgentChangeChip } from './urgent-alerts'
import { HandleGuard } from './assignee'
import { ReleaseWarning } from './hotel-terms'

export function RoomChangeBadge({ reservation: r, onClick }: { reservation: Reservation; onClick?: () => void }) {
  const { t } = useApp()
  if (!hasOpenRoomChange(r)) return null
  const change = r.roomChange!
  return (
    <button
      type="button"
      onClick={onClick}
      className="mt-1 flex w-fit animate-pulse items-center gap-1 rounded-sm bg-destructive px-2 py-0.5 text-[11px] font-bold text-white focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none motion-reduce:animate-none"
    >
      <BedDouble className="size-3" aria-hidden="true" />
      {t.roomChangeBadge} {formatRooms(change.from)} → {formatRooms(change.to)}
    </button>
  )
}

export function RoomChangeDialog({ reservationId, onClose }: { reservationId: string; onClose: () => void }) {
  const { t, lang, reservations, hotelById, updateReservation } = useApp()
  const agencyNameEs = useAgencyNameEs()
  const r = reservations.find((x) => x.id === reservationId)
  if (!r?.roomChange) return null
  const change = r.roomChange
  const groups = groupStaysByHotel(getStays(r), hotelById).filter((g) => g.hotel)
  const unassigned = getStays(r).filter((s) => !s.hotelId)
  const updated = change.hotelUpdated ?? {}
  const evidence = change.hotelEvidence ?? {}
  // A hotel counts as updated only with its confirmation email attached.
  const allUpdated = groups.every((g) => updated[g.key] && evidence[g.key]?.evidence)
  const urgent = urgentChangeDays(r) != null
  const diff = roomDiff(change.from, change.to)
  const reduces = diff.some((d) => d.delta < 0)
  const sourceLabel = change.source === 'status' ? t.paxKindStatus : change.source === 'rooming' ? t.paxKindRooming : t.roomChangeManual

  function tick(key: string, on: boolean, record?: CheckRecord) {
    const nextUpdated = { ...updated }
    const nextEvidence = { ...evidence }
    if (on && record) {
      nextUpdated[key] = record.at
      nextEvidence[key] = record
    } else {
      delete nextUpdated[key]
      delete nextEvidence[key]
    }
    updateReservation(r!.id, { roomChange: { ...change, hotelUpdated: nextUpdated, hotelEvidence: nextEvidence } })
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-destructive">
            <BedDouble className="size-5" aria-hidden="true" />
            {t.roomChangeTitle}
          </DialogTitle>
          <DialogDescription>
            <span className="font-mono">{r.id}</span> · {r.groupName}
          </DialogDescription>
        </DialogHeader>
        <HandleGuard reservation={r}>

        {urgent && (
          <div className="flex flex-col gap-1.5 rounded-md border-2 border-destructive bg-destructive/10 px-3 py-2">
            <UrgentChangeChip reservation={r} />
            <p className="text-xs font-medium text-destructive">{t.urgentWindowHint}</p>
          </div>
        )}

        <div className="flex flex-col gap-2 rounded-md border-2 border-destructive/40 bg-destructive/[0.04] px-3 py-2.5">
          <p className="flex flex-wrap items-baseline gap-2">
            <span className="font-mono text-lg font-bold">{formatRooms(change.from)}</span>
            <span aria-hidden="true">→</span>
            <span className="font-mono text-lg font-bold text-destructive">{formatRooms(change.to)}</span>
          </p>
          <div className="flex flex-wrap gap-1">
            {diff.map((d) => (
              <span
                key={d.type}
                className={cn(
                  'rounded-sm px-2 py-0.5 font-mono text-xs font-semibold',
                  d.delta > 0 ? 'bg-success/15 text-success' : 'bg-destructive/10 text-destructive',
                )}
              >
                {ROOM_SHORT[d.type]} {d.from} → {d.to} ({d.delta > 0 ? '+' : ''}
                {d.delta})
              </span>
            ))}
          </div>
          <p className="text-xs text-muted-foreground">
            {sourceLabel}
            {change.fileName && ` · ${change.fileName}`} · {change.requestedBy === 'agency' ? t.roomChangeByAgency : t.roomChangeByOps} ·{' '}
            {new Date(change.requestedAt).toLocaleString(lang === 'ko' ? 'ko-KR' : 'es-ES')}
            {change.pax != null && ` · PAX ${change.pax}${change.tc ? ` + T/C ${change.tc}` : ''}`}
          </p>
        </div>

        <section className="flex flex-col gap-2">
          <h3 className="text-sm font-semibold">
            {t.roomChangeHotels} ({groups.length})
          </h3>
          {groups.length === 0 && (
            <p className="rounded-md bg-muted px-3 py-2 text-sm text-muted-foreground">{t.roomChangeNoHotels}</p>
          )}
          <ul className="flex flex-col gap-2">
            {groups.map((g) => {
              const email = buildRoomChangeEmail(r, g, change.from, change.to, agencyNameEs(r.agencyId))
              const recipients = (g.hotel?.contacts ?? []).map((c) => c.email).filter(Boolean)
              const mailto = `mailto:${recipients.join(',')}?subject=${encodeURIComponent(email.subject)}&body=${encodeURIComponent(email.body)}`
              const done = Boolean(updated[g.key])
              const proven = done && Boolean(evidence[g.key]?.evidence)
              return (
                <li key={g.key} className={cn('flex flex-col gap-2 rounded-md border p-3', proven ? 'border-success/40 bg-success/5' : 'border-destructive/40')}>
                  {reduces && <ReleaseWarning hotel={g.hotel} checkIn={g.stays[0].checkIn} />}
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <p className="text-sm font-semibold">
                      {g.hotel?.nameEs}
                      <span className="ml-1.5 text-xs font-normal text-muted-foreground">
                        {cityLabel(g.stays[0].city, lang)} ·{' '}
                        {g.stays.map((s) => `${formatShortDate(s.checkIn, lang)}–${formatShortDate(s.checkOut, lang)}`).join(', ')}
                      </span>
                    </p>
                    <div className="flex gap-1">
                      <Button size="xs" variant="outline" nativeButton={false} render={<a href={mailto} />}>
                        <Mail aria-hidden="true" />
                        {t.roomChangeEmail}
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
                  <CheckItem
                    label={t.roomChangeHotelDone}
                    checked={done}
                    record={evidence[g.key]}
                    evidenceHint={t.roomChangeEvidenceHint}
                    onChange={(on, record) => tick(g.key, on, record)}
                  />
                </li>
              )
            })}
          </ul>
          {unassigned.length > 0 && (
            <p className="text-xs text-muted-foreground">
              {t.roomChangeUnassigned}: {unassigned.map((s) => cityLabel(s.city, lang)).join(', ')}
            </p>
          )}
        </section>

        {(r.roomHistory?.length ?? 0) > 0 && (
          <section className="flex flex-col gap-1">
            <h3 className="flex items-center gap-1.5 text-xs font-semibold text-muted-foreground">
              <History className="size-3.5" aria-hidden="true" />
              {t.roomHistory}
            </h3>
            <ol className="flex flex-col gap-0.5 font-mono text-[11px] text-muted-foreground">
              {r.roomHistory!.map((v, i) => (
                <li key={i}>
                  {formatShortDate(v.at.slice(0, 10), lang)} ·{' '}
                  {v.source === 'applied'
                    ? t.roomHistoryApplied
                    : v.source === 'status'
                      ? t.paxKindStatus
                      : v.source === 'rooming'
                        ? t.paxKindRooming
                        : t.roomChangeManual}{' '}
                  · {formatRooms(v.rooms)}
                  {v.pax != null && ` · PAX ${v.pax}`}
                </li>
              ))}
            </ol>
          </section>
        )}

        {!allUpdated && <p className="text-xs font-medium text-destructive">{t.roomChangeAllFirst}</p>}

        <div className="-mx-4 -mb-4 flex flex-col-reverse gap-2 border-t bg-muted/50 p-4 sm:flex-row sm:justify-end">
          <Button
            variant="outline"
            onClick={() => {
              updateReservation(r.id, { roomChange: undefined })
              toast(t.roomChangeDismissed, { description: r.id })
              onClose()
            }}
          >
            {t.roomChangeDismiss}
          </Button>
          <Button
            disabled={!allUpdated}
            onClick={() => {
              updateReservation(r.id, applyRoomChange(r))
              toast.success(t.roomChangeApplied, { description: `${r.id} · ${formatRooms(change.to)}` })
              onClose()
            }}
          >
            {t.roomChangeApply}
          </Button>
        </div>
      </HandleGuard>
      </DialogContent>
    </Dialog>
  )
}
