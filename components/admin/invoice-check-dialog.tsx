'use client'

// Step 5: the hotel's invoice is only ticked once its total is typed and matches what the system expects (rates,
// free rooms, VAT). A difference blocks operations; only the manager may accept one, with the reason.
import { useState } from 'react'
import { AlertTriangle, CheckCircle2 } from 'lucide-react'
import { Money, useMoneyText } from '@/components/money'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { staffRef } from '@/lib/assignee'
import { cityCurrency } from '@/lib/currency'
import { expectedInvoice } from '@/lib/hotel-approval'
import { nightsBetween } from '@/lib/format'
import { billTerms, expectedCityTax, invoiceCauses, invoiceMatch, type InvoiceCause } from '@/lib/stay-bill'
import { useApp } from '@/lib/store'
import type { AttachedFile, Hotel, InvoiceCheck, Reservation, Stay } from '@/lib/types'
import { personsIn } from '@/lib/hotel-terms'
import { InvoiceReadingPanel } from './invoice-reading-panel'

export function InvoiceCheckDialog({
  reservation,
  stay,
  hotel,
  initial,
  files = [],
  onSave,
  onClose,
}: {
  reservation: Reservation
  stay: Stay
  hotel: Hotel
  initial?: InvoiceCheck
  /** The invoice files attached to the step: a PDF can be read by the AI. */
  files?: AttachedFile[]
  onSave: (check: InvoiceCheck) => void
  onClose: () => void
}) {
  const { t, lang, profile } = useApp()
  const cur = cityCurrency(stay.city)
  const money = useMoneyText()
  const bill = expectedInvoice(reservation, stay, hotel)
  const expected = bill?.total
  const terms = billTerms(hotel, reservation.negotiation?.[stay.id], stay.city)
  const tax = expectedCityTax(terms.cityTax, reservation.rooms, nightsBetween(stay.checkIn, stay.checkOut))
  const [text, setText] = useState(initial?.total != null ? String(initial.total) : '')
  const [reason, setReason] = useState(initial?.mismatch?.reason ?? '')
  const [note, setNote] = useState(initial?.note ?? '')
  const value = text.trim() === '' ? undefined : Number(text.replace(',', '.'))
  const typed = value !== undefined && Number.isFinite(value) && value > 0
  // To the cent, VAT rounded on the whole or line by line.
  const matched = typed ? invoiceMatch(value, bill) : undefined
  const matches = matched !== undefined
  const causes = typed && bill && !matches ? invoiceCauses(value, bill, terms, tax?.amount) : []
  const admin = profile.role === 'admin'
  const canAccept = typed && !matches && admin && reason.trim().length >= 3

  const n = reservation.negotiation?.[stay.id]
  const readingContext = bill
    ? {
        bill,
        terms,
        rooms: reservation.rooms,
        rates: Object.fromEntries(bill.lines.map((l) => [l.type, l.rate])),
        pax: reservation.pax ?? personsIn(reservation.rooms),
        schedule: n?.depositSchedule?.length ? n.depositSchedule : n?.deposit ? [{ percent: n.deposit, due: '' }] : [],
      }
    : undefined

  function causeText(c: InvoiceCause) {
    switch (c.kind) {
      case 'rooms':
        return t.ic.cause.rooms(t.rtRoom[c.type], c.delta)
      case 'focMissing':
        return t.ic.cause.focMissing(t.rtRoom[c.type], c.rooms)
      case 'cityTax':
        return t.ic.cause.cityTax(money(c.amount, cur, lang))
      default:
        return t.ic.cause[c.kind]
    }
  }

  function save(accept: boolean) {
    if (!typed) return
    const by = staffRef(profile)
    onSave({
      total: Math.round(value * 100) / 100,
      ...(expected !== undefined ? { expected: matched ?? expected } : {}),
      ...(accept ? { mismatch: { reason: reason.trim(), byId: by.id, byName: by.name } } : {}),
      ...(note.trim() ? { note: note.trim().slice(0, 1000) } : {}),
    })
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t.ic.title}</DialogTitle>
          <DialogDescription>{t.ic.intro(hotel.nameEs)}</DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-3 text-xs">
          <InvoiceReadingPanel
            files={files}
            strip={[reservation.groupName, reservation.id]}
            context={readingContext}
            currency={cur}
            onTotal={(v) => setText(String(v))}
          />
          <div className="flex flex-col gap-1">
            <Label htmlFor="ic-total" className="text-xs font-semibold">
              {t.ic.total}
            </Label>
            <Input
              id="ic-total"
              type="number"
              inputMode="decimal"
              min={0}
              step="0.01"
              autoFocus
              value={text}
              onChange={(e) => setText(e.target.value)}
              className="h-9 w-44 font-mono"
            />
          </div>
          {bill ? (
            <div aria-label={t.ic.expected} className="flex flex-col gap-0.5 rounded-md border bg-muted/30 p-2 font-mono text-[11px]">
              <p className="font-sans text-xs font-semibold">{t.ic.expected}</p>
              {bill.lines.map((l) => (
                <p key={l.type}>{t.ic.line(t.rtRoom[l.type], l.rooms, money(l.rate, cur, lang), bill.nights, money(l.amount, cur, lang))}</p>
              ))}
              {bill.foc && (
                <p>
                  {bill.foc.place ? t.sq.focBedLine(bill.foc.rooms) : t.sq.focLine(bill.foc.rooms, t.rtRoom[bill.foc.type])} −{money(bill.foc.amount, cur, lang)}
                </p>
              )}
              {bill.vatAdded && (
                <p>
                  {t.sq.vatLine(bill.vatAdded.percent)} +{money(bill.vatAdded.amount, cur, lang)}
                </p>
              )}
              <p className="mt-0.5 border-t pt-0.5 text-xs font-bold">
                {t.ic.sum}: <Money amount={bill.total} currency={cur} lang={lang} />
              </p>
              {bill.altTotal !== undefined && <p className="font-sans text-muted-foreground">{t.ic.alt(money(bill.altTotal, cur, lang))}</p>}
              <p className="font-sans text-muted-foreground">{t.ic.exact}</p>
            </div>
          ) : null}

          {expected === undefined && (
            <p role="alert" className="rounded-md border border-destructive/50 bg-destructive/10 p-2 font-medium text-destructive">
              {t.ic.noExpected}
            </p>
          )}
          {matches && (
            <p role="status" className="flex items-center gap-1.5 rounded-md border border-success/50 bg-success/10 p-2 font-medium text-success">
              <CheckCircle2 className="size-4" aria-hidden="true" />
              {t.ic.match}
            </p>
          )}
          {typed && !matches && (
            <div role="alert" className="flex flex-col gap-1.5 rounded-md border border-destructive/50 bg-destructive/10 p-2">
              {expected !== undefined && (
                <p className="flex items-center gap-1.5 font-semibold text-destructive">
                  <AlertTriangle className="size-4" aria-hidden="true" />
                  {t.ic.mismatch(money(Math.abs(Math.round((value - expected) * 100) / 100), cur, lang))}
                </p>
              )}
              {causes.length > 0 ? (
                <>
                  <p className="font-semibold">{t.ic.likely}</p>
                  <ul className="list-disc pl-5">
                    {causes.map((c, i) => (
                      <li key={i}>{causeText(c)}</li>
                    ))}
                  </ul>
                </>
              ) : (
                <ul className="list-disc pl-5">
                  {t.ic.causes.map((c) => (
                    <li key={c}>{c}</li>
                  ))}
                </ul>
              )}
              <p className="font-medium">{t.ic.opsBlocked}</p>
            </div>
          )}
          {typed && !matches && admin && (
            <div className="flex flex-col gap-1">
              <Label htmlFor="ic-reason" className="text-xs font-semibold">
                {t.ic.reason}
              </Label>
              <Textarea id="ic-reason" value={reason} onChange={(e) => setReason(e.target.value)} rows={2} className="text-xs" />
            </div>
          )}

          <div className="flex flex-col gap-1">
            <Label htmlFor="ic-note" className="text-xs font-semibold">
              {t.ic.note}
            </Label>
            <Textarea
              id="ic-note"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              rows={2}
              maxLength={1000}
              placeholder={t.ic.notePh}
              className="text-xs"
            />
            <p className="text-[10px] text-muted-foreground">{t.ic.noteHint}</p>
          </div>

          <div className="flex flex-wrap justify-end gap-2">
            <Button type="button" variant="outline" size="sm" onClick={onClose}>
              {t.cancel}
            </Button>
            {typed && !matches && admin ? (
              <Button type="button" variant="destructive" size="sm" disabled={!canAccept} onClick={() => save(true)}>
                {t.ic.accept}
              </Button>
            ) : (
              <Button type="button" size="sm" disabled={!matches} onClick={() => save(false)}>
                {t.sq.save}
              </Button>
            )}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}
