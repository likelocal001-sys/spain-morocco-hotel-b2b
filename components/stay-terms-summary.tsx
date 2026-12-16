'use client'

import { formatDate, formatEUR } from '@/lib/format'
import { paymentSchedule } from '@/lib/stay-quote'
import { useApp } from '@/lib/store'
import type { StayTerms } from '@/lib/types'
import { cn } from '@/lib/utils'

/** The hotel's payment schedule (with dates and amounts for this stay) and cancellation terms, as plain lines. */
export function StayTermsSummary({ terms, checkIn, total, className }: { terms: StayTerms; checkIn: string; total?: number; className?: string }) {
  const { t, lang } = useApp()
  const schedule = paymentSchedule(terms, checkIn, total)
  return (
    <dl className={cn('grid grid-cols-[auto_1fr] gap-x-2 gap-y-0.5 text-[11px]', className)}>
      <dt className="font-medium text-muted-foreground">{t.sq.paymentLabel}</dt>
      <dd>
        <ul className="flex flex-col">
          {schedule.map((p, i) => {
            const amount = p.amount != null ? formatEUR(p.amount, lang) : ''
            return (
              <li key={i}>
                {p.due === null ? t.sq.payBooking(p.percent, amount) : t.sq.payAt(formatDate(p.due, lang), p.percent, amount)}
                {i === 0 && terms.depositNonRefundable && <span className="font-semibold text-destructive"> · {t.sq.nonRefundable}</span>}
                {p.now && <span className="font-semibold text-warning-foreground"> · {t.sq.payNow}</span>}
              </li>
            )
          })}
          {terms.autoCancel && <li className="text-muted-foreground">{t.sq.autoCancelLine}</li>}
        </ul>
      </dd>
      <dt className="font-medium text-muted-foreground">{t.sq.cancelLabel}</dt>
      <dd>
        <ul className="flex flex-col">
          {terms.cancelFees ? terms.cancellation.map((c, i) => <li key={i}>{t.sq.cancelLine(c.fromDays, c.percent)}</li>) : <li>{t.sq.cancelFree}</li>}
          {terms.changesOnRequest && <li className="text-muted-foreground">{t.sq.changesLine}</li>}
          {terms.note && <li className="whitespace-pre-wrap text-muted-foreground">{terms.note}</li>}
        </ul>
      </dd>
    </dl>
  )
}
