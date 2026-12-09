'use client'

import { BadgeCheck, Handshake } from 'lucide-react'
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
      title={`${t.departureConfirmedHint} · ${formatShortDate(c.at.slice(0, 10), lang)}${c.fileName ? ` · ${c.fileName}` : ''}`}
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
