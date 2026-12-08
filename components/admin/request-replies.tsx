'use client'

import { CheckCircle2, MessageSquareReply } from 'lucide-react'
import { Input } from '@/components/ui/input'
import { isAnswered, replyFor, stayRequestItems } from '@/lib/request-replies'
import { useApp } from '@/lib/store'
import type { RequestReply, Reservation, Stay, StayNegotiation } from '@/lib/types'
import { cn } from '@/lib/utils'

const STATUSES: RequestReply['status'][] = ['accepted', 'declined', 'alternative']

/** One row per request of the stay: the assignee records what the hotel answered to each. */
export function RequestReplies({
  reservation: r,
  stay,
  negotiation,
  onPatch,
  disabled = false,
}: {
  reservation: Reservation
  stay: Stay
  negotiation: StayNegotiation
  onPatch: (changes: Partial<StayNegotiation>, startsWork?: boolean) => void
  /** No hotel yet: nobody to have answered, so new replies are blocked (clearing one stays possible). */
  disabled?: boolean
}) {
  const { t, lang, profile } = useApp()
  const items = stayRequestItems(r, stay, lang, { note: t.requestNoteItem, general: t.requestGeneralItem })
  if (items.length === 0) return null
  const answered = items.filter((item) => isAnswered(replyFor(r, stay, item))).length
  const label: Record<RequestReply['status'], string> = {
    accepted: t.replyAccepted,
    declined: t.replyDeclined,
    alternative: t.replyAlternative,
  }

  function save(key: string, reply: RequestReply | undefined) {
    const next = { ...negotiation.requestReplies }
    if (reply) next[key] = reply
    else delete next[key]
    onPatch({ requestReplies: next }, true)
  }

  return (
    <section
      className={cn(
        'flex flex-col gap-2 rounded-lg border px-3 py-2.5',
        answered === items.length ? 'border-success/40 bg-success/5' : 'border-destructive/40 bg-destructive/[0.03]',
      )}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="flex items-center gap-1.5 text-xs font-semibold">
          <MessageSquareReply className="size-3.5" aria-hidden="true" />
          {t.requestReplies}
        </span>
        <span
          className={cn(
            'rounded-sm px-2 py-0.5 font-mono text-[11px] tabular-nums',
            answered === items.length ? 'bg-success/15 text-success' : 'bg-destructive/10 text-destructive',
          )}
        >
          {answered}/{items.length}
        </span>
      </div>
      <p className="text-[11px] text-muted-foreground text-pretty">{t.requestRepliesHint}</p>
      {disabled && <p className="text-[11px] font-medium text-warning-foreground">{t.selectHotelFirst}</p>}
      <ul className="flex flex-col gap-2">
        {items.map((item) => {
          const reply = replyFor(r, stay, item)
          const done = isAnswered(reply)
          const id = `reply-${stay.id}-${item.key}`
          return (
            <li key={item.key} className="flex flex-col gap-1.5 rounded-md border bg-card px-2.5 py-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="flex min-w-0 items-center gap-1.5 text-xs font-medium break-words">
                  {done && <CheckCircle2 className="size-3.5 shrink-0 text-success" aria-hidden="true" />}
                  {item.label}
                </span>
                <div role="radiogroup" aria-label={item.label} className="flex shrink-0 gap-1">
                  {STATUSES.map((status) => {
                    const selected = reply?.status === status
                    return (
                      <button
                        key={status}
                        type="button"
                        role="radio"
                        aria-checked={selected}
                        disabled={disabled && !selected}
                        onClick={() =>
                          save(
                            item.key,
                            selected
                              ? undefined
                              : {
                                  status,
                                  note: reply?.note,
                                  sig: item.sig,
                                  at: new Date().toISOString(),
                                  byId: profile.id,
                                  byName: profile.fullName || profile.email,
                                },
                          )
                        }
                        className={cn(
                          'rounded-sm border px-2 py-0.5 text-[11px] font-medium transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
                          selected
                            ? status === 'accepted'
                              ? 'border-success bg-success text-white'
                              : 'border-destructive bg-destructive text-white'
                            : 'hover:bg-muted disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:bg-transparent',
                        )}
                      >
                        {label[status]}
                      </button>
                    )
                  })}
                </div>
              </div>
              {reply && reply.status !== 'accepted' && (
                <div className="flex flex-col gap-1">
                  <label htmlFor={id} className="sr-only">
                    {t.replyNotePlaceholder}
                  </label>
                  <Input
                    id={id}
                    value={reply.note ?? ''}
                    placeholder={t.replyNotePlaceholder}
                    aria-invalid={!reply.note?.trim()}
                    onChange={(e) => save(item.key, { ...reply, note: e.target.value })}
                    className="h-8 text-xs"
                  />
                  {!reply.note?.trim() && <span className="text-[11px] font-medium text-destructive">{t.replyNoteRequired}</span>}
                </div>
              )}
              {reply && (
                <span className="font-mono text-[10px] text-muted-foreground">
                  {reply.byName} ·{' '}
                  {new Date(reply.at).toLocaleString(lang === 'ko' ? 'ko-KR' : 'es-ES', {
                    month: '2-digit',
                    day: '2-digit',
                    hour: '2-digit',
                    minute: '2-digit',
                  })}
                </span>
              )}
            </li>
          )
        })}
      </ul>
    </section>
  )
}
