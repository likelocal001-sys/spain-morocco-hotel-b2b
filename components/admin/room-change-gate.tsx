'use client'

import { useEffect, useMemo, useState } from 'react'
import { AlarmClock, BedDouble } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { canHandle, canHandleStay } from '@/lib/assignee'
import { daysUntil, getStays } from '@/lib/format'
import { groupStaysByHotel, type HotelGroup } from '@/lib/hotel-emails'
import { cityLabel } from '@/lib/i18n'
import { formatRooms } from '@/lib/room-change'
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

/** Every hotel of an urgent (D-30) room change still to be asked, or whose answer is overdue. */
function useRoomItems(now: Date) {
  const { reservations, hotelById } = useApp()
  return useMemo(() => {
    const out: Item[] = []
    for (const r of reservations) {
      if (!isUrgentRoomChange(r, now)) continue
      const groups = groupStaysByHotel(getStays(r), hotelById).filter((g) => g.hotel)
      for (const task of hotelTasks(r, groups, now)) {
        if (task.step !== 'todo' && !(task.step === 'requested' && task.overdue)) continue
        const group = groups.find((g) => g.key === task.key)!
        const owner = group.stays.find((s) => s.owner)?.owner ?? r.assignee
        out.push({ r, group, task, who: owner?.name ?? '-' })
      }
    }
    // Rooms missing first, then the nearest departure.
    return out.sort((a, b) => Number(roomChangeKind(b.r) === 'increase') - Number(roomChangeKind(a.r) === 'increase') || a.r.checkIn.localeCompare(b.r.checkIn))
  }, [reservations, hotelById, now])
}

/**
 * A room change within 30 days of departure stops the person in charge of that hotel: a dialog that cannot be
 * closed until the hotel has been asked (and, a day later, until its answer is entered). The manager is not
 * stopped but sees every hotel past its deadline, with who is in charge.
 */
export function RoomChangeGate() {
  const { t, lang, role, profile } = useApp()
  // Deadlines pass while the screen stays open: checked again every five minutes.
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 5 * 60_000)
    return () => clearInterval(id)
  }, [])
  const items = useRoomItems(now)
  const [open, setOpen] = useState<string | null>(null)
  const mineItems = items.filter((x) => x.group.stays.some((s) => canHandleStay(x.r, s, profile)) || (!x.group.stays.some((s) => s.owner) && canHandle(x.r, profile)))
  const late = items.filter((x) => x.task.overdue)

  const line = (x: Item) => (
    <li key={`${x.r.id}-${x.group.key}`} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5 text-sm">
      <span className="flex min-w-0 flex-col gap-0.5">
        <span className="flex flex-wrap items-center gap-1.5">
          <span className={cn('rounded-sm px-1.5 py-0.5 text-[11px] font-bold text-white', roomChangeKind(x.r) === 'increase' ? 'bg-destructive' : 'bg-warning text-warning-foreground')}>
            {roomChangeKind(x.r) === 'increase' ? t.rwKindIncrease : t.rwKindDecrease}
          </span>
          <span className="font-semibold">{x.r.groupName}</span>
          <span className="font-mono text-xs text-muted-foreground">D-{daysUntil(x.r.checkIn)}</span>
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
      <Button size="sm" variant="destructive" onClick={() => setOpen(x.r.id)}>
        <BedDouble aria-hidden="true" />
        {t.rwGateOpen}
      </Button>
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
      {mineItems.length > 0 && !open && (
        <Dialog open onOpenChange={() => {}} disablePointerDismissal>
          <DialogContent showCloseButton={false} className="border-4 border-destructive sm:max-w-xl">
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2 text-destructive">
                <AlarmClock className="size-5 animate-pulse motion-reduce:animate-none" aria-hidden="true" />
                {t.rwGateTitle(mineItems.length)}
              </DialogTitle>
              <DialogDescription>{t.rwGateDesc}</DialogDescription>
            </DialogHeader>
            <ul className="-mx-4 max-h-[60vh] divide-y overflow-y-auto border-y">{mineItems.map(line)}</ul>
          </DialogContent>
        </Dialog>
      )}
      {open && <RoomChangeDialog reservationId={open} onClose={() => setOpen(null)} />}
    </>
  )
}
