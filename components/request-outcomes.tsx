'use client'

import { AlertTriangle } from 'lucide-react'
import { cityLabel } from '@/lib/i18n'
import { requestOutcomes } from '@/lib/request-replies'
import { useApp } from '@/lib/store'
import type { Reservation } from '@/lib/types'

/** Requests a hotel declined or met with an alternative, for the agency to see on its booking. */
export function RequestOutcomeList({ reservation: r }: { reservation: Reservation }) {
  const { t, lang } = useApp()
  if (r.status === 'cancelled') return null
  const outcomes = requestOutcomes(r, lang, { note: t.requestNoteItem, general: t.requestGeneralItem })
  if (outcomes.length === 0) return null
  return (
    <div className="mt-1 flex w-fit max-w-full flex-col gap-0.5 rounded-sm bg-destructive/10 px-2 py-1 text-[11px] text-destructive">
      <span className="flex items-center gap-1 font-semibold">
        <AlertTriangle className="size-3" aria-hidden="true" />
        {t.requestOutcomeTitle}
      </span>
      <ul className="flex flex-col gap-0.5">
        {outcomes.map(({ stay, item, reply }) => (
          <li key={`${stay.id}-${item.key}`} className="break-words">
            {cityLabel(stay.city, lang)} · {item.label} ·{' '}
            <span className="font-semibold">{reply.status === 'declined' ? t.replyDeclined : t.replyAlternative}</span>
            {reply.note?.trim() && `: ${reply.note.trim()}`}
          </li>
        ))}
      </ul>
    </div>
  )
}
