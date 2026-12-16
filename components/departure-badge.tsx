'use client'

import { BadgeCheck, Handshake, Users } from 'lucide-react'
import { formatShortDate } from '@/lib/format'
import { useApp } from '@/lib/store'
import { cn } from '@/lib/utils'
import type { Reservation } from '@/lib/types'

/**
 * 출확 (departure confirmed) on the booking row, for operations and the agency alike:
 * the head count is final, so the hotels can be paid a deposit to secure the rooms.
 */
export function DepartureBadge({ reservation, className }: { reservation: Reservation; className?: string }) {
  const { t, lang } = useApp()
  const c = reservation.departureConfirmed
  if (!c || reservation.status === 'cancelled') return null
  return (
    <span
      title={`${c.by === 'auto' ? t.departureAutoHint : t.departureConfirmedHint} · ${formatShortDate(c.at.slice(0, 10), lang)}${c.fileName ? ` · ${c.fileName}` : ''}`}
      className={cn(
        'mt-1 flex w-fit items-center gap-1 rounded-sm border border-success/40 bg-success/15 px-1.5 py-0.5 text-[11px] font-semibold text-success',
        className,
      )}
    >
      <BadgeCheck className="size-3.5 shrink-0" aria-hidden="true" />
      {t.departureConfirmedBadge}
    </span>
  )
}

/** What operations may say about a deposit in the hotel email: only once the departure is confirmed. */
export function DepositNotice({ reservation }: { reservation: Reservation }) {
  const { t } = useApp()
  const confirmed = Boolean(reservation.departureConfirmed)
  return (
    <p
      role="note"
      className={cn(
        'flex items-start gap-2 rounded-md px-3 py-2 text-xs',
        confirmed ? 'bg-success/15 text-success' : 'bg-muted text-muted-foreground',
      )}
    >
      {confirmed ? (
        <BadgeCheck className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
      ) : (
        <Handshake className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
      )}
      {confirmed ? t.depositOkNote : t.depositNotYetNote}
    </p>
  )
}

/**
 * The group's head count from the latest 모객현황표 / rooming list, in large type, with the change from
 * the count before it so a weekly sheet can be read at a glance.
 */
export function PaxBadge({ reservation, className }: { reservation: Reservation; className?: string }) {
  const { t, lang } = useApp()
  const { pax, tc, paxUpdate: u } = reservation
  if (pax == null) return null
  const delta = u?.prev != null ? pax - u.prev : undefined
  const source = u ? (u.source === 'rooming' ? t.roomingList : t.paxKindStatus) : undefined
  return (
    <span
      title={u?.fileName}
      className={cn('mt-1 flex w-fit flex-wrap items-center gap-x-1.5 gap-y-0.5 rounded-md border bg-card px-2 py-1', className)}
    >
      <Users className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
      <span className="text-[11px] text-muted-foreground">{t.paxNow}</span>
      <span className="font-mono text-lg leading-none font-bold tabular-nums">{pax}</span>
      <span className="text-xs">{t.paxPeople}</span>
      {tc ? <span className="text-[11px] text-muted-foreground">+ T/C {tc}</span> : null}
      {delta != null && (
        <span
          className={cn(
            'rounded-sm px-1.5 py-0.5 font-mono text-xs font-bold tabular-nums',
            delta > 0 && 'bg-success/15 text-success',
            delta < 0 && 'bg-destructive/10 text-destructive',
            delta === 0 && 'bg-muted text-muted-foreground',
          )}
        >
          {delta > 0 ? `▲ +${delta}` : delta < 0 ? `▼ ${delta}` : t.paxNoDelta}
        </span>
      )}
      {u && (
        <span className="w-full text-[10px] text-muted-foreground">
          {formatShortDate(u.at.slice(0, 10), lang)} {source}
          {u.prev != null && ` · ${t.paxBefore} ${u.prev}${t.paxPeople}`}
        </span>
      )}
    </span>
  )
}
