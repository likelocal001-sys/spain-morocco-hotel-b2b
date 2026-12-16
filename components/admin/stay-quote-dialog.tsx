'use client'

// The hotel's quote for one booking: the rates for these dates and its payment and cancellation terms,
// entered from the hotel's email and checked like the hotel rates before anything is saved.
import { useRef, useState } from 'react'
import { ClipboardPaste, FileCheck2, Paperclip, Plus, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import { ChoiceButtons } from '@/components/choice-buttons'
import { StayTermsSummary } from '@/components/stay-terms-summary'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { staffRef } from '@/lib/assignee'
import { downloadAttachment, uploadAttachment, validateAttachment } from '@/lib/attachments'
import { formatDate, formatEUR, getStays, nightsBetween } from '@/lib/format'
import {
  checkQuote,
  emptyTerms,
  finalTerms,
  STANDARD_TERMS,
  stayTotal,
  type QuoteDraft,
  type QuoteProblem,
  type TermsDraft,
} from '@/lib/stay-quote'
import { useApp } from '@/lib/store'
import type { Hotel, Reservation, RoomType, Stay, StayNegotiation } from '@/lib/types'
import { cn } from '@/lib/utils'

const TYPES: RoomType[] = ['single', 'twin', 'triple']

/** What a saved quote writes onto the stay's negotiation. */
export type QuotePatch = Pick<StayNegotiation, 'rates' | 'rate' | 'terms' | 'quote'>

const num = (v: string) => (v.trim() === '' ? NaN : Number(v))
const yesNo = (v?: boolean) => (v == null ? undefined : v ? 'yes' : 'no')

export function StayQuoteDialog({
  reservation,
  stay,
  hotel,
  saveLabel,
  onSave,
  onClose,
}: {
  reservation: Reservation
  stay: Stay
  hotel: Hotel
  saveLabel?: string
  onSave: (patch: QuotePatch) => void | Promise<void>
  onClose: () => void
}) {
  const { t, lang, profile } = useApp()
  const current = reservation.negotiation?.[stay.id]
  const rooms = reservation.rooms
  const nights = nightsBetween(stay.checkIn, stay.checkOut)
  // Rates already quoted for this booking, else the hotel's usual rates to start from (to be checked).
  const [draft, setDraft] = useState<QuoteDraft>(() => ({
    rates: Object.fromEntries(
      TYPES.filter((k) => rooms[k] > 0).map((k) => [k, current?.rates?.[k] ?? current?.rate ?? hotel.rates?.[k]]),
    ) as QuoteDraft['rates'],
    terms: current?.terms ? { ...current.terms, payments: [...current.terms.payments], cancellation: [...current.terms.cancellation] } : emptyTerms(),
    evidence: current?.quote?.evidence,
    mailUrl: current?.quote?.mailUrl,
  }))
  const key = JSON.stringify(draft)
  const [confirmedKey, setConfirmedKey] = useState<string | null>(null)
  const confirmed = confirmedKey === key
  const [tried, setTried] = useState(false)
  const [saving, setSaving] = useState(false)
  const problems = checkQuote(draft, rooms, confirmed)
  const has = (code: QuoteProblem['code'], index?: number) =>
    tried && problems.some((p) => p.code === code && (index == null || !('index' in p) || p.index === index))
  const total = stayTotal(draft.rates, rooms, nights)

  const setTerms = (patch: Partial<TermsDraft>) => setDraft((d) => ({ ...d, terms: { ...d.terms, ...patch } }))
  const setPayment = (i: number, patch: Partial<TermsDraft['payments'][number]>) =>
    setTerms({ payments: draft.terms.payments.map((p, j) => (j === i ? { ...p, ...patch } : p)) })
  const setCancel = (i: number, patch: Partial<TermsDraft['cancellation'][number]>) =>
    setTerms({ cancellation: draft.terms.cancellation.map((c, j) => (j === i ? { ...c, ...patch } : c)) })

  const P = t.sq.problem
  const room = (k: RoomType) => t.rtRoom[k]
  const describe = (p: QuoteProblem) => {
    switch (p.code) {
      case 'rate':
        return P.rate(room(p.type))
      case 'rateRange':
        return P.rateRange(room(p.type), formatEUR(p.value, lang))
      case 'paymentPercent':
        return P.paymentPercent(p.index + 1)
      case 'paymentDays':
        return P.paymentDays(p.index + 1)
      case 'paymentOrder':
        return P.paymentOrder(p.index + 1)
      case 'cancelStep':
        return P.cancelStep(p.index + 1)
      case 'cancelOrder':
        return P.cancelOrder(p.index + 1)
      default:
        return P[p.code]
    }
  }

  const evidenceRef = useRef<HTMLInputElement>(null)
  const [uploading, setUploading] = useState(false)
  async function attachEvidence(file: File | undefined) {
    if (!file) return
    const problem = validateAttachment(file, 'evidence')
    if (problem) return void toast.error(problem === 'type' ? t.evidenceFileError : t.errFileSize)
    setUploading(true)
    try {
      const evidence = await uploadAttachment(file, 'evidence')
      setDraft((d) => ({ ...d, evidence }))
      toast.success(t.rtEvidenceAttached)
    } catch {
      toast.error(t.uploadFailed)
    } finally {
      setUploading(false)
    }
  }

  async function save() {
    setTried(true)
    if (problems.length) return
    setSaving(true)
    try {
      const by = staffRef(profile)
      await onSave({
        rates: Object.fromEntries(TYPES.filter((k) => rooms[k] > 0).map((k) => [k, draft.rates[k]])),
        rate: undefined,
        terms: finalTerms(draft.terms),
        quote: {
          at: new Date().toISOString(),
          byId: by.id,
          byName: by.name,
          evidence: draft.evidence,
          ...(draft.mailUrl?.trim() ? { mailUrl: draft.mailUrl.trim() } : {}),
        },
      })
      onClose()
    } finally {
      setSaving(false)
    }
  }

  const complete = problems.every((p) => p.code === 'confirm')
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{t.sq.title}</DialogTitle>
          <DialogDescription>
            {t.sq.intro(reservation.groupName, hotel.nameEs)} · {formatDate(stay.checkIn, lang)} – {formatDate(stay.checkOut, lang)} ({nights}
            {t.nightsUnit})
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-col gap-4">
          <fieldset className="flex flex-col gap-2">
            <legend className="mb-1 text-xs font-semibold">{t.sq.rates}</legend>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
              {TYPES.filter((k) => rooms[k] > 0).map((k) => {
                const v = draft.rates[k]
                const db = hotel.rates?.[k]
                const bad = has('rate') && problems.some((p) => (p.code === 'rate' || p.code === 'rateRange') && p.type === k)
                return (
                  <div key={k} className="flex flex-col gap-1">
                    <Label htmlFor={`sq-${k}`} className="flex justify-between text-xs font-normal">
                      {room(k)}
                      <span className="font-mono text-muted-foreground">
                        {rooms[k]}
                        {t.roomsSuffix}
                      </span>
                    </Label>
                    <Input
                      id={`sq-${k}`}
                      type="number"
                      inputMode="decimal"
                      min={0}
                      placeholder={t.ratePlaceholder}
                      value={v == null || Number.isNaN(v) ? '' : v}
                      aria-invalid={bad || (tried && problems.some((p) => (p.code === 'rate' || p.code === 'rateRange') && p.type === k)) || undefined}
                      onChange={(e) => setDraft((d) => ({ ...d, rates: { ...d.rates, [k]: num(e.target.value) } }))}
                      className="h-8 font-mono"
                    />
                    <span className={cn('text-[10px]', db != null && v != null && v !== db ? 'font-semibold text-primary' : 'text-muted-foreground')}>
                      {db == null ? t.sq.noDbRate : `${t.sq.dbRate(formatEUR(db, lang))} · ${v === db ? t.sq.sameAsDb : t.sq.special}`}
                    </span>
                  </div>
                )
              })}
            </div>
          </fieldset>

          <fieldset className="flex flex-col gap-2 border-t pt-3">
            <legend className="sr-only">{t.sq.payments}</legend>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className={cn('text-xs font-semibold', (has('payments') || has('paymentLast')) && 'text-destructive')}>{t.sq.payments}</span>
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-7 px-2 text-xs"
                onClick={() => {
                  setDraft((d) => ({ ...d, terms: { ...STANDARD_TERMS, note: d.terms.note } }))
                  toast.info(t.sq.standardDone)
                }}
              >
                {t.sq.standard}
              </Button>
            </div>
            <p className="text-[11px] text-muted-foreground">{t.sq.paymentsHint}</p>
            <ol className="flex flex-col gap-1.5">
              {draft.terms.payments.map((p, i) => (
                <li key={i} className="flex flex-wrap items-center gap-2">
                  <span className="w-5 font-mono text-xs text-muted-foreground">{i + 1}.</span>
                  {i === 0 ? (
                    <ChoiceButtons
                      size="xs"
                      label={`${t.sq.payments} ${i + 1}`}
                      value={p.daysBefore === null ? 'booking' : 'days'}
                      options={[
                        { value: 'booking', label: t.sq.atBooking },
                        { value: 'days', label: t.sq.daysBefore },
                      ]}
                      onChange={(v) => setPayment(i, { daysBefore: v === 'booking' ? null : NaN })}
                    />
                  ) : null}
                  {p.daysBefore !== null && (
                    <Input
                      type="number"
                      min={0}
                      aria-label={`${t.sq.daysBefore} (${i + 1})`}
                      value={Number.isNaN(p.daysBefore) ? '' : p.daysBefore}
                      onChange={(e) => setPayment(i, { daysBefore: num(e.target.value) })}
                      aria-invalid={has('paymentDays', i) || has('paymentOrder', i) || undefined}
                      className="h-8 w-20 font-mono"
                    />
                  )}
                  {p.daysBefore !== null && <span className="text-xs text-muted-foreground">{t.sq.daysBefore.replace('~', '').trim()}</span>}
                  <Input
                    type="number"
                    min={1}
                    max={100}
                    aria-label={`${t.sq.percentPaid} (${i + 1})`}
                    value={Number.isNaN(p.percent) ? '' : p.percent}
                    onChange={(e) => setPayment(i, { percent: num(e.target.value) })}
                    aria-invalid={has('paymentPercent', i) || has('paymentOrder', i) || undefined}
                    className="h-8 w-20 font-mono"
                  />
                  <span className="text-xs text-muted-foreground">%</span>
                  {i > 0 && (
                    <Button
                      type="button"
                      size="icon"
                      variant="ghost"
                      className="size-7"
                      aria-label={`${t.sq.remove} ${i + 1}`}
                      onClick={() => setTerms({ payments: draft.terms.payments.filter((_, j) => j !== i) })}
                    >
                      <Trash2 aria-hidden="true" />
                    </Button>
                  )}
                </li>
              ))}
            </ol>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="h-7 w-fit px-2 text-xs"
              onClick={() => setTerms({ payments: [...draft.terms.payments, { percent: NaN, daysBefore: NaN }] })}
            >
              <Plus aria-hidden="true" />
              {t.sq.addPayment}
            </Button>
            <div className="flex flex-col gap-1">
              <span className={cn('text-xs', has('deposit') && 'text-destructive')}>{t.sq.deposit}</span>
              <ChoiceButtons
                size="xs"
                label={t.sq.deposit}
                value={yesNo(draft.terms.depositNonRefundable)}
                invalid={has('deposit')}
                options={[
                  { value: 'yes', label: t.sq.yes },
                  { value: 'no', label: t.sq.no },
                ]}
                onChange={(v) => setTerms({ depositNonRefundable: v === 'yes' })}
              />
            </div>
            <div className="flex flex-col gap-1">
              <span className={cn('text-xs', has('autoCancel') && 'text-destructive')}>{t.sq.autoCancel}</span>
              <ChoiceButtons
                size="xs"
                label={t.sq.autoCancel}
                value={yesNo(draft.terms.autoCancel)}
                invalid={has('autoCancel')}
                options={[
                  { value: 'yes', label: t.sq.yes },
                  { value: 'no', label: t.sq.no },
                ]}
                onChange={(v) => setTerms({ autoCancel: v === 'yes' })}
              />
            </div>
          </fieldset>

          <fieldset className="flex flex-col gap-2 border-t pt-3">
            <legend className="sr-only">{t.sq.cancelFees}</legend>
            <span className={cn('text-xs font-semibold', (has('cancelFees') || has('cancelSteps')) && 'text-destructive')}>{t.sq.cancelFees}</span>
            <ChoiceButtons
              size="xs"
              label={t.sq.cancelFees}
              value={yesNo(draft.terms.cancelFees)}
              invalid={has('cancelFees')}
              options={[
                { value: 'yes', label: t.sq.cancelYes },
                { value: 'no', label: t.sq.cancelNo },
              ]}
              onChange={(v) =>
                setTerms({
                  cancelFees: v === 'yes',
                  cancellation: v === 'yes' && !draft.terms.cancellation.length ? [{ fromDays: NaN, percent: NaN }] : draft.terms.cancellation,
                })
              }
            />
            {draft.terms.cancelFees && (
              <>
                <ol className="flex flex-col gap-1.5">
                  {draft.terms.cancellation.map((c, i) => (
                    <li key={i} className="flex flex-wrap items-center gap-2">
                      <span className="w-5 font-mono text-xs text-muted-foreground">{i + 1}.</span>
                      <Input
                        type="number"
                        min={0}
                        aria-label={`${t.sq.cancelFrom} (${i + 1})`}
                        value={Number.isNaN(c.fromDays) ? '' : c.fromDays}
                        onChange={(e) => setCancel(i, { fromDays: num(e.target.value) })}
                        aria-invalid={has('cancelStep', i) || has('cancelOrder', i) || undefined}
                        className="h-8 w-20 font-mono"
                      />
                      <span className="text-xs text-muted-foreground">{t.sq.cancelFrom.replace('~', '').trim()}</span>
                      <Input
                        type="number"
                        min={1}
                        max={100}
                        aria-label={`${t.sq.cancelPercent} (${i + 1})`}
                        value={Number.isNaN(c.percent) ? '' : c.percent}
                        onChange={(e) => setCancel(i, { percent: num(e.target.value) })}
                        aria-invalid={has('cancelStep', i) || has('cancelOrder', i) || undefined}
                        className="h-8 w-20 font-mono"
                      />
                      <span className="text-xs text-muted-foreground">{t.sq.cancelPercent}</span>
                      <Button
                        type="button"
                        size="icon"
                        variant="ghost"
                        className="size-7"
                        aria-label={`${t.sq.remove} ${i + 1}`}
                        onClick={() => setTerms({ cancellation: draft.terms.cancellation.filter((_, j) => j !== i) })}
                      >
                        <Trash2 aria-hidden="true" />
                      </Button>
                    </li>
                  ))}
                </ol>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="h-7 w-fit px-2 text-xs"
                  onClick={() => setTerms({ cancellation: [...draft.terms.cancellation, { fromDays: NaN, percent: NaN }] })}
                >
                  <Plus aria-hidden="true" />
                  {t.sq.addCancel}
                </Button>
              </>
            )}
            <div className="flex flex-col gap-1">
              <span className={cn('text-xs', has('changes') && 'text-destructive')}>{t.sq.changes}</span>
              <ChoiceButtons
                size="xs"
                label={t.sq.changes}
                value={yesNo(draft.terms.changesOnRequest)}
                invalid={has('changes')}
                options={[
                  { value: 'yes', label: t.sq.yes },
                  { value: 'no', label: t.sq.no },
                ]}
                onChange={(v) => setTerms({ changesOnRequest: v === 'yes' })}
              />
            </div>
            <Label htmlFor="sq-note" className="text-xs">
              {t.sq.note}
            </Label>
            <Textarea id="sq-note" rows={2} value={draft.terms.note ?? ''} onChange={(e) => setTerms({ note: e.target.value })} className="text-xs" />
          </fieldset>

          <div className="flex flex-col gap-1.5 border-t pt-3">
            <span className={cn('text-xs font-semibold', has('evidence') && 'text-destructive')}>{t.rtEvidence}</span>
            <p className="text-[11px] text-muted-foreground">{t.rtEvidenceHint}</p>
            <div className="flex flex-wrap items-center gap-2">
              <input
                ref={evidenceRef}
                type="file"
                accept=".pdf,.png,.jpg,.jpeg,.webp"
                className="sr-only"
                aria-label={t.rtEvidence}
                onChange={(e) => {
                  void attachEvidence(e.target.files?.[0])
                  e.target.value = ''
                }}
              />
              <Button type="button" size="sm" variant="outline" disabled={uploading} onClick={() => evidenceRef.current?.click()}>
                <Paperclip aria-hidden="true" />
                {t.rtEvidencePick}
              </Button>
              <div
                role="button"
                tabIndex={0}
                aria-label={t.rtEvidencePaste}
                onPaste={(e) => {
                  const file = [...e.clipboardData.items].find((i) => i.type.startsWith('image/'))?.getAsFile()
                  if (!file) return
                  e.preventDefault()
                  const ext = file.type === 'image/jpeg' ? 'jpg' : file.type.split('/')[1] || 'png'
                  void attachEvidence(new File([file], `cotizacion-${new Date().toISOString().slice(0, 10)}.${ext}`, { type: file.type }))
                }}
                className="flex min-w-40 flex-1 items-center justify-center gap-1.5 rounded-md border-2 border-dashed px-3 py-1.5 text-xs text-muted-foreground focus:border-primary focus:bg-secondary/50 focus:outline-none"
              >
                <ClipboardPaste className="size-3.5" aria-hidden="true" />
                {t.rtEvidencePaste}
              </div>
            </div>
            {draft.evidence && (
              <button
                type="button"
                onClick={() => draft.evidence && void downloadAttachment(draft.evidence)}
                className="flex w-fit items-center gap-1 text-xs font-medium text-success hover:underline"
              >
                <FileCheck2 className="size-3.5" aria-hidden="true" />
                {draft.evidence.name}
              </button>
            )}
            <Label htmlFor="sq-mail" className="mt-1 text-xs">
              {t.rtMailUrl}
            </Label>
            <Input
              id="sq-mail"
              type="url"
              inputMode="url"
              placeholder="https://outlook.office.com/mail/…"
              value={draft.mailUrl ?? ''}
              onChange={(e) => setDraft((d) => ({ ...d, mailUrl: e.target.value || undefined }))}
              aria-invalid={has('mailUrl') || undefined}
              className="h-8 text-xs"
            />
          </div>

          {complete && (
            <section aria-label={t.sq.summary} className="flex flex-col gap-1.5 rounded-md border-2 border-primary/30 bg-secondary/40 p-2.5">
              <h3 className="text-xs font-semibold">{t.sq.summary}</h3>
              <p className="font-mono text-xs">
                {TYPES.filter((k) => rooms[k] > 0)
                  .map((k) => `${room(k)} ${formatEUR(draft.rates[k], lang)} × ${rooms[k]}`)
                  .join(' · ')}{' '}
                <span className="font-sans text-muted-foreground">({t.rtPerRoom})</span>
              </p>
              {total != null && (
                <p className="text-xs">
                  {t.sq.total(nights)}: <span className="font-mono font-semibold">{formatEUR(total, lang)}</span>
                </p>
              )}
              <StayTermsSummary terms={finalTerms(draft.terms)} checkIn={stay.checkIn} total={total} />
              <label className="mt-1 flex items-start gap-2 text-xs font-medium">
                <Checkbox
                  checked={confirmed}
                  onCheckedChange={(on) => setConfirmedKey(on === true ? key : null)}
                  aria-invalid={has('confirm') || undefined}
                />
                {t.sq.confirm}
              </label>
              <p className="text-[11px] text-muted-foreground">{t.rtConfirmReset}</p>
            </section>
          )}

          {tried && problems.length > 0 && (
            <div role="alert" className="rounded-md border border-destructive/40 bg-destructive/5 p-2.5 text-xs">
              <p className="font-semibold text-destructive">{t.sq.missing}</p>
              <ul className="mt-1 list-disc pl-4">
                {problems.map((p, i) => (
                  <li key={i}>{describe(p)}</li>
                ))}
              </ul>
            </div>
          )}

          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={onClose}>
              {t.cancel}
            </Button>
            <Button type="button" onClick={() => void save()} disabled={saving || uploading}>
              {saveLabel ?? t.sq.save}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}

/** The stay's own rates and terms, for code that only has the reservation. */
export const stayQuote = (r: Reservation, stayId: string) => {
  const stay = getStays(r).find((s) => s.id === stayId)
  const n = r.negotiation?.[stayId]
  return stay && n?.terms ? { stay, terms: n.terms, quote: n.quote } : undefined
}
