'use client'

import { Fragment, useMemo, useState } from 'react'
import { CheckCheck, Mail, Receipt, Wallet } from 'lucide-react'
import { EvidenceLinks } from '@/components/evidence-links'
import { PayDone, type BookedStay } from '@/components/finance/ledger-views'
import { RoomBreakdown } from '@/components/finance/room-breakdown'
import { InvoiceVersionLinks } from '@/components/invoice-versions'
import { useMoneyText } from '@/components/money'
import { Button } from '@/components/ui/button'
import { depositLines, type DepositLine } from '@/lib/deposits'
import { formatShortDate, toISODate } from '@/lib/format'
import { cityLabel } from '@/lib/i18n'
import type { HotelBalance } from '@/lib/ledger'
import { useApp } from '@/lib/store'
import type { useLedger } from '@/lib/use-ledger'
import { cn } from '@/lib/utils'
import type { RoomCounts } from '@/lib/types'

const roomsTotal = (r: RoomCounts) => (r.single ?? 0) + (r.twin ?? 0) + (r.triple ?? 0)

/**
 * "디파짓 납부 대상": every booked stay whose hotel asks for a deposit, in one table — group, hotel, %, amount,
 * date to pay by, the hotel's invoice and whether it was transferred — so finance does not hunt for it hotel by hotel.
 */
export function DepositList({
  stays,
  ledger,
  canPay,
  agencyLabel,
}: {
  stays: BookedStay[]
  ledger: ReturnType<typeof useLedger>
  /** The agency's finance member records the transfer here. */
  canPay?: boolean
  agencyLabel?: (agencyId: string) => string
}) {
  const { t, lang, hotelById } = useApp()
  const money = useMoneyText()
  const [paying, setPaying] = useState<string | null>(null)
  const [showPaid, setShowPaid] = useState(false)
  const lines = useMemo(() => depositLines(stays, ledger.entries, hotelById), [stays, ledger.entries, hotelById])
  if (lines.length === 0) return null
  const open = lines.filter((l) => l.state !== 'paid')
  const shown = showPaid ? lines : open
  const today = toISODate(new Date())
  const balanceOf = (l: DepositLine): HotelBalance | undefined =>
    ledger.balances.find((b) => b.agencyId === l.reservation.agencyId && b.hotelId === l.hotelId)
  const key = (l: DepositLine) => `${l.reservation.id}-${l.stay.id}-${l.part?.n ?? 1}`

  return (
    <section aria-label={t.fin.depTitle} className="flex flex-col gap-2 rounded-md border-2 border-warning/60 bg-warning/5 p-3">
      <header className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="flex items-center gap-1.5 text-sm font-bold">
          <Wallet className="size-4" aria-hidden="true" />
          {t.fin.depTitle}
          <span className="rounded-full bg-warning/30 px-2 font-mono text-xs">
            {t.fin.depCount(open.filter((l) => l.state !== 'held').length, lines.length)}
          </span>
        </h3>
        {lines.length > open.length && (
          <Button size="xs" variant="outline" aria-pressed={showPaid} onClick={() => setShowPaid((v) => !v)}>
            {showPaid ? t.fin.depHidePaid : t.fin.depShowPaid}
          </Button>
        )}
      </header>
      <p className="text-xs text-muted-foreground">{t.fin.depDesc}</p>
      {shown.length === 0 ? (
        <p className="py-3 text-center text-sm text-muted-foreground">{t.fin.depAllPaid}</p>
      ) : (
        <div className="overflow-x-auto rounded-sm border bg-card">
          <table className="w-full min-w-[760px] text-xs">
            <thead className="bg-muted/60 text-left">
              <tr>
                <th className="px-2 py-1.5 font-semibold">{t.fin.depGroup}</th>
                <th className="px-2 py-1.5 font-semibold">{t.fin.depHotel}</th>
                <th className="px-2 py-1.5 text-right font-semibold">{t.fin.depPercent}</th>
                <th className="px-2 py-1.5 text-right font-semibold">{t.fin.depAmount}</th>
                <th className="px-2 py-1.5 font-semibold">{t.fin.depDeadline}</th>
                <th className="px-2 py-1.5 font-semibold">{t.fin.depInvoice}</th>
                <th className="px-2 py-1.5 font-semibold">{t.fin.depState}</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {shown.map((l) => {
                const k = key(l)
                const late = l.state !== 'paid' && l.state !== 'held' && l.deadline !== undefined && l.deadline < today
                return (
                  <Fragment key={k}>
                    <tr className={cn('align-top', l.state === 'paid' && 'text-muted-foreground')}>
                      <td className="px-2 py-1.5">
                        <span className="block font-semibold text-foreground">{l.reservation.groupName}</span>
                        <span className="font-mono text-[10px] text-muted-foreground">{l.reservation.id}</span>
                        {agencyLabel && <span className="block text-[10px] text-muted-foreground">{agencyLabel(l.reservation.agencyId)}</span>}
                      </td>
                      <td className="px-2 py-1.5">
                        <span className="block font-medium text-foreground">{l.hotelName}</span>
                        <span className="text-[10px] text-muted-foreground">
                          {cityLabel(l.stay.city, lang)} · {formatShortDate(l.stay.checkIn, lang)}~{formatShortDate(l.stay.checkOut, lang)}
                        </span>
                      </td>
                      <td className="px-2 py-1.5 text-right font-mono font-bold tabular-nums">
                        {l.percent}%
                        {l.part && <span className="block font-sans text-[10px] font-semibold text-warning-foreground">{t.fin.depPart(l.part.n, l.part.of)}</span>}
                      </td>
                      <td className="px-2 py-1.5 text-right font-mono tabular-nums">
                        {l.amount !== undefined ? (
                          <>
                            <span className="block font-bold text-foreground">{money(l.amount, l.currency, lang)}</span>
                            <span className="text-[10px] text-muted-foreground">{(l.invoiced ? t.fin.depOfInvoice : t.fin.depOfTotal)(money(l.total, l.currency, lang))}</span>
                          </>
                        ) : (
                          <span className="text-muted-foreground">{t.fin.depNoAmount}</span>
                        )}
                        <RoomBreakdown reservation={l.reservation} stay={l.stay} hotelId={l.hotelId} className="items-end whitespace-nowrap text-right" />
                      </td>
                      <td className="px-2 py-1.5">
                        {l.deadline ? (
                          <>
                            <span className={cn('block font-mono font-semibold', late ? 'text-destructive' : 'text-foreground')}>
                              {formatShortDate(l.deadline, lang)}
                              {late && ` · ${t.fin.depLate}`}
                            </span>
                            {l.deadlineKind === 'confirm' && <span className="text-[10px] text-muted-foreground">{t.fin.depByConfirm}</span>}
                            {l.deadlineKind === 'deposit' && <span className="text-[10px] text-muted-foreground">{t.fin.depByHotel}</span>}
                          </>
                        ) : (
                          '—'
                        )}
                      </td>
                      <td className="px-2 py-1.5">
                        {l.invoiceVersions.length > 0 ? (
                          <InvoiceVersionLinks versions={l.invoiceVersions} city={l.stay.city} className="text-xs" />
                        ) : (
                          <span className="block text-[10px] text-muted-foreground">{t.fin.depNoInvoice}</span>
                        )}
                        {l.quoteMail.length > 0 && (
                          <EvidenceLinks files={l.quoteMail} label={t.fin.depQuoteMail} icon={Mail} className="text-[10px]" />
                        )}
                      </td>
                      <td className="px-2 py-1.5">
                        {l.state === 'held' && l.held ? (
                          <span className="flex flex-col items-start gap-1">
                            <span className="inline-flex items-center gap-1 rounded-sm bg-success/15 px-1.5 py-0.5 font-semibold text-success">
                              <CheckCheck className="size-3.5" aria-hidden="true" />
                              {t.fin.depHeldPaid(money(l.held.paid, l.currency, lang))}
                            </span>
                            <span className="max-w-56 text-[10px] text-muted-foreground">
                              {t.fin.depHeldWhy(roomsTotal(l.held.rooms), roomsTotal(l.reservation.rooms), money(l.held.amount, l.currency, lang))}
                            </span>
                            {l.amount !== undefined && l.amount !== l.held.paid && (
                              <span className="max-w-56 text-[10px] font-semibold text-warning-foreground">
                                {l.amount > l.held.paid
                                  ? t.fin.depHeldMore(money(Math.round((l.amount - l.held.paid) * 100) / 100, l.currency, lang))
                                  : t.fin.depHeldLess(money(Math.round((l.held.paid - l.amount) * 100) / 100, l.currency, lang))}
                              </span>
                            )}
                          </span>
                        ) : l.state === 'paid' ? (
                          <span className="flex flex-col items-start gap-1">
                            <span className="inline-flex items-center gap-1 rounded-sm bg-success/15 px-1.5 py-0.5 font-semibold text-success">
                              <CheckCheck className="size-3.5" aria-hidden="true" />
                              {t.fin.paidDone(formatShortDate(l.lastPaidOn ?? '', lang))}
                            </span>
                            {l.held && (
                              <span className="max-w-56 text-[10px] text-muted-foreground">
                                {t.fin.depHeldWhy(roomsTotal(l.held.rooms), roomsTotal(l.reservation.rooms), money(l.held.amount, l.currency, lang))}
                              </span>
                            )}
                          </span>
                        ) : (
                          <span className="flex flex-col items-start gap-1">
                            <span className={cn('rounded-sm px-1.5 py-0.5 font-semibold', l.state === 'partial' ? 'bg-warning/20' : 'bg-destructive/10 text-destructive')}>
                              {l.state === 'partial' ? t.fin.depPartial(money(l.paid, l.currency, lang)) : t.fin.depUnpaid}
                            </span>
                            {l.held && (
                              <span className="max-w-56 text-[10px] text-muted-foreground">
                                {t.fin.depHeldWhy(roomsTotal(l.held.rooms), roomsTotal(l.reservation.rooms), money(l.held.amount, l.currency, lang))}
                              </span>
                            )}
                            {canPay && paying !== k && (
                              <Button size="xs" onClick={() => setPaying(k)}>
                                <Wallet aria-hidden="true" />
                                {t.fin.pay}
                              </Button>
                            )}
                          </span>
                        )}
                      </td>
                    </tr>
                    {canPay && paying === k && (
                      <tr>
                        <td colSpan={7} className="px-2 pb-2">
                          <PayDone
                            target={l}
                            balance={balanceOf(l)}
                            ledger={ledger}
                            suggested={l.amount !== undefined ? Math.max(Math.round((l.amount - l.paid) * 100) / 100, 0) || undefined : undefined}
                            onClose={() => setPaying(null)}
                          />
                        </td>
                      </tr>
                    )}
                  </Fragment>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  )
}
