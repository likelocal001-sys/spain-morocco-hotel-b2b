'use client'

import { BadgeCheck, ClipboardList, TriangleAlert } from 'lucide-react'
import { useMoneyText } from '@/components/money'
import { cityCurrency } from '@/lib/currency'
import { daysUntil } from '@/lib/format'
import { cityName } from '@/lib/i18n'
import { roomingMissing } from '@/lib/room-work'
import { useApp } from '@/lib/store'
import type { Reservation } from '@/lib/types'

/**
 * The rooms' final state for both sides: final once the last rooming list is applied at every hotel, a warning a week
 * before departure while it is missing, and the penalties hotels charged (the agency's copy has no Moroccan ones).
 */
export function RoomStatusChips({ reservation: r }: { reservation: Reservation }) {
  const { t, lang, role } = useApp()
  const money = useMoneyText()
  if (r.status === 'cancelled' && !r.penalties?.length) return null
  return (
    <>
      {r.roomsFinal && r.status !== 'cancelled' && (
        <span title={t.roomsFinalHint} className="mt-1 flex w-fit items-center gap-1 rounded-sm bg-success/15 px-2 py-0.5 text-[11px] font-bold text-success">
          <BadgeCheck className="size-3" aria-hidden="true" />
          {t.roomsFinalBadge}
        </span>
      )}
      {roomingMissing(r) && (
        <span
          title={t.roomingMissingHint}
          className="mt-1 flex w-fit animate-pulse items-center gap-1 rounded-sm bg-destructive px-2 py-0.5 text-[11px] font-bold text-white motion-reduce:animate-none"
        >
          <ClipboardList className="size-3" aria-hidden="true" />
          {t.roomingMissingBadge(daysUntil(r.checkIn))}
        </span>
      )}
      {/* A Moroccan hotel's penalty is the manager's (the agency's copy never has it). */}
      {(r.penalties ?? []).filter((p) => role !== 'staff' || cityCurrency(p.city) !== 'MAD').map((p) => (
        <span key={p.id} className="mt-1 flex w-fit max-w-full items-start gap-1 rounded-sm border border-destructive/40 bg-destructive/10 px-2 py-0.5 text-[11px] text-destructive">
          <TriangleAlert className="mt-0.5 size-3 shrink-0" aria-hidden="true" />
          <span>
            <b>{t.penaltyTitle}</b> · {t.penaltyLine(`${p.hotelName} (${cityName(p.city, lang)})`, money(p.amount, p.currency, lang), p.reason)}
          </span>
        </span>
      ))}
    </>
  )
}
