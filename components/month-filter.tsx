'use client'

import { CalendarDays } from 'lucide-react'
import { useApp } from '@/lib/store'
import type { Reservation } from '@/lib/types'

/** Departure month of a booking ("2027-01"). */
export const departureMonth = (r: Reservation) => r.checkIn.slice(0, 7)

/** Bookings by departure month: every month that has a booking, with how many. */
export function MonthFilter({
  reservations,
  value,
  onChange,
}: {
  reservations: Reservation[]
  value: string
  onChange: (value: string) => void
}) {
  const { t, lang } = useApp()
  const counts = new Map<string, number>()
  for (const r of reservations) counts.set(departureMonth(r), (counts.get(departureMonth(r)) ?? 0) + 1)
  const months = [...counts.keys()].sort()
  const label = (m: string) =>
    new Intl.DateTimeFormat(lang === 'ko' ? 'ko-KR' : 'es-ES', { year: 'numeric', month: 'long', timeZone: 'UTC' }).format(
      new Date(`${m}-01T00:00:00Z`),
    )
  return (
    <label className="flex h-8 items-center gap-1.5 rounded-sm border px-2 text-xs font-medium">
      <CalendarDays className="size-3.5 text-muted-foreground" aria-hidden="true" />
      <span className="sr-only">{t.monthFilter}</span>
      <select
        aria-label={t.monthFilter}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="h-full bg-transparent pr-1 outline-none"
      >
        <option value="all">
          {t.monthAll} ({reservations.length})
        </option>
        {months.map((m) => (
          <option key={m} value={m}>
            {label(m)} ({counts.get(m)})
          </option>
        ))}
      </select>
    </label>
  )
}
