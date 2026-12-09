'use client'

import { ShieldAlert } from 'lucide-react'
import { describeCondition } from '@/lib/conditions'
import { getStays } from '@/lib/format'
import { cityLabel, REQUEST_TAG_LABELS } from '@/lib/i18n'
import { useApp } from '@/lib/store'
import type { Reservation } from '@/lib/types'
import { cn } from '@/lib/utils'

/**
 * Everything the agency asked for beyond rooms — special conditions, per-stay requests and the free-text
 * requests — shown in red on the booking lists so neither the agency nor operations can miss it.
 */
export function SpecialRequestsSummary({ reservation: r, className }: { reservation: Reservation; className?: string }) {
  const { t, lang } = useApp()
  if (r.status === 'cancelled') return null
  const lines: string[] = []
  for (const c of r.specialConditions ?? []) lines.push(describeCondition(c, t, lang))
  for (const stay of getStays(r)) {
    const parts = (stay.requestTags ?? []).map((tag) => REQUEST_TAG_LABELS[tag]?.[lang] ?? tag)
    if (stay.requestNote?.trim()) parts.push(stay.requestNote.trim())
    if (parts.length) lines.push(`${cityLabel(stay.city, lang)}: ${parts.join(', ')}`)
  }
  if (r.requests?.trim()) lines.push(`${t.specialRequestsGeneral}: ${r.requests.trim()}`)
  if (lines.length === 0) return null
  return (
    <div
      role="note"
      aria-label={t.specialRequestsTitle}
      className={cn(
        'mt-1 flex w-full max-w-xs flex-col gap-0.5 rounded-md border-2 border-destructive bg-destructive/10 px-2 py-1.5 text-[11px] text-destructive',
        className,
      )}
    >
      <span className="flex items-center gap-1 font-bold">
        <ShieldAlert className="size-3.5 shrink-0" aria-hidden="true" />
        {t.specialRequestsTitle} {lines.length}
      </span>
      <ol className="flex list-decimal flex-col gap-0.5 pl-4 font-medium [overflow-wrap:anywhere]">
        {lines.map((line, i) => (
          <li key={i}>{line}</li>
        ))}
      </ol>
    </div>
  )
}
