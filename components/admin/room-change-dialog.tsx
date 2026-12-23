'use client'

import { useState } from 'react'
import { BedDouble, Copy, History, Mail, MailCheck } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { daysUntil, formatShortDate, getStays } from '@/lib/format'
import { cityLabel } from '@/lib/i18n'
import { ROOM_SHORT, applyRoomChange, formatRooms, hasOpenRoomChange, roomDiff } from '@/lib/room-change'
import { useApp } from '@/lib/store'
import { cn } from '@/lib/utils'
import type { CheckRecord, Reservation } from '@/lib/types'
import { urgentChangeDays } from '@/lib/proposal'
import { CheckItem } from './check-item'
import { OutlookButton } from '@/components/outlook-button'
import { buildRoomChangeEmail, groupStaysByHotel, useAgencyRef } from './spanish-email-dialog'
import { UrgentChangeChip } from './urgent-alerts'
import { HandleGuard } from './assignee'
import { ReleaseWarning } from './hotel-terms'
import { hotelMailRecipients } from '@/lib/hotel-managed'
import type { HotelGroup } from '@/lib/hotel-emails'
import { allHotelsAccepted, hotelTasks, workOf } from '@/lib/room-work'
import { canWork, ownsCityStay } from '@/lib/assignee'
import { cityCurrency } from '@/lib/currency'
import { RoomReplyDialog } from './room-reply-dialog'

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
  const { t, lang, profile, reservations, hotelById, updateReservation } = useApp()
  const agencyRef = useAgencyRef()
  const [replying, setReplying] = useState<HotelGroup | null>(null)
  // Closing the change unapplied is the manager's, with the reason kept in the history.
  const [dismissing, setDismissing] = useState(false)
  const [dismissNote, setDismissNote] = useState('')
  const r = reservations.find((x) => x.id === reservationId)
  if (!r?.roomChange) return null
  const change = r.roomChange
  const groups = groupStaysByHotel(getStays(r), hotelById).filter((g) => g.hotel)
  const unassigned = getStays(r).filter((s) => !s.hotelId)
  const work = workOf(r)
  const tasks = new Map(hotelTasks(r, groups).map((x) => [x.key, x]))
  // A hotel counts once it answered yes with its email; a refusal needs another hotel first.
  const allUpdated = allHotelsAccepted(r, groups)
  // The city owner of a stay handles its hotel; the booking's assignee only stays with no city owner, the
  // manager any.
  const mine = (g: HotelGroup) => profile.role === 'admin' || g.stays.some((s) => ownsCityStay(s, profile))
  const myGroups = groups.filter((g) => g.stays.some((s) => ownsCityStay(s, profile)))
  const myDone = myGroups.length > 0 && myGroups.every((g) => tasks.get(g.key)?.step !== 'todo')
  const othersLeft = groups
    .filter((g) => !myGroups.includes(g) && tasks.get(g.key)?.step !== 'accepted')
    .map((g) => `${g.hotel?.nameEs} (${g.stays.find((s) => s.owner)?.owner?.name ?? t.rwNoOwner})`)
    .join(', ')
  const urgent = urgentChangeDays(r) != null
  const diff = roomDiff(change.from, change.to)
  const reduces = diff.some((d) => d.delta < 0)
  const sourceLabel = change.source === 'status' ? t.paxKindStatus : change.source === 'rooming' ? t.paxKindRooming : t.roomChangeManual

  function requested(key: string, on: boolean, record?: CheckRecord) {
    const hotels = { ...work, [key]: on && record ? { ...work[key], requested: record } : { ...work[key], requested: undefined, reply: undefined } }
    updateReservation(r!.id, { roomWork: { changeAt: change.requestedAt, hotels } })
  }
  const dueText = (d?: Date) => (d ? d.toLocaleString(lang === 'ko' ? 'ko-KR' : 'es-ES', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '')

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
        <HandleGuard reservation={r} allow={canWork(r, profile)}>

        {urgent && (
          <div className="flex flex-col gap-1.5 rounded-md border-2 border-destructive bg-destructive/10 px-3 py-2">
            <UrgentChangeChip reservation={r} />
            <p className="text-xs font-medium text-destructive">{t.urgentWindowHint}</p>
          </div>
        )}

        {reduces && (
          <div role="note" aria-label={t.whyReduceTitle} className="flex flex-col gap-1 rounded-md border-2 border-warning bg-warning/15 px-3 py-2">
            <p className="text-sm font-bold text-warning-foreground">{t.whyReduceTitle}</p>
            <p className="text-xs leading-relaxed">{t.whyReduceBody(daysUntil(r.checkIn))}</p>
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
              const email = buildRoomChangeEmail(r, g, change.from, change.to, agencyRef(r.agencyId).billing)
              const recipients = hotelMailRecipients(g.hotel)
              const task = tasks.get(g.key)
              const step = task?.step ?? 'todo'
              const reply = work[g.key]?.reply
              const proven = step === 'accepted'
              const can = mine(g)
              return (
                <li
                  key={g.key}
                  className={cn(
                    'flex flex-col gap-2 rounded-md border p-3',
                    proven ? 'border-success/40 bg-success/5' : step === 'declined' || task?.overdue ? 'border-2 border-destructive' : 'border-destructive/40',
                  )}
                >
                  {reduces && <ReleaseWarning hotel={g.hotel} checkIn={g.stays[0].checkIn} terms={r.negotiation?.[g.stays[0].id]?.release} />}
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <p className="text-sm font-semibold">
                      {g.hotel?.nameEs}
                      <span className="ml-1.5 text-xs font-normal text-muted-foreground">
                        {cityLabel(g.stays[0].city, lang)} ·{' '}
                        {g.stays.map((s) => `${formatShortDate(s.checkIn, lang)}–${formatShortDate(s.checkOut, lang)}`).join(', ')}
                      </span>
                    </p>
                    <span
                      className={cn(
                        'rounded-sm px-2 py-0.5 text-[11px] font-bold',
                        proven ? 'bg-success/15 text-success' : step === 'declined' ? 'bg-destructive text-white' : 'bg-destructive/10 text-destructive',
                      )}
                    >
                      {t.rwStep[step]}
                      {task?.due && ` · ${task.overdue ? t.rwOverdue : t.rwDue} ${dueText(task.due)}`}
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-1">
                    <OutlookButton size="xs" variant="outline" hotel={g.hotel} draft={{ to: recipients, ...email }}>
                      <Mail aria-hidden="true" />
                      {t.roomChangeEmail}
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
                  <CheckItem
                    index={1}
                    label={t.rwRequested}
                    checked={step !== 'todo' && Boolean(work[g.key]?.requested)}
                    record={work[g.key]?.requested}
                    evidenceHint={t.rwRequestedHint}
                    disabled={!can}
                    disabledHint={!can ? t.rwNotMine : undefined}
                    onChange={(on, record) => requested(g.key, on, record)}
                  />
                  {step === 'accepted' && !reply && <p className="text-xs text-success">{t.roomChangeHotelDone}</p>}
                  {reply ? (
                    <div className={cn('flex flex-col gap-0.5 rounded-md px-2.5 py-1.5 text-xs', reply.result === 'accepted' ? 'bg-success/10' : 'bg-destructive/10 text-destructive')}>
                      <p className="font-semibold">
                        2. {reply.result === 'accepted' ? t.rwAccepted : t.rwDeclined} · {reply.record.byName} · {formatShortDate(reply.record.at.slice(0, 10), lang)}
                      </p>
                      <p>
                        {t.releaseDays} D-{reply.release.days} · {reply.release.policy}
                      </p>
                      {reply.penalty && (
                        <p className="font-semibold text-destructive">
                          {t.rwPenalty}: {reply.penalty.amount.toLocaleString()} {cityCurrency(g.stays[0].city) === 'MAD' ? 'MAD' : '€'} · {reply.penalty.reason}
                        </p>
                      )}
                      {reply.note && <p className="text-muted-foreground">{reply.note}</p>}
                      {reply.result === 'declined' && <p className="font-medium">{t.rwDeclinedHint}</p>}
                    </div>
                  ) : (
                    step === 'requested' && (
                      <Button size="sm" disabled={!can} onClick={() => setReplying(g)} className="w-fit">
                        <MailCheck aria-hidden="true" />
                        2. {t.rwReplyTitle}
                      </Button>
                    )
                  )}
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
                    : v.source === 'dismissed'
                      ? t.roomHistoryDismissed(v.byName ?? '', v.note ?? '')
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

        {/* My hotels asked (or answered): I can leave; the others are listed with who still has to act. */}
        {!allUpdated && myDone && (
          <p role="status" className="rounded-md border border-success/40 bg-success/5 px-3 py-2 text-xs font-medium text-success">
            {t.rwMineDone(othersLeft)}
          </p>
        )}
        {!allUpdated && !myDone && <p className="text-xs font-medium text-destructive">{t.roomChangeAllFirst}</p>}

        {dismissing && change && (
          <div className="flex flex-col gap-1.5 rounded-md border border-destructive/50 bg-destructive/5 p-2.5">
            <Label htmlFor="rc-dismiss" className="text-xs font-semibold">
              {t.roomChangeDismissReason}
            </Label>
            <p className="text-[11px] text-muted-foreground">{t.roomChangeDismissHint}</p>
            <Textarea id="rc-dismiss" value={dismissNote} onChange={(e) => setDismissNote(e.target.value)} rows={2} className="text-xs" />
            <div className="flex justify-end gap-2">
              <Button variant="ghost" size="sm" onClick={() => setDismissing(false)}>
                {t.cancel}
              </Button>
              <Button
                variant="destructive"
                size="sm"
                disabled={dismissNote.trim().length < 3}
                onClick={() => {
                  updateReservation(r.id, {
                    roomChange: undefined,
                    roomHistory: [
                      ...(r.roomHistory ?? []),
                      { at: new Date().toISOString(), source: 'dismissed', rooms: change.to, note: dismissNote.trim(), byName: profile.fullName || profile.email },
                    ],
                  })
                  toast(t.roomChangeDismissed, { description: r.id })
                  onClose()
                }}
              >
                {t.roomChangeDismissConfirm}
              </Button>
            </div>
          </div>
        )}

        <div className="-mx-4 -mb-4 flex flex-col-reverse gap-2 border-t bg-muted/50 p-4 sm:flex-row sm:justify-end">
          <Button variant="ghost" onClick={onClose}>
            {t.rwCloseWindow}
          </Button>
          {/* Dropping the whole request would drop the other people's hotels too: the manager only. */}
          {profile.role === 'admin' && (
            <Button variant="outline" onClick={() => setDismissing(true)}>
              {t.roomChangeDismiss}
            </Button>
          )}
          <Button
            disabled={!allUpdated}
            onClick={() => {
              // The final rooming list applied at every hotel: the rooms are final.
              updateReservation(r.id, {
                ...applyRoomChange(r),
                ...(change.source === 'rooming' ? { roomsFinal: { at: new Date().toISOString(), fileName: change.fileName } } : {}),
              })
              toast.success(t.roomChangeApplied, { description: `${r.id} · ${formatRooms(change.to)}` })
              onClose()
            }}
          >
            {t.roomChangeApply}
          </Button>
        </div>
      </HandleGuard>
      {replying && <RoomReplyDialog reservation={r} group={replying} onClose={() => setReplying(null)} />}
      </DialogContent>
    </Dialog>
  )
}
