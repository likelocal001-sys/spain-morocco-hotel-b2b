'use client'

import { useState } from 'react'
import { FileText, Send, ShieldCheck } from 'lucide-react'
import { EvidenceLinks } from '@/components/evidence-links'
import { InvoiceVersionLinks } from '@/components/invoice-versions'
import { useMoneyText } from '@/components/money'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Textarea } from '@/components/ui/textarea'
import { cityCurrency } from '@/lib/currency'
import { formatShortDate } from '@/lib/format'
import { invoiceVersions } from '@/lib/hotel-approval'
import { cityName } from '@/lib/i18n'
import { useApp } from '@/lib/store'
import { useLedger } from '@/lib/use-ledger'
import { cn } from '@/lib/utils'

/**
 * One stay's hotel settlement, for any operations member (the ledger tab is the manager's): what finance said
 * about the amount, the hotel's invoices, and the answer, or the booking to upload a changed invoice.
 */
export function StayLedgerDialog({
  reservationId,
  stayId,
  onClose,
  onOpenBooking,
}: {
  reservationId: string
  stayId?: string
  onClose: () => void
  onOpenBooking: () => void
}) {
  const { t, lang, reservations } = useApp()
  const money = useMoneyText()
  const ledger = useLedger()
  const [answers, setAnswers] = useState<Record<number, string>>({})
  const [busy, setBusy] = useState(false)
  const r = reservations.find((x) => x.id === reservationId)
  const entries = ledger.entries.filter((e) => e.reservationId === reservationId && (!stayId || e.stayId === stayId) && e.status !== 'void')
  const group = entries[0]?.groupName ?? r?.groupName ?? reservationId
  const statusLabel = { pending: t.fin.sPending, confirmed: t.fin.sConfirmed, disputed: t.fin.sDisputed, void: t.fin.sVoid }
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{t.fin.sdTitle(group)}</DialogTitle>
          <DialogDescription>{reservationId}</DialogDescription>
        </DialogHeader>
        {entries.length === 0 && !ledger.isLoading && <p className="text-sm text-muted-foreground">{t.fin.sdNone}</p>}
        <ul className="flex flex-col gap-3">
          {entries.map((e) => {
            const cur = cityCurrency(e.city)
            const versions = e.kind === 'charge' && e.stayId ? invoiceVersions(r?.negotiation?.[e.stayId]) : []
            const answer = answers[e.id] ?? ''
            return (
              <li
                key={e.id}
                className={cn('flex flex-col gap-2 rounded-md border p-3 text-sm', e.status === 'disputed' && 'border-destructive/50 bg-destructive/5')}
              >
                <span className="flex flex-wrap items-center gap-2">
                  <span className="font-semibold">{e.kind === 'charge' ? t.fin.kindCharge : e.kind === 'payment' ? t.fin.kindPayment : t.fin.kindAdjust}</span>
                  <span className="font-mono font-bold tabular-nums">{money(Math.abs(e.amount), cur, lang)}</span>
                  <Badge variant={e.status === 'disputed' ? 'destructive' : 'secondary'} className="text-[10px]">
                    {statusLabel[e.status]}
                  </Badge>
                  <span className="text-xs text-muted-foreground">
                    {e.hotelName} · {e.city ? cityName(e.city, lang) : ''} · {formatShortDate((e.paidOn ?? e.createdAt).slice(0, 10), lang)}
                  </span>
                </span>
                {e.decideNote && (
                  <span className={cn('rounded-xl rounded-tl-sm px-2.5 py-1.5 text-xs whitespace-pre-wrap', e.status === 'disputed' ? 'bg-[#FEE500] text-black' : 'text-muted-foreground')}>
                    {e.decidedByName}: “{e.decideNote}”
                  </span>
                )}
                {e.kind === 'charge' && e.note && <span className="text-xs whitespace-pre-wrap text-muted-foreground">{t.fin.sdAnswerShown(e.note)}</span>}
                <span className="flex flex-wrap items-center gap-3 text-xs">
                  {versions.length > 0 ? (
                    <InvoiceVersionLinks versions={versions} city={e.city ?? ''} />
                  ) : (
                    <EvidenceLinks files={e.files} label={e.kind === 'charge' ? t.fin.viewInvoice : t.fin.viewReceipt} icon={FileText} />
                  )}
                </span>
                {e.kind === 'charge' && e.status === 'disputed' && (
                  <div className="flex flex-col gap-2 border-t pt-2">
                    <p className="text-xs text-muted-foreground">{t.fin.sdHint}</p>
                    <label className="flex flex-col gap-1 text-xs font-medium">
                      {t.fin.sdAnswer}
                      <Textarea
                        value={answer}
                        placeholder={t.fin.sdAnswerPh}
                        onChange={(ev) => setAnswers((a) => ({ ...a, [e.id]: ev.target.value }))}
                        className="min-h-20 text-sm font-normal"
                      />
                    </label>
                    <span className="flex flex-wrap gap-2">
                      <Button
                        size="sm"
                        disabled={busy || !answer.trim()}
                        onClick={async () => {
                          setBusy(true)
                          const ok = await ledger.answerDispute(e.id, answer.trim())
                          setBusy(false)
                          if (ok) setAnswers((a) => ({ ...a, [e.id]: '' }))
                        }}
                      >
                        <Send aria-hidden="true" />
                        {t.fin.sdSend}
                      </Button>
                      <Button size="sm" variant="outline" onClick={onOpenBooking}>
                        <ShieldCheck aria-hidden="true" />
                        {t.fin.sdOpenBooking}
                      </Button>
                    </span>
                  </div>
                )}
              </li>
            )
          })}
        </ul>
      </DialogContent>
    </Dialog>
  )
}
