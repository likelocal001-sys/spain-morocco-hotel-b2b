'use client'

import { ShieldAlert } from 'lucide-react'
import { describeCondition } from '@/lib/conditions'
import { getStays } from '@/lib/format'
import { cityLabel, REQUEST_TAG_LABELS } from '@/lib/i18n'
import { useApp } from '@/lib/store'
import type { Dict } from '@/lib/i18n'
import type { Lang, Reservation, RequestTag, SpecialCondition } from '@/lib/types'
import { cn } from '@/lib/utils'

/**
 * Everything the agency asked for beyond rooms — special conditions, per-stay requests and the free-text
 * requests — shown in red on the booking lists so neither the agency nor operations can miss it.
 */
interface RequestSource {
  specialConditions?: SpecialCondition[]
  stays: { city: string; requestTags?: string[]; requestNote?: string }[]
  requests?: string
}

/** One readable line per special condition, per-stay request and the free-text requests. */
export function specialRequestLines(src: RequestSource, t: Dict, lang: Lang) {
  const lines: string[] = []
  for (const c of src.specialConditions ?? []) lines.push(describeCondition(c, t, lang))
  for (const stay of src.stays) {
    const parts = (stay.requestTags ?? []).map((tag) => REQUEST_TAG_LABELS[tag as RequestTag]?.[lang] ?? tag)
    if (stay.requestNote?.trim()) parts.push(stay.requestNote.trim())
    if (parts.length && stay.city.trim()) lines.push(`${cityLabel(stay.city, lang)}: ${parts.join(', ')}`)
  }
  if (src.requests?.trim()) lines.push(`${t.specialRequestsGeneral}: ${src.requests.trim()}`)
  return lines
}

export function SpecialRequestsBox({ lines, className }: { lines: string[]; className?: string }) {
  const { t } = useApp()
  if (lines.length === 0) return null
  return (
    <div
      role="note"
      aria-label={t.specialRequestsTitle}
      className={cn(
        'mt-1 flex w-full min-w-[220px] max-w-[260px] flex-col gap-0.5 rounded-md border-2 border-destructive bg-destructive/10 px-2 py-1.5 text-[11px] text-destructive',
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

export function SpecialRequestsSummary({ reservation: r, className }: { reservation: Reservation; className?: string }) {
  const { t, lang } = useApp()
  if (r.status === 'cancelled') return null
  return <SpecialRequestsBox lines={specialRequestLines({ ...r, stays: getStays(r) }, t, lang)} className={className} />
}
