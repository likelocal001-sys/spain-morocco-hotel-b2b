'use client'

import { useEffect, useMemo, useState } from 'react'
import { AlarmClock, BedDouble, ChevronDown, ChevronUp, Mail } from 'lucide-react'
import { OutlookButton } from '@/components/outlook-button'
import { buildRoomChangeEmail } from '@/lib/hotel-emails'
import { hotelMailRecipients } from '@/lib/hotel-managed'
import { useAgencyRef } from './spanish-email-dialog'
import { createPortal } from 'react-dom'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { ownsCityStay } from '@/lib/assignee'
import { daysUntil, getStays } from '@/lib/format'
import { groupStaysByHotel, type HotelGroup } from '@/lib/hotel-emails'
import { cityLabel } from '@/lib/i18n'
import { formatRooms } from '@/lib/room-change'
import { hasOpenRoomChange } from '@/lib/room-change'
import { hotelTasks, isUrgentRoomChange, roomChangeKind, type HotelTask } from '@/lib/room-work'
import { useApp } from '@/lib/store'
import type { Reservation } from '@/lib/types'
import { cn } from '@/lib/utils'
import { RoomChangeDialog } from './room-change-dialog'

interface Item {
  r: Reservation
  group: HotelGroup
  task: HotelTask
  who: string
}

/** Every hotel of an open room change still to be asked, or whose answer is overdue (urgent ones first). */
function useRoomItems(now: Date) {
  const { reservations, hotelById, t } = useApp()
  return useMemo(() => {
    const out: Item[] = []
    for (const r of reservations) {
      // Every open room change: within 30 days of departure it is urgent and first.
      if (!hasOpenRoomChange(r) || daysUntil(r.checkIn, now) < 0) continue
      const groups = groupStaysByHotel(getStays(r), hotelById).filter((g) => g.hotel)
      for (const task of hotelTasks(r, groups, now)) {
        if (task.step !== 'todo' && !(task.step === 'requested' && task.overdue)) continue
        const group = groups.find((g) => g.key === task.key)!
        const owner = group.stays.find((s) => s.owner)?.owner
        out.push({ r, group, task, who: owner?.name ?? t.rwNoOwner })
      }
    }
    // Rooms missing first, then the nearest departure.
    return out.sort((a, b) => Number(isUrgentRoomChange(b.r, now)) - Number(isUrgentRoomChange(a.r, now)) || Number(roomChangeKind(b.r) === 'increase') - Number(roomChangeKind(a.r) === 'increase') || a.r.checkIn.localeCompare(b.r.checkIn))
  }, [reservations, hotelById, now, t])
}

/**
 * An open room change stops the person in charge of that hotel (within 30 days of departure it is marked urgent
 * and comes first): a dialog that cannot be closed, only lowered to the corner, until the hotel has been asked (and, a day later, until its answer is entered). The manager is not
 * stopped but sees every hotel past its deadline, with who is in charge.
 */
/** `quietCorner`: the lowered list is not kept in the corner (the task list shows the same work). */
export function RoomChangeGate({ quietCorner = false }: { quietCorner?: boolean }) {
  const { t, lang, role, profile } = useApp()
  // Deadlines pass while the screen stays open: checked again every five minutes.
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 5 * 60_000)
    return () => clearInterval(id)
  }, [])
  const items = useRoomItems(now)
  const [open, setOpen] = useState<string | null>(null)
  // Only the hotels this person handles: once theirs are done the warning goes, whatever others still have to do.
  const mineItems = items.filter((x) => x.group.stays.some((s) => ownsCityStay(s, profile)))
  // Lowered, the same list stays in the bottom-right corner (like the alarms) to get on with other work; a new
  // urgent hotel brings the window back up.
  const [lowered, setLowered] = useState(false)
  const [loweredCount, setLoweredCount] = useState(0)
  const agencyRef = useAgencyRef()
  // One handled while lowered: the next new one still brings the warning back up.
  useEffect(() => {
    if (lowered && mineItems.length < loweredCount) setLoweredCount(mineItems.length)
  }, [lowered, mineItems.length, loweredCount])
  const late = items.filter((x) => x.task.overdue)
  const urgentCount = mineItems.filter((x) => isUrgentRoomChange(x.r, now)).length

  const line = (x: Item) => (
    <li key={`${x.r.id}-${x.group.key}`} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5 text-sm">
      <span className="flex min-w-0 flex-col gap-0.5">
        <span className="flex flex-wrap items-center gap-1.5">
          <span className={cn('rounded-sm px-1.5 py-0.5 text-[11px] font-bold text-white', roomChangeKind(x.r) === 'increase' ? 'bg-destructive' : 'bg-warning text-warning-foreground')}>
            {roomChangeKind(x.r) === 'increase' ? t.rwKindIncrease : t.rwKindDecrease}
          </span>
          <span className="font-semibold">{x.r.groupName}</span>
          <span className={cn('font-mono text-xs', isUrgentRoomChange(x.r) ? 'rounded-sm bg-destructive px-1 font-bold text-white' : 'text-muted-foreground')}>
            {isUrgentRoomChange(x.r) && `${t.rwUrgent} `}D-{daysUntil(x.r.checkIn)}
          </span>
        </span>
        <span className="text-xs text-muted-foreground">
          {t.rwLateHotel(`${x.group.hotel?.nameEs} (${cityLabel(x.group.stays[0].city, lang)})`, x.who)} · {formatRooms(x.r.roomChange!.from)} →{' '}
          <b className="text-destructive">{formatRooms(x.r.roomChange!.to)}</b>
        </span>
        <span className={cn('text-xs font-semibold', x.task.overdue ? 'text-destructive' : 'text-warning-foreground')}>
          {x.task.step === 'todo' ? t.rwGateTodo : t.rwGateReply}
          {x.task.due && ` · ${x.task.overdue ? t.rwOverdue : t.rwDue} ${x.task.due.toLocaleString(lang === 'ko' ? 'ko-KR' : 'es-ES', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })}`}
        </span>
      </span>
      <span className="flex flex-wrap gap-1">
        {/* The change email, drafted, straight from the warning. */}
        {x.task.step === 'todo' && (
          <OutlookButton
            size="sm"
            variant="outline"
            hotel={x.group.hotel}
            draft={{
              to: hotelMailRecipients(x.group.hotel),
              ...buildRoomChangeEmail(x.r, x.group, x.r.roomChange!.from, x.r.roomChange!.to, agencyRef(x.r.agencyId).billing),
            }}
          >
            <Mail aria-hidden="true" />
            {t.roomChangeEmail}
          </OutlookButton>
        )}
        <Button size="sm" variant="destructive" onClick={() => setOpen(x.r.id)}>
          <BedDouble aria-hidden="true" />
          {t.rwGateOpen}
        </Button>
      </span>
    </li>
  )

  return (
    <>
      {role === 'admin' && late.length > 0 && (
        <section aria-labelledby="rw-late" className="overflow-hidden rounded-lg border-2 border-destructive bg-card">
          <header className="flex items-start gap-2 bg-destructive px-4 py-2.5 text-white">
            <AlarmClock className="mt-0.5 size-5 shrink-0 animate-pulse motion-reduce:animate-none" aria-hidden="true" />
            <div>
              <h2 id="rw-late" className="text-sm font-bold">
                {t.rwLateTitle(late.length)}
              </h2>
              <p className="text-xs text-white/90">{t.rwLateDesc}</p>
            </div>
          </header>
          <ul className="divide-y">{late.map(line)}</ul>
        </section>
      )}
      {mineItems.length > 0 && lowered && !quietCorner && mineItems.length <= loweredCount && (
        <GateCorner>
          <section
            aria-labelledby="rw-corner"
            className="flex max-h-[50dvh] w-full flex-col overflow-hidden rounded-lg border-2 border-destructive bg-card shadow-2xl"
          >
            <header className="flex items-start gap-2 bg-destructive px-4 py-2.5 text-white">
              <AlarmClock className="mt-0.5 size-5 shrink-0 animate-pulse motion-reduce:animate-none" aria-hidden="true" />
              <h2 id="rw-corner" className="min-w-0 flex-1 text-sm font-bold">
                {urgentCount ? t.rwGateCorner(urgentCount, mineItems.length) : t.rwGateCornerNormal(mineItems.length)}
              </h2>
              <button type="button" onClick={() => setLowered(false)} aria-label={t.rwGateRaise} title={t.rwGateRaise} className="rounded-sm p-1 hover:bg-white/15">
                <ChevronUp className="size-4" aria-hidden="true" />
              </button>
            </header>
            <ul className="divide-y overflow-y-auto">{mineItems.map(line)}</ul>
          </section>
        </GateCorner>
      )}
      {mineItems.length > 0 && !open && !(lowered && mineItems.length <= loweredCount) && (
        <Dialog open onOpenChange={() => {}} disablePointerDismissal>
          <DialogContent showCloseButton={false} className="border-4 border-destructive sm:max-w-xl">
            <DialogHeader>
              <div className="flex justify-end">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    setLoweredCount(mineItems.length)
                    setLowered(true)
                  }}
                >
                  <ChevronDown aria-hidden="true" />
                  {t.rwGateLower}
                </Button>
              </div>
              <DialogTitle className="flex items-center gap-2 text-destructive">
                <AlarmClock className="size-5 animate-pulse motion-reduce:animate-none" aria-hidden="true" />
                {urgentCount ? t.rwGateTitle(urgentCount, mineItems.length) : t.rwGateTitleNormal(mineItems.length)}
              </DialogTitle>
              <DialogDescription>{urgentCount ? t.rwGateDesc : t.rwGateDescNormal}</DialogDescription>
            </DialogHeader>
            <ul className="-mx-4 max-h-[60vh] divide-y overflow-y-auto border-y">{mineItems.map(line)}</ul>
          </DialogContent>
        </Dialog>
      )}
      {open && <RoomChangeDialog reservationId={open} onClose={() => setOpen(null)} />}
    </>
  )
}

/** The bottom-right stack shared with the agency-news popup (#ops-corner), so neither covers the other. */
function GateCorner({ children }: { children: React.ReactNode }) {
  const [el, setEl] = useState<HTMLElement | null>(null)
  useEffect(() => setEl(document.getElementById('ops-corner')), [])
  return el ? createPortal(<div className="pointer-events-auto self-end">{children}</div>, el) : null
}
