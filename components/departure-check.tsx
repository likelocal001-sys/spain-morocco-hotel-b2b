'use client'

import { useState } from 'react'
import { AlarmClock, BadgeCheck, Send, XCircle } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { formatShortDate } from '@/lib/format'
import { daysToDeparture, needsDepartureCheck } from '@/lib/pax-files'
import { useApp } from '@/lib/store'
import { cn } from '@/lib/utils'
import type { Reservation } from '@/lib/types'

/**
 * D-30 출확 check: a group whose departure is not confirmed must be checked with the agency a month before
 * departure, to keep or cancel the hotels. Operations see every such group until it is answered
 * (confirmed or cancelled); the agency sees its own with a button for each answer.
 */
export function useDepartureChecks(reservations: Reservation[]) {
  return reservations
    .filter((r) => needsDepartureCheck(r))
    .sort((a, b) => a.checkIn.localeCompare(b.checkIn))
}

function DaysBadge({ reservation }: { reservation: Reservation }) {
  const days = daysToDeparture(reservation.checkIn)
  return (
    <span
      className={cn(
        'shrink-0 rounded-sm px-1.5 py-0.5 font-mono text-xs font-bold tabular-nums',
        days <= 21 ? 'bg-destructive text-white' : 'bg-warning text-warning-foreground',
      )}
    >
      D-{days}
    </span>
  )
}

/** On the booking row: the check is due and not answered yet. */
export function DepartureCheckChip({ reservation, className }: { reservation: Reservation; className?: string }) {
  const { t, lang } = useApp()
  if (!needsDepartureCheck(reservation)) return null
  const asked = reservation.departureCheck?.askedAt
  return (
    <span
      className={cn(
        'mt-1 flex w-fit items-center gap-1 rounded-sm border border-warning bg-warning/20 px-1.5 py-0.5 text-[11px] font-semibold text-warning-foreground',
        className,
      )}
    >
      <AlarmClock className="size-3.5 shrink-0" aria-hidden="true" />
      {t.depCheckChip.replace('{days}', String(daysToDeparture(reservation.checkIn)))}
      {asked && <span className="font-normal">· {t.depCheckAskedAt.replace('{date}', formatShortDate(asked.slice(0, 10), lang))}</span>}
    </span>
  )
}

/** Operations: every group due for the check, with the request to the agency. */
export function DepartureCheckPanel({ reservations, onOpen }: { reservations: Reservation[]; onOpen: (id: string) => void }) {
  const { t, lang, agencyName, updateReservation } = useApp()
  const due = useDepartureChecks(reservations)
  if (!due.length) return null

  function ask(r: Reservation) {
    updateReservation(r.id, { departureCheck: { askedAt: new Date().toISOString() } })
    toast.success(t.depCheckAskedToast, { description: r.groupName })
  }

  return (
    <div role="region" aria-label={t.depCheckTitle.replace('{n}', String(due.length))} className="border-b-2 border-warning bg-warning/10 p-3">
      <p className="flex items-center gap-2 text-sm font-bold">
        <AlarmClock className="size-4 text-warning-foreground" aria-hidden="true" />
        {t.depCheckTitle.replace('{n}', String(due.length))}
      </p>
      <p className="mt-0.5 text-xs text-muted-foreground">{t.depCheckOpsHint}</p>
      <ul className="mt-2 grid gap-1.5">
        {due.map((r) => {
          const asked = r.departureCheck?.askedAt
          return (
            <li key={r.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-md border bg-card px-2.5 py-1.5 text-sm">
              <DaysBadge reservation={r} />
              <button
                type="button"
                onClick={() => onOpen(r.id)}
                className="font-medium underline-offset-4 hover:text-primary hover:underline"
              >
                {r.groupName}
              </button>
              <span className="text-xs text-muted-foreground">
                {agencyName(r.agencyId)} · {formatShortDate(r.checkIn, lang)}
                {r.pax != null && ` · ${r.pax}${t.paxPeople}`}
              </span>
              <span className="ml-auto flex items-center gap-2">
                {asked && (
                  <span className="text-xs text-muted-foreground">
                    {t.depCheckAskedAt.replace('{date}', formatShortDate(asked.slice(0, 10), lang))}
                  </span>
                )}
                <Button size="xs" variant={asked ? 'outline' : 'default'} onClick={() => ask(r)}>
                  <Send aria-hidden="true" />
                  {asked ? t.depCheckAskAgain : t.depCheckAsk}
                </Button>
              </span>
            </li>
          )
        })}
      </ul>
    </div>
  )
}

/** Agency: "출발 확정" with a confirmation step (it cannot be undone). */
export function ConfirmDepartureButton({ reservation, className }: { reservation: Reservation; className?: string }) {
  const { t, lang, updateReservation } = useApp()
  const [open, setOpen] = useState(false)
  if (reservation.status === 'cancelled' || reservation.departureConfirmed) return null

  function confirm() {
    updateReservation(reservation.id, { departureConfirmed: { at: new Date().toISOString(), by: 'agency' } })
    toast.success(t.depConfirmedToast, { description: reservation.groupName })
    setOpen(false)
  }

  return (
    <>
      <Button size="xs" variant="outline" className={cn('border-success text-success hover:bg-success/10', className)} onClick={() => setOpen(true)}>
        <BadgeCheck aria-hidden="true" />
        {t.depConfirmBtn}
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{t.depConfirmTitle}</DialogTitle>
            <DialogDescription>
              {reservation.groupName} · {formatShortDate(reservation.checkIn, lang)}
            </DialogDescription>
          </DialogHeader>
          <p className="text-sm">{t.depConfirmDesc}</p>
          <div className="-mx-4 -mb-4 flex flex-col-reverse gap-2 border-t bg-muted/50 p-4 sm:flex-row sm:justify-end">
            <Button variant="outline" onClick={() => setOpen(false)}>
              {t.cancel}
            </Button>
            <Button className="bg-success text-white hover:bg-success/90" onClick={confirm}>
              <BadgeCheck aria-hidden="true" />
              {t.depConfirmDo}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  )
}

/** Agency: its groups due for the check, each with "출발 확정" and "출발 안 함 (취소)". */
export function AgencyDepartureCheckBanner({
  reservations,
  onCancel,
}: {
  reservations: Reservation[]
  onCancel: (reservation: Reservation) => void
}) {
  const { t, lang } = useApp()
  const due = useDepartureChecks(reservations)
  if (!due.length) return null
  return (
    <section
      aria-label={t.depCheckAgencyTitle.replace('{n}', String(due.length))}
      className="rounded-md border-2 border-warning bg-warning/10 p-4"
    >
      <h2 className="flex items-center gap-2 text-base font-bold">
        <AlarmClock className="size-5 text-warning-foreground" aria-hidden="true" />
        {t.depCheckAgencyTitle.replace('{n}', String(due.length))}
      </h2>
      <p className="mt-1 text-sm text-muted-foreground">{t.depCheckAgencyHint}</p>
      <ul className="mt-3 grid gap-2">
        {due.map((r) => (
          <li key={r.id} className="flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded-md border bg-card px-3 py-2 text-sm">
            <DaysBadge reservation={r} />
            <span className="font-medium">{r.groupName}</span>
            <span className="text-xs text-muted-foreground">
              {r.id} · {formatShortDate(r.checkIn, lang)}
              {r.pax != null && ` · ${r.pax}${t.paxPeople}`}
            </span>
            {r.departureCheck?.askedAt && (
              <span className="rounded-sm bg-destructive/10 px-1.5 py-0.5 text-[11px] font-semibold text-destructive">{t.depCheckAskedAgency}</span>
            )}
            <span className="ml-auto flex gap-2">
              <ConfirmDepartureButton reservation={r} />
              {r.cancelRequest?.status !== 'open' && (
                <Button size="xs" variant="outline" className="border-destructive text-destructive hover:bg-destructive/10" onClick={() => onCancel(r)}>
                  <XCircle aria-hidden="true" />
                  {t.depNotGoing}
                </Button>
              )}
            </span>
          </li>
        ))}
      </ul>
    </section>
  )
}
