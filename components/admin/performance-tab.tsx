'use client'

// Manager only: hotels each staff member secured per day, and per month of arrival how many of the hotels to
// book are done (lib/performance.ts).
import { Fragment, useState } from 'react'
import { ChoiceButtons } from '@/components/choice-buttons'
import { formatShortDate } from '@/lib/format'
import { cityLabel } from '@/lib/i18n'
import { lastDays, monthlyProgress, officeDay, percent, securedByStaff } from '@/lib/performance'
import { useApp } from '@/lib/store'
import { cn } from '@/lib/utils'

const RANGES = ['7', '14', '30'] as const
type Range = (typeof RANGES)[number]

export function PerformanceTab() {
  const { t, lang, reservations, hotelById } = useApp()
  const [range, setRange] = useState<Range>('14')
  const [picked, setPicked] = useState<{ staff: string; day: string } | null>(null)
  const today = officeDay(new Date().toISOString())
  const days = lastDays(today, Number(range))
  const staff = securedByStaff(reservations, days)
  const months = monthlyProgress(reservations, hotelById).filter((m) => m.month >= today.slice(0, 7))
  const dayTotal = (day: string) => staff.reduce((sum, s) => sum + (s.days[day]?.length ?? 0), 0)
  const weekday = (day: string) => new Intl.DateTimeFormat(lang === 'ko' ? 'ko-KR' : 'es-ES', { weekday: 'short', timeZone: 'UTC' }).format(new Date(`${day}T12:00:00Z`))
  const items = picked ? (staff.find((s) => s.id === picked.staff)?.days[picked.day] ?? []) : []
  const monthName = (m: string) =>
    new Intl.DateTimeFormat(lang === 'ko' ? 'ko-KR' : 'es-ES', { year: 'numeric', month: 'long', timeZone: 'UTC' }).format(new Date(`${m}-15T12:00:00Z`))

  return (
    <div className="flex flex-col gap-8">
      <section aria-labelledby="perf-staff" className="flex flex-col gap-3">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 id="perf-staff" className="text-lg font-semibold">
              {t.perf.staffTitle}
            </h2>
            <p className="text-xs text-muted-foreground text-pretty">{t.perf.staffHint}</p>
          </div>
          <ChoiceButtons size="xs" label={t.perf.range} value={range} onChange={(v) => (setRange(v), setPicked(null))} options={RANGES.map((r) => ({ value: r, label: t.perf.days(Number(r)) }))} />
        </div>
        {staff.length === 0 ? (
          <p className="rounded-md bg-muted/50 px-3 py-2 text-sm text-muted-foreground">{t.perf.none}</p>
        ) : (
          <div className="overflow-x-auto rounded-lg border">
            <table className="w-full text-xs">
              <thead className="bg-muted/60 text-muted-foreground">
                <tr>
                  <th className="sticky left-0 bg-muted px-3 py-2 text-left font-medium">{t.perf.staff}</th>
                  {days.map((d) => (
                    <th key={d} className={cn('min-w-11 px-1.5 py-2 text-center font-medium', d === today && 'text-foreground')}>
                      <span className="block font-mono">{formatShortDate(d, lang)}</span>
                      <span className="block text-[10px] font-normal">{weekday(d)}</span>
                    </th>
                  ))}
                  <th className="px-3 py-2 text-right font-semibold text-foreground">{t.perf.total}</th>
                </tr>
              </thead>
              <tbody>
                {staff.map((s) => (
                  <tr key={s.id} className="border-t">
                    <th scope="row" className="sticky left-0 bg-card px-3 py-2 text-left font-medium whitespace-nowrap">
                      {s.name}
                    </th>
                    {days.map((d) => {
                      const n = s.days[d]?.length ?? 0
                      const on = picked?.staff === s.id && picked.day === d
                      return (
                        <td key={d} className="px-0.5 py-1 text-center">
                          {n > 0 ? (
                            <button
                              type="button"
                              aria-pressed={on}
                              aria-label={t.perf.cellLabel(s.name, formatShortDate(d, lang), n)}
                              onClick={() => setPicked(on ? null : { staff: s.id, day: d })}
                              className={cn(
                                'h-7 w-full rounded-sm font-mono font-semibold tabular-nums transition-colors',
                                on ? 'bg-primary text-primary-foreground' : n >= 5 ? 'bg-success/30 hover:bg-success/40' : 'bg-success/15 hover:bg-success/25',
                              )}
                            >
                              {n}
                            </button>
                          ) : (
                            <span className="text-muted-foreground/40">·</span>
                          )}
                        </td>
                      )
                    })}
                    <td className="px-3 py-2 text-right font-mono font-bold tabular-nums">{s.total}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot className="border-t bg-muted/40 font-semibold">
                <tr>
                  <th scope="row" className="sticky left-0 bg-muted px-3 py-2 text-left">
                    {t.perf.total}
                  </th>
                  {days.map((d) => (
                    <td key={d} className="px-1.5 py-2 text-center font-mono tabular-nums">
                      {dayTotal(d) || ''}
                    </td>
                  ))}
                  <td className="px-3 py-2 text-right font-mono tabular-nums">{staff.reduce((sum, s) => sum + s.total, 0)}</td>
                </tr>
              </tfoot>
            </table>
          </div>
        )}
        {picked && items.length > 0 && (
          <div className="rounded-lg border bg-card p-3">
            <p className="mb-2 text-xs font-semibold">
              {staff.find((s) => s.id === picked.staff)?.name} · {formatShortDate(picked.day, lang)} · {t.perf.count(items.length)}
            </p>
            <ul className="flex flex-col gap-1 text-xs">
              {items.map((i) => (
                <li key={`${i.reservationId}-${i.stayId}`} className="flex flex-wrap gap-x-2">
                  <span className="font-medium">{i.groupName}</span>
                  <span className="text-muted-foreground">
                    {cityLabel(i.city, lang)} · {formatShortDate(i.checkIn, lang)}
                  </span>
                  <span>{hotelById(i.hotelId)?.nameEs ?? '—'}</span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </section>

      <section aria-labelledby="perf-months" className="flex flex-col gap-3">
        <div>
          <h2 id="perf-months" className="text-lg font-semibold">
            {t.perf.monthTitle}
          </h2>
          <p className="text-xs text-muted-foreground text-pretty">{t.perf.monthHint}</p>
        </div>
        {months.length === 0 ? (
          <p className="rounded-md bg-muted/50 px-3 py-2 text-sm text-muted-foreground">{t.perf.noMonths}</p>
        ) : (
          <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {months.map((m) => {
              const securedPct = percent(m.secured, m.total)
              const approvedPct = percent(m.approved, m.total)
              return (
                <li key={m.month} data-testid="month-progress" className="flex flex-col gap-2 rounded-lg border bg-card p-3">
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="font-semibold">{monthName(m.month)}</span>
                    <span className="text-xs text-muted-foreground">{t.perf.hotels(m.total)}</span>
                  </div>
                  <div className="flex items-baseline gap-1.5">
                    <span className="font-mono text-3xl font-bold tabular-nums">{securedPct}%</span>
                    <span className="text-xs text-muted-foreground">{t.perf.securedOf(m.secured, m.total)}</span>
                  </div>
                  <div
                    className="relative h-2.5 overflow-hidden rounded-full bg-muted"
                    role="progressbar"
                    aria-label={t.perf.securedLabel(monthName(m.month))}
                    aria-valuenow={securedPct}
                    aria-valuemin={0}
                    aria-valuemax={100}
                  >
                    <div className="absolute inset-y-0 left-0 bg-primary/40" style={{ width: `${securedPct}%` }} />
                    <div className="absolute inset-y-0 left-0 bg-success" style={{ width: `${approvedPct}%` }} />
                  </div>
                  <dl className="grid grid-cols-3 gap-1 text-[11px]">
                    {(
                      [
                        [t.perf.approved, m.approved, 'text-success'],
                        [t.perf.securedOnly, m.secured - m.approved, 'text-primary'],
                        [t.perf.open, m.total - m.secured, m.total - m.secured ? 'text-warning-foreground' : 'text-muted-foreground'],
                      ] as const
                    ).map(([label, n, tone]) => (
                      <Fragment key={label}>
                        <div className="flex flex-col rounded-md bg-muted/40 px-2 py-1">
                          <dt className="text-muted-foreground">{label}</dt>
                          <dd className={cn('font-mono text-sm font-semibold tabular-nums', tone)}>{n}</dd>
                        </div>
                      </Fragment>
                    ))}
                  </dl>
                  {m.unassigned > 0 && <p className="text-[11px] text-muted-foreground">{t.perf.unassigned(m.unassigned)}</p>}
                </li>
              )
            })}
          </ul>
        )}
      </section>
    </div>
  )
}
