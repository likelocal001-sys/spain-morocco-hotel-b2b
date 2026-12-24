'use client'

import { Fragment, useEffect, useMemo, useState } from 'react'
import { mutate as mutateSWR } from 'swr'
import { Ban, CheckCheck, FileText, Mail, Receipt, Scale, Send, TriangleAlert, Wallet } from 'lucide-react'
import { EvidenceLinks } from '@/components/evidence-links'
import { FileField } from '@/components/finance/file-field'
import { RoomBreakdown } from '@/components/finance/room-breakdown'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { formatShortDate, toISODate } from '@/lib/format'
import { cityCurrency, currencyLabel } from '@/lib/currency'
import { useMoneyText } from '@/components/money'
import { invoiceVersions, recordFiles } from '@/lib/hotel-approval'
import { InvoiceVersionLinks } from '@/components/invoice-versions'
import { cityLabel } from '@/lib/i18n'
import { paymentPlan, type HotelBalance, type LedgerEntry } from '@/lib/ledger'
import { useApp } from '@/lib/store'
import type { useLedger } from '@/lib/use-ledger'
import { cn } from '@/lib/utils'
import type { AttachedFile, City, Reservation, Stay } from '@/lib/types'

type Ledger = ReturnType<typeof useLedger>

/** A hotel stay that is booked (blocked, or the booking confirmed): money can move for it. */
export interface BookedStay {
  reservation: Reservation
  stay: Stay
  hotelId: string
  hotelName: string
}

export function bookedStays(reservations: Reservation[], hotelName: (id: string) => string | undefined): BookedStay[] {
  return reservations
    .filter((r) => r.status !== 'cancelled')
    .flatMap((r) =>
      (r.stays ?? [])
        .filter((s) => s.hotelId && (r.status === 'confirmed' || r.negotiation?.[s.id]?.steps.includes('optionHeld')))
        .map((stay) => ({ reservation: r, stay, hotelId: stay.hotelId!, hotelName: hotelName(stay.hotelId!) ?? '' })),
    )
    .sort((a, b) => a.stay.checkIn.localeCompare(b.stay.checkIn))
}

/** The hotel's invoice already uploaded on the booking (step "invoice received"). */
export function stayInvoice(b: BookedStay): AttachedFile[] {
  const neg = b.reservation.negotiation?.[b.stay.id]
  return neg?.steps.includes('invoiceReceived') ? recordFiles(neg.checks?.invoiceReceived) : []
}

const parseAmount = (v: string) => {
  const n = Number(v.replace(/\s/g, '').replace(',', '.'))
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : NaN
}

function stayLabel(group: string | null, city: string | null, checkIn: string | null, lang: 'ko' | 'es') {
  return [group, city ? cityLabel(city as City, lang) : null, checkIn ? formatShortDate(checkIn, lang) : null].filter(Boolean).join(' · ')
}

/** One movement of the ledger, with what can be done to it. */
/** Where the final proforma went: the finance team's mailbox, or still waiting (with a resend when it failed). */
function ProformaMailLine({ e, ledger, canResend }: { e: LedgerEntry; ledger: Ledger; canResend: boolean }) {
  const { t, lang } = useApp()
  const [busy, setBusy] = useState(false)
  const st = e.emailStatus
  const text =
    st === 'sent'
      ? t.fin.pmSent(e.emailTo ?? '')
      : st === 'failed'
        ? t.fin.pmFailed
        : st === 'sending'
          ? t.fin.pmSending
          : st === 'manual'
            ? t.fin.pmManual
            : t.fin.pmPending
  return (
    <span className={cn('flex flex-wrap items-center gap-x-2', st === 'sent' ? 'text-success' : st === 'failed' ? 'text-destructive' : 'text-muted-foreground')}>
      <Mail className="size-3" aria-hidden="true" />
      <span>
        {text}
        {st === 'sent' && e.emailedAt ? ` · ${formatShortDate(e.emailedAt.slice(0, 10), lang)}` : ''}
      </span>
      {canResend && (st === 'failed' || st === 'sent') && (
        <Button
          size="sm"
          variant="ghost"
          className="h-6 px-2 text-[11px]"
          disabled={busy}
          onClick={async () => {
            setBusy(true)
            await ledger.resendProforma(e.id)
            setBusy(false)
          }}
        >
          {t.fin.pmResend}
        </Button>
      )}
    </span>
  )
}

/** The agency's finance team mailbox, where the final proformas go. */
export function FinanceEmailField({ agencyId, ledger }: { agencyId: string; ledger: Ledger }) {
  const { t, agencies } = useApp()
  const saved = agencies.find((a) => a.id === agencyId)?.financeEmail ?? ''
  const [value, setValue] = useState(saved)
  const [busy, setBusy] = useState(false)
  useEffect(() => setValue(saved), [saved])
  return (
    <section className="flex flex-col gap-1 rounded-md border bg-card p-3">
      <Label htmlFor="fin-email" className="flex items-center gap-1 text-xs font-semibold">
        <Mail className="size-3.5" aria-hidden="true" />
        {t.fin.pmEmailLabel}
      </Label>
      <span className="flex gap-2">
        <Input
          id="fin-email"
          type="email"
          value={value}
          placeholder={t.fin.pmEmailPh}
          onChange={(ev) => setValue(ev.target.value)}
          className="h-8 max-w-sm text-sm"
        />
        <Button
          size="sm"
          variant="outline"
          disabled={busy || value.trim().toLowerCase() === saved}
          onClick={async () => {
            setBusy(true)
            if (await ledger.setFinanceEmail(agencyId, value)) await mutateSWR('agencies')
            setBusy(false)
          }}
        >
          {t.fin.pmEmailSave}
        </Button>
      </span>
      <span className="text-[11px] text-muted-foreground">{t.fin.pmEmailHint}</span>
    </section>
  )
}

function EntryItem({ e, ledger, mode, onVoid }: { e: LedgerEntry; ledger: Ledger; mode: 'agency' | 'ops'; onVoid: (e: LedgerEntry) => void }) {
  const { t, lang, role, profile } = useApp()
  const cur = cityCurrency(e.city)
  const money = useMoneyText()
  const void_ = e.status === 'void'
  const sign = e.kind === 'charge' ? '−' : e.amount > 0 ? '+' : '−'
  const kind = e.kind === 'charge' ? t.fin.kindCharge : e.kind === 'payment' ? t.fin.kindPayment : t.fin.kindAdjust
  const statusLabel = { pending: t.fin.sPending, confirmed: t.fin.sConfirmed, disputed: t.fin.sDisputed, void: t.fin.sVoid }[e.status]
  const canVoid = mode === 'ops' && !void_ && (role === 'admin' || (e.kind === 'charge' && (e.status === 'pending' || e.status === 'disputed')))
  return (
    <li className={cn('flex flex-col gap-1 py-2 text-xs', void_ && 'opacity-60')}>
      <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <span className={cn('font-semibold', void_ && 'line-through')}>{kind}</span>
        <span className={cn('font-mono font-bold tabular-nums', void_ && 'line-through', e.kind === 'charge' ? 'text-destructive' : 'text-success')}>
          {sign}
          {money(Math.abs(e.amount), cur, lang)}
        </span>
        {e.creditUsed > 0 && <span className="text-muted-foreground">+ {t.fin.creditUsedShort(money(e.creditUsed, cur, lang))}</span>}
        <Badge variant={e.status === 'disputed' ? 'destructive' : 'secondary'} className="text-[10px]">
          {statusLabel}
        </Badge>
        <span className="text-muted-foreground">
          {e.reservationId ? stayLabel(e.groupName, e.city, e.checkIn, lang) : ''} ·{' '}
          {e.kind === 'payment' && e.paidOn ? t.fin.paidOnLine(formatShortDate(e.paidOn, lang)) : formatShortDate(e.createdAt.slice(0, 10), lang)}{' '}
          {e.createdByName && t.fin.by(e.createdByName)}
        </span>
      </span>
      {e.note && <span className="whitespace-pre-wrap text-muted-foreground">“{e.note}”</span>}
      {e.decideNote && (
        <span className={cn('whitespace-pre-wrap', e.status === 'disputed' ? 'text-destructive' : 'text-muted-foreground')}>
          {e.decidedByName}: “{e.decideNote}”
        </span>
      )}
      {e.kind === 'charge' && e.status === 'confirmed' && e.emailStatus && (
        <ProformaMailLine e={e} ledger={ledger} canResend={mode === 'ops' || Boolean(profile.finance)} />
      )}
      <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <EvidenceLinks
          files={e.files}
          label={e.kind === 'charge' ? t.fin.viewInvoice : e.kind === 'payment' ? t.fin.viewReceipt : t.fin.viewEvidence}
          icon={FileText}
        />
        <EvidenceLinks files={e.agreementFiles} label={t.fin.viewAgreement} icon={Mail} />
        {canVoid && (
          <Button size="sm" variant="ghost" className="h-6 px-2 text-[11px] text-destructive" onClick={() => onVoid(e)}>
            <Ban aria-hidden="true" />
            {t.fin.voidBtn}
          </Button>
        )}
      </span>
    </li>
  )
}

/** The hotel's balance: credit, what is owed, each stay and every movement. */
export function HotelLedgerCard({
  hotelId,
  hotelName,
  agencyLabel,
  balance,
  stays,
  ledger,
  mode,
  canPay,
  onCharge,
  onAdjust,
  onVoid,
}: {
  hotelId: string
  hotelName: string
  agencyLabel?: string
  balance?: HotelBalance
  stays: BookedStay[]
  ledger: Ledger
  mode: 'agency' | 'ops'
  /** The agency's finance member records transfers here. */
  canPay?: boolean
  onCharge?: (b: BookedStay) => void
  onAdjust?: () => void
  onVoid: (e: LedgerEntry) => void
}) {
  const { t, lang, role, hotelById } = useApp()
  const credit = balance?.credit ?? 0
  // A hotel's ledger is in its own currency (dirhams for a Moroccan hotel).
  const cur = cityCurrency(stays[0]?.stay.city ?? balance?.entries.find((x) => x.city)?.city ?? hotelById(hotelId)?.city)
  const money = useMoneyText()
  const [paying, setPaying] = useState<string | null>(null)
  return (
    <section aria-label={hotelName} data-hotel={hotelId} className="flex flex-col gap-2 rounded-md border bg-card p-3">
      <header className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h3 className="text-sm font-bold">{hotelName}</h3>
          {agencyLabel && <p className="text-xs text-muted-foreground">{agencyLabel}</p>}
        </div>
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className={cn('rounded-sm px-2 py-1 font-bold', credit > 0 ? 'bg-success/15 text-success' : 'bg-muted text-muted-foreground')}>
            {t.fin.credit} {money(credit, cur, lang)}
          </span>
          {(balance?.due ?? 0) > 0 && (
            <span className="rounded-sm bg-destructive/10 px-2 py-1 font-bold text-destructive">
              {t.fin.due} {money(balance!.due, cur, lang)}
            </span>
          )}
          {(balance?.prepaid ?? 0) > 0 && (
            <span className="rounded-sm bg-muted px-2 py-1 text-muted-foreground">
              {t.fin.prepaid} {money(balance!.prepaid, cur, lang)}
            </span>
          )}
          {mode === 'ops' && role === 'admin' && onAdjust && (
            <Button size="sm" variant="outline" className="h-7" onClick={onAdjust}>
              <Scale aria-hidden="true" />
              {t.fin.adjust}
            </Button>
          )}
        </div>
      </header>
      {credit > 0 && mode === 'agency' && <p className="text-sm font-semibold text-success">{t.fin.creditLine(money(credit, cur, lang))}</p>}

      {stays.length > 0 && (
        <div className="overflow-x-auto rounded-sm border">
          <table className="w-full min-w-[760px] text-xs">
            <thead className="bg-muted/60 text-left">
              <tr>
                <th className="px-2 py-1.5 font-semibold">{t.fin.depGroup}</th>
                <th className="px-2 py-1.5 font-semibold">{t.fin.stayDates}</th>
                <th className="px-2 py-1.5 text-right font-semibold">{t.fin.charged}</th>
                <th className="px-2 py-1.5 text-right font-semibold">{t.fin.paid}</th>
                <th className="px-2 py-1.5 font-semibold">{t.fin.depInvoice}</th>
                <th className="px-2 py-1.5 font-semibold">{t.fin.depState}</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {stays.map((b) => {
                const s = balance?.stays.find((x) => x.reservationId === b.reservation.id && x.stayId === b.stay.id)
                const status = !s?.settled
                  ? s?.pendingCharges
                    ? t.fin.stPendingCharge
                    : t.fin.stWaiting
                  : s.due > 0
                    ? t.fin.stDue(money(s.due, cur, lang))
                    : t.fin.stSettled
                const key = `${b.reservation.id}-${b.stay.id}`
                const invoice = stayInvoice(b)
                // The last transfer recorded for this stay.
                const lastPaid = balance?.entries.find(
                  (e) => e.kind === 'payment' && e.status === 'confirmed' && e.reservationId === b.reservation.id && e.stayId === b.stay.id,
                )
                const done = Boolean(s?.settled && s.due <= 0 && lastPaid)
                return (
                  <Fragment key={key}>
                    <tr className="align-top">
                      <td className="px-2 py-1.5">
                        <span className="block font-semibold text-foreground">{b.reservation.groupName}</span>
                        <span className="font-mono text-[10px] text-muted-foreground">{b.reservation.id}</span>
                      </td>
                      <td className="px-2 py-1.5 text-muted-foreground">
                        {cityLabel(b.stay.city, lang)} · {formatShortDate(b.stay.checkIn, lang)}~{formatShortDate(b.stay.checkOut, lang)}
                      </td>
                      <td className="px-2 py-1.5 text-right font-mono tabular-nums">
                        <span className="block font-bold text-foreground">
                          {s?.settled ? money(s.charged, cur, lang) : s?.pendingCharges ? t.fin.chargedPending(money(s.pendingAmount, cur, lang)) : '—'}
                        </span>
                        <RoomBreakdown reservation={b.reservation} stay={b.stay} hotelId={b.hotelId} className="items-end whitespace-nowrap text-right" />
                      </td>
                      <td className="px-2 py-1.5 text-right font-mono tabular-nums">{money((s?.paid ?? 0) + (s?.applied ?? 0), cur, lang)}</td>
                      <td className="px-2 py-1.5">
                        {/* The hotel's invoice, to check before paying. */}
                        {invoice.length > 0 ? (
                          <InvoiceVersionLinks versions={invoiceVersions(b.reservation.negotiation?.[b.stay.id])} city={b.stay.city} className="text-xs" />
                        ) : (
                          <span className="text-[10px] text-muted-foreground">{t.fin.depNoInvoice}</span>
                        )}
                      </td>
                      <td className="px-2 py-1.5">
                        <span className="flex flex-col items-start gap-1">
                          <Badge variant={s?.settled && s.due > 0 ? 'destructive' : 'secondary'} className="text-[10px]">
                            {status}
                          </Badge>
                          {done && (
                            <span className="inline-flex items-center gap-1 rounded-sm bg-success/15 px-1.5 py-0.5 font-semibold text-success">
                              <CheckCheck className="size-3.5" aria-hidden="true" />
                              {t.fin.paidDone(formatShortDate(lastPaid!.paidOn ?? lastPaid!.createdAt.slice(0, 10), lang))}
                            </span>
                          )}
                          {canPay && !done && paying !== key && (
                            <Button size="xs" onClick={() => setPaying(key)}>
                              <Wallet aria-hidden="true" />
                              {t.fin.pay}
                            </Button>
                          )}
                          {onCharge && (
                            <Button size="xs" variant="outline" onClick={() => onCharge(b)}>
                              <Receipt aria-hidden="true" />
                              {t.fin.sendCharge}
                            </Button>
                          )}
                        </span>
                      </td>
                    </tr>
                    {canPay && paying === key && (
                      <tr>
                        <td colSpan={6} className="px-2 pb-2">
                          <PayDone target={b} balance={balance} ledger={ledger} onClose={() => setPaying(null)} />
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

      {(balance?.entries.length ?? 0) > 0 && (
        <details open={mode === 'ops'}>
          <summary className="cursor-pointer text-xs font-semibold text-muted-foreground">
            {t.fin.history} ({balance!.entries.length})
          </summary>
          <ul className="flex flex-col divide-y">
            {balance!.entries.map((e) => (
              <EntryItem key={e.id} e={e} ledger={ledger} mode={mode} onVoid={onVoid} />
            ))}
          </ul>
        </details>
      )}
    </section>
  )
}

/** Hotel amounts operations passed on, waiting for the agency's finance member. */
export function PendingCharges({ entries, ledger, stays }: { entries: LedgerEntry[]; ledger: Ledger; stays?: BookedStay[] }) {
  const { t, lang } = useApp()
  const money = useMoneyText()
  const [disputing, setDisputing] = useState<LedgerEntry | null>(null)
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const pending = entries.filter((e) => e.kind === 'charge' && e.status === 'pending')
  if (!pending.length) return null
  return (
    <section aria-label={t.fin.pendingTitle(pending.length)} className="flex flex-col gap-2 rounded-md border-2 border-primary bg-primary/5 p-3">
      <h3 className="flex items-center gap-2 text-sm font-bold">
        <TriangleAlert className="size-4 text-primary" aria-hidden="true" />
        {t.fin.pendingTitle(pending.length)}
      </h3>
      <p className="text-xs text-muted-foreground">{t.fin.pendingHint}</p>
      <div className="overflow-x-auto rounded-sm border bg-card">
        <table className="w-full min-w-[760px] text-xs">
          <thead className="bg-muted/60 text-left">
            <tr>
              <th className="px-2 py-1.5 font-semibold">{t.fin.pcGroup}</th>
              <th className="px-2 py-1.5 font-semibold">{t.fin.pcHotel}</th>
              <th className="px-2 py-1.5 text-right font-semibold">{t.fin.pcAmount}</th>
              <th className="px-2 py-1.5 font-semibold">{t.fin.pcInvoice}</th>
              <th className="px-2 py-1.5 font-semibold">{t.fin.pcDecide}</th>
            </tr>
          </thead>
          <tbody className="divide-y">
            {pending.map((e) => {
              const b = stays?.find((x) => x.reservation.id === e.reservationId && x.stay.id === e.stayId)
              return (
                <tr key={e.id} className="align-top">
                  <td className="px-2 py-1.5">
                    <span className="block font-semibold text-foreground">{e.groupName}</span>
                    {e.reservationId && <span className="font-mono text-[10px] text-muted-foreground">{e.reservationId}</span>}
                  </td>
                  <td className="px-2 py-1.5">
                    <span className="block font-medium text-foreground">{e.hotelName}</span>
                    <span className="text-[10px] text-muted-foreground">
                      {[e.city ? cityLabel(e.city as City, lang) : null, b ? `${formatShortDate(b.stay.checkIn, lang)}~${formatShortDate(b.stay.checkOut, lang)}` : e.checkIn ? formatShortDate(e.checkIn, lang) : null]
                        .filter(Boolean)
                        .join(' · ')}
                    </span>
                    {e.note && <span className="block whitespace-pre-wrap text-[10px] text-muted-foreground">“{e.note}”</span>}
                  </td>
                  <td className="px-2 py-1.5 text-right font-mono tabular-nums">
                    <span className="block text-sm font-bold text-foreground">{money(e.amount, cityCurrency(e.city), lang)}</span>
                    {b && <RoomBreakdown reservation={b.reservation} stay={b.stay} hotelId={b.hotelId} className="items-end whitespace-nowrap text-right" />}
                  </td>
                  <td className="px-2 py-1.5">
                    {b && invoiceVersions(b.reservation.negotiation?.[b.stay.id]).length > 0 ? (
                      <InvoiceVersionLinks versions={invoiceVersions(b.reservation.negotiation?.[b.stay.id])} city={b.stay.city} className="text-xs" />
                    ) : (
                      <EvidenceLinks files={e.files} label={t.fin.viewInvoice} icon={FileText} className="text-xs" />
                    )}
                  </td>
                  <td className="px-2 py-1.5">
                    <span className="flex flex-col items-start gap-1">
                      <Button
                        size="xs"
                        disabled={busy}
                        onClick={async () => {
                          setBusy(true)
                          await ledger.decideCharge(e.id, true)
                          setBusy(false)
                        }}
                      >
                        <CheckCheck aria-hidden="true" />
                        {t.fin.confirm}
                      </Button>
                      <Button size="xs" variant="outline" className="text-destructive" disabled={busy} onClick={() => setDisputing(e)}>
                        {t.fin.dispute}
                      </Button>
                    </span>
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      {disputing && (
        <Dialog open onOpenChange={(o) => !o && setDisputing(null)}>
          <DialogContent className="sm:max-w-md">
            <DialogHeader>
              <DialogTitle>{t.fin.dispute}</DialogTitle>
              <DialogDescription>
                {disputing.hotelName} · {money(disputing.amount, cityCurrency(disputing.city), lang)}
              </DialogDescription>
            </DialogHeader>
            <Label htmlFor="fin-dispute" className="text-xs">
              {t.fin.disputeNote}
            </Label>
            <Textarea id="fin-dispute" value={note} onChange={(ev) => setNote(ev.target.value)} className="min-h-20 text-sm" />
            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={() => setDisputing(null)}>
                {t.cancel}
              </Button>
              <Button
                variant="destructive"
                disabled={!note.trim() || busy}
                onClick={async () => {
                  setBusy(true)
                  const ok = await ledger.decideCharge(disputing.id, false, note.trim())
                  setBusy(false)
                  if (ok) {
                    setDisputing(null)
                    setNote('')
                  }
                }}
              >
                {t.fin.disputeSend}
              </Button>
            </div>
          </DialogContent>
        </Dialog>
      )}
    </section>
  )
}

/** The agency's finance member records a transfer: the credit with the hotel is shown and can be taken off. */
/**
 * "송금 완료": the finance member records that the transfer was made, and on which day (today unless changed).
 * The amount comes from the hotel's bill less any credit; the receipt goes to the hotel from the agency's own mailbox.
 */
export function PayDone({
  target,
  balance,
  ledger,
  suggested,
  onClose,
}: {
  target: BookedStay
  balance?: HotelBalance
  ledger: Ledger
  /** What to transfer before the hotel bills (the deposit), when it is known. */
  suggested?: number
  onClose: () => void
}) {
  const { t, lang } = useApp()
  const cur = cityCurrency(target.stay.city)
  const money = useMoneyText()
  const plan = paymentPlan(balance, target.reservation.id, target.stay.id)
  const today = toISODate(new Date())
  const [paidOn, setPaidOn] = useState(today)
  const [amount, setAmount] = useState(
    plan.toPay !== undefined && plan.toPay > 0 ? String(plan.toPay) : plan.toPay === undefined && suggested ? String(suggested) : '',
  )
  const [creditUsed, setCreditUsed] = useState(plan.toPay !== undefined && plan.maxCredit > 0 ? String(plan.maxCredit) : '')
  const [agreement, setAgreement] = useState<AttachedFile[]>([])
  const [tried, setTried] = useState(false)
  const [busy, setBusy] = useState(false)
  const amountN = parseAmount(amount)
  const usedN = creditUsed.trim() ? parseAmount(creditUsed) : 0
  const id = `pay-${target.reservation.id}-${target.stay.id}`
  const problems = {
    paidOn: !/^\d{4}-\d{2}-\d{2}$/.test(paidOn) || paidOn > today,
    amount: !(amountN > 0),
    used: !(usedN >= 0) || usedN > plan.maxCredit,
    agreement: usedN > 0 && agreement.length === 0,
  }
  const invalid = Object.values(problems).some(Boolean)

  return (
    <div role="group" aria-label={t.fin.payTitle} className="flex flex-col gap-2 rounded-md border border-primary/40 bg-primary/5 p-2">
      {plan.due !== undefined && (
        <p className="text-muted-foreground">
          {t.fin.planBill(money(plan.due, cur, lang), money(plan.maxCredit, cur, lang), money(plan.toPay, cur, lang))}
          {plan.credit > 0 && ` · ${t.fin.creditLine(money(plan.credit, cur, lang))}`}
        </p>
      )}
      <div className="flex flex-wrap items-end gap-2">
        <div className="flex flex-col gap-1">
          <Label htmlFor={`${id}-date`} className={cn('text-xs', tried && problems.paidOn && 'text-destructive')}>
            {t.fin.paidOn}
          </Label>
          <Input id={`${id}-date`} type="date" max={today} value={paidOn} onChange={(e) => setPaidOn(e.target.value)} className="h-8 w-40 font-mono" />
        </div>
        <div className="flex flex-col gap-1">
          <Label htmlFor={`${id}-amount`} className={cn('text-xs', tried && problems.amount && 'text-destructive')}>
            {currencyLabel(t.fin.amount, cur)}
          </Label>
          <Input id={`${id}-amount`} inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} className="h-8 w-32 font-mono" />
        </div>
        {plan.maxCredit > 0 && (
          <div className="flex flex-col gap-1">
            <Label htmlFor={`${id}-credit`} className={cn('text-xs', tried && problems.used && 'text-destructive')}>
              {currencyLabel(t.fin.creditUsed, cur)} <span className="text-muted-foreground">({t.fin.creditMax(money(plan.maxCredit, cur, lang))})</span>
            </Label>
            <Input id={`${id}-credit`} inputMode="decimal" value={creditUsed} onChange={(e) => setCreditUsed(e.target.value)} className="h-8 w-32 font-mono" />
          </div>
        )}
        <Button
          size="sm"
          className="h-8"
          disabled={busy}
          onClick={async () => {
            setTried(true)
            if (invalid) return
            setBusy(true)
            const ok = await ledger.addPayment(target.reservation.id, target.stay.id, amountN, usedN, paidOn, usedN > 0 ? agreement : [])
            setBusy(false)
            if (ok) onClose()
          }}
        >
          <CheckCheck aria-hidden="true" />
          {t.fin.save}
        </Button>
        <Button size="sm" variant="ghost" className="h-8" onClick={onClose}>
          {t.cancel}
        </Button>
      </div>
      {usedN > 0 && <FileField label={t.fin.agreement} folder="finance" files={agreement} onChange={setAgreement} invalid={tried && problems.agreement} />}
    </div>
  )
}

/** Operations pass on the hotel's final amount and invoice for a stay. */
export function ChargeDialog({ targets, initial, ledger, onClose }: { targets: BookedStay[]; initial?: BookedStay; ledger: Ledger; onClose: () => void }) {
  const { t, lang, agencyName } = useApp()
  const key = (b: BookedStay) => `${b.reservation.id}|${b.stay.id}`
  const [picked, setPicked] = useState(initial ? key(initial) : '')
  const target = targets.find((b) => key(b) === picked)
  const cur = cityCurrency(target?.stay.city)
  const [amount, setAmount] = useState('')
  const [files, setFiles] = useState<AttachedFile[]>(initial ? stayInvoice(initial) : [])
  const [note, setNote] = useState('')
  const [tried, setTried] = useState(false)
  const [busy, setBusy] = useState(false)
  const amountN = parseAmount(amount)
  const invalid = !target || !(amountN > 0) || files.length === 0
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t.fin.chargeTitle}</DialogTitle>
          <DialogDescription>{t.fin.chargeDesc}</DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-1">
          <Label htmlFor="fin-charge-stay" className={cn('text-xs', tried && !target && 'text-destructive')}>
            {t.fin.chargeStay}
          </Label>
          <select
            id="fin-charge-stay"
            value={picked}
            onChange={(e) => {
              setPicked(e.target.value)
              const b = targets.find((x) => key(x) === e.target.value)
              if (b && files.length === 0) setFiles(stayInvoice(b))
            }}
            className="h-9 rounded-md border bg-background px-2 text-sm"
          >
            <option value="">{t.fin.chargePick}</option>
            {targets.map((b) => (
              <option key={key(b)} value={key(b)}>
                {`${b.reservation.groupName} · ${cityLabel(b.stay.city, lang)} · ${formatShortDate(b.stay.checkIn, lang)} · ${b.hotelName} · ${agencyName(b.reservation.agencyId)}`}
              </option>
            ))}
          </select>
        </div>
        <div className="flex flex-col gap-1">
          <Label htmlFor="fin-charge-amount" className={cn('text-xs', tried && !(amountN > 0) && 'text-destructive')}>
            {currencyLabel(t.fin.chargeAmount, cur)}
          </Label>
          <Input id="fin-charge-amount" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} className="w-44 font-mono" />
        </div>
        <FileField label={t.fin.chargeFiles} folder="evidence" files={files} onChange={setFiles} invalid={tried && files.length === 0} />
        {target && stayInvoice(target).length > 0 && files.length === 0 && (
          <Button size="sm" variant="outline" className="w-fit" onClick={() => setFiles(stayInvoice(target))}>
            {t.fin.useInvoice}
          </Button>
        )}
        <div className="flex flex-col gap-1">
          <Label htmlFor="fin-charge-note" className="text-xs">
            {t.fin.note}
          </Label>
          <Textarea id="fin-charge-note" value={note} onChange={(e) => setNote(e.target.value)} className="min-h-14 text-sm" />
        </div>
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={onClose}>
            {t.cancel}
          </Button>
          <Button
            disabled={busy}
            onClick={async () => {
              setTried(true)
              if (invalid || !target) return
              setBusy(true)
              const ok = await ledger.addCharge(target.reservation.id, target.stay.id, amountN, files, note.trim() || undefined)
              setBusy(false)
              if (ok) onClose()
            }}
          >
            <Send aria-hidden="true" />
            {t.fin.chargeSend}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}

/** A mistaken entry is voided with a reason (it stays in the list). */
export function VoidDialog({ entry, ledger, onClose }: { entry: LedgerEntry; ledger: Ledger; onClose: () => void }) {
  const { t, lang } = useApp()
  const money = useMoneyText()
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t.fin.voidTitle}</DialogTitle>
          <DialogDescription>
            {entry.hotelName} · {money(Math.abs(entry.amount), cityCurrency(entry.city), lang)} — {t.fin.voidDesc}
          </DialogDescription>
        </DialogHeader>
        <Label htmlFor="fin-void" className="text-xs">
          {t.fin.voidReason}
        </Label>
        <Textarea id="fin-void" value={note} onChange={(e) => setNote(e.target.value)} className="min-h-16 text-sm" />
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={onClose}>
            {t.cancel}
          </Button>
          <Button
            variant="destructive"
            disabled={!note.trim() || busy}
            onClick={async () => {
              setBusy(true)
              const ok = await ledger.voidEntry(entry.id, note.trim())
              setBusy(false)
              if (ok) onClose()
            }}
          >
            {t.fin.voidBtn}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}

/** An admin's correction or opening balance for one agency and hotel. */
export function AdjustDialog({ agencyId, hotelId, hotelName, ledger, onClose }: { agencyId: string; hotelId: string; hotelName: string; ledger: Ledger; onClose: () => void }) {
  const { t, agencyName, hotelById } = useApp()
  const cur = cityCurrency(hotelById(hotelId)?.city)
  const [amount, setAmount] = useState('')
  const [files, setFiles] = useState<AttachedFile[]>([])
  const [note, setNote] = useState('')
  const [tried, setTried] = useState(false)
  const [busy, setBusy] = useState(false)
  const amountN = parseAmount(amount)
  const invalid = !amountN || Number.isNaN(amountN) || files.length === 0 || !note.trim()
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t.fin.adjustTitle}</DialogTitle>
          <DialogDescription>
            {agencyName(agencyId)} · {hotelName} — {t.fin.adjustDesc}
          </DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-1">
          <Label htmlFor="fin-adjust" className={cn('text-xs', tried && (!amountN || Number.isNaN(amountN)) && 'text-destructive')}>
            {currencyLabel(t.fin.adjustAmount, cur)}
          </Label>
          <Input id="fin-adjust" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} className="w-44 font-mono" />
        </div>
        <FileField label={t.fin.adjustFiles} folder="evidence" files={files} onChange={setFiles} invalid={tried && files.length === 0} />
        <div className="flex flex-col gap-1">
          <Label htmlFor="fin-adjust-note" className={cn('text-xs', tried && !note.trim() && 'text-destructive')}>
            {t.fin.voidReason}
          </Label>
          <Textarea id="fin-adjust-note" value={note} onChange={(e) => setNote(e.target.value)} className="min-h-14 text-sm" />
        </div>
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={onClose}>
            {t.cancel}
          </Button>
          <Button
            disabled={busy}
            onClick={async () => {
              setTried(true)
              if (invalid) return
              setBusy(true)
              const ok = await ledger.addAdjust(agencyId, hotelId, amountN, files, note.trim())
              setBusy(false)
              if (ok) onClose()
            }}
          >
            {t.fin.adjust}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}

/** Groups booked stays and balances by agency and hotel, for the cards. */
export function useHotelGroups(stays: BookedStay[], balances: HotelBalance[]) {
  return useMemo(() => {
    const groups = new Map<string, { agencyId: string; hotelId: string; hotelName: string; stays: BookedStay[]; balance?: HotelBalance }>()
    for (const b of stays) {
      const k = `${b.reservation.agencyId}|${b.hotelId}`
      const g = groups.get(k) ?? { agencyId: b.reservation.agencyId, hotelId: b.hotelId, hotelName: b.hotelName, stays: [] }
      g.stays.push(b)
      groups.set(k, g)
    }
    for (const bal of balances) {
      const k = `${bal.agencyId}|${bal.hotelId}`
      const g = groups.get(k) ?? { agencyId: bal.agencyId, hotelId: bal.hotelId, hotelName: bal.hotelName, stays: [] }
      g.balance = bal
      if (!g.hotelName) g.hotelName = bal.hotelName
      groups.set(k, g)
    }
    return [...groups.values()].sort((a, b) => a.hotelName.localeCompare(b.hotelName))
  }, [stays, balances])
}
