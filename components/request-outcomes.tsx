'use client'

import { useState } from 'react'
import { AlertTriangle, CheckCircle2, Clock } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { cityLabel } from '@/lib/i18n'
import { requestOutcomes, type RequestOutcome } from '@/lib/request-replies'
import { useApp } from '@/lib/store'
import type { Reservation } from '@/lib/types'

/**
 * Requests a hotel declined or met with an alternative, on the agency's booking. The agency decides:
 * go ahead as the hotel answered, or ask the hotel for something else (a new round for operations).
 */
export function RequestOutcomeList({ reservation: r }: { reservation: Reservation }) {
  const { t, lang } = useApp()
  if (r.status === 'cancelled') return null
  const outcomes = requestOutcomes(r, lang, { note: t.requestNoteItem, general: t.requestGeneralItem })
  if (outcomes.length === 0) return null
  return (
    <div className="mt-1 flex w-full max-w-sm flex-col gap-1 rounded-sm bg-destructive/10 px-2 py-1.5 text-[11px] text-destructive">
      <span className="flex items-center gap-1 font-semibold">
        <AlertTriangle className="size-3" aria-hidden="true" />
        {t.requestOutcomeTitle}
      </span>
      <ul className="flex flex-col gap-1.5">
        {outcomes.map((o) => (
          <OutcomeRow key={`${o.stay.id}-${o.item.key}`} reservation={r} outcome={o} />
        ))}
      </ul>
    </div>
  )
}

function OutcomeRow({ reservation: r, outcome: { stay, item, reply, state } }: { reservation: Reservation; outcome: RequestOutcome }) {
  const { t, lang, answerRequest } = useApp()
  const [asking, setAsking] = useState(false)
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)

  async function send(status: 'ok' | 'retry') {
    setBusy(true)
    const ok = await answerRequest(r.id, stay.id, item.key, item.sig, status, status === 'retry' ? note.trim() : undefined)
    setBusy(false)
    if (ok) {
      toast.success(t.reqAnswerSent)
      setAsking(false)
      setNote('')
    }
  }

  return (
    <li className="flex flex-col gap-1 break-words">
      <span>
        {cityLabel(stay.city, lang)} · {item.label}
        {item.retryNote && ` → ${t.reqRetryLabel}: ${item.retryNote}`}
        {reply && (
          <>
            {' · '}
            <span className="font-semibold">{reply.status === 'declined' ? t.replyDeclined : t.replyAlternative}</span>
            {reply.note?.trim() && `: ${reply.note.trim()}`}
          </>
        )}
      </span>
      {state === 'agencyOk' && (
        <span className="flex items-center gap-1 font-medium text-success">
          <CheckCircle2 className="size-3" aria-hidden="true" />
          {t.reqAgencyOk}
        </span>
      )}
      {state === 'retryWaiting' && (
        <span className="flex items-center gap-1 font-medium text-muted-foreground">
          <Clock className="size-3" aria-hidden="true" />
          {t.reqRetryWaiting}
        </span>
      )}
      {state === 'needsAgency' && !asking && (
        <span className="flex flex-wrap gap-1">
          <Button type="button" size="xs" disabled={busy} onClick={() => send('ok')}>
            {t.reqGoAhead}
          </Button>
          <Button type="button" size="xs" variant="outline" disabled={busy} onClick={() => setAsking(true)}>
            {t.reqAskOther}
          </Button>
        </span>
      )}
      {state === 'needsAgency' && asking && (
        <form
          className="flex flex-wrap items-center gap-1"
          onSubmit={(e) => {
            e.preventDefault()
            if (note.trim()) void send('retry')
          }}
        >
          <Input
            autoFocus
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder={t.reqAskOtherPlaceholder}
            aria-label={`${item.label} · ${t.reqAskOtherPlaceholder}`}
            className="h-7 min-w-40 flex-1 bg-background text-xs text-foreground"
          />
          <Button type="submit" size="xs" disabled={busy || !note.trim()}>
            {t.reqSend}
          </Button>
          <Button type="button" size="xs" variant="ghost" onClick={() => setAsking(false)}>
            {t.reqCancel}
          </Button>
        </form>
      )}
    </li>
  )
}
