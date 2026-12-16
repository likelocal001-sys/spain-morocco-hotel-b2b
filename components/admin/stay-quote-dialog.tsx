'use client'

// The hotel's quote for one booking: the rates for these dates, the deposit it asks for and its email (as the
// agency will see it), checked like the hotel rates before anything is saved.
import { useRef, useState } from 'react'
import { ClipboardPaste, FileCheck2, Paperclip } from 'lucide-react'
import { toast } from 'sonner'
import { ChoiceButtons } from '@/components/choice-buttons'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { staffRef } from '@/lib/assignee'
import { downloadAttachment, uploadAttachment, validateAttachment } from '@/lib/attachments'
import { confirmSchedule } from '@/lib/confirm-mail'
import { formatDate, formatEUR, nightsBetween } from '@/lib/format'
import { checkQuote, depositOf, stayTotal, type QuoteDraft, type QuoteProblem } from '@/lib/stay-quote'
import { useApp } from '@/lib/store'
import type { AttachedFile, Hotel, Reservation, RoomType, Stay, StayNegotiation } from '@/lib/types'
import { cn } from '@/lib/utils'

const TYPES: RoomType[] = ['single', 'twin', 'triple']

/** What a saved quote writes onto the stay's negotiation. */
export type QuotePatch = Pick<StayNegotiation, 'rates' | 'rate' | 'deposit' | 'quote' | 'confirmBy'>

const num = (v: string) => (v.trim() === '' ? undefined : Number(v))

/** On the confirmation schedule the agency answers by D-30 (lib/confirm-mail.ts); that date is offered first. */
function defaultConfirmBy(r: Reservation) {
  const s = confirmSchedule(r)
  return s.auto && s.autoOn >= new Date().toISOString().slice(0, 10) ? s.autoOn : undefined
}

export function StayQuoteDialog({
  reservation,
  stay,
  hotel,
  saveLabel,
  notice,
  blockEvidence,
  onSave,
  onClose,
}: {
  reservation: Reservation
  stay: Stay
  hotel: Hotel
  saveLabel?: string
  /** Why the dialog opened (e.g. the block is being secured and the agency will be asked to confirm). */
  notice?: string
  /** The hotel's block confirmation just attached (internal): shown as the first of the two captures. */
  blockEvidence?: AttachedFile
  onSave: (patch: QuotePatch) => void | Promise<unknown>
  onClose: () => void
}) {
  const { t, lang, profile } = useApp()
  const current = reservation.negotiation?.[stay.id]
  const rooms = reservation.rooms
  const used = TYPES.filter((k) => rooms[k] > 0)
  const nights = nightsBetween(stay.checkIn, stay.checkOut)
  // A quote already given for this booking is shown again; otherwise the rates start empty, so the rates of
  // these dates are always typed from the hotel's email (the usual rate is shown next to each box).
  const [draft, setDraft] = useState<QuoteDraft>(() =>
    current?.quote
      ? {
          rates: Object.fromEntries(used.map((k) => [k, current.rates?.[k] ?? current.rate])),
          depositChoice: (current.deposit ?? 0) > 0 ? 'yes' : 'none',
          depositPercent: (current.deposit ?? 0) > 0 ? current.deposit : undefined,
          evidence: current.quote.evidence,
          mailUrl: current.quote.mailUrl,
          confirmBy: current.confirmBy,
        }
      : { rates: {}, confirmBy: defaultConfirmBy(reservation) },
  )
  const key = JSON.stringify(draft)
  const [confirmedKey, setConfirmedKey] = useState<string | null>(null)
  const confirmed = confirmedKey === key
  const [tried, setTried] = useState(false)
  const [saving, setSaving] = useState(false)
  const problems = checkQuote(draft, rooms, confirmed, stay.checkIn)
  const has = (code: QuoteProblem['code']) => tried && problems.some((p) => p.code === code)
  const rateBad = (k: RoomType) => tried && problems.some((p) => (p.code === 'rate' || p.code === 'rateRange') && p.type === k)
  const total = stayTotal(draft.rates, rooms, nights)
  const deposit = depositOf(draft)

  const P = t.sq.problem
  const room = (k: RoomType) => t.rtRoom[k]
  const describe = (p: QuoteProblem) => {
    switch (p.code) {
      case 'rate':
        return P.rate(room(p.type))
      case 'rateRange':
        return P.rateRange(room(p.type), formatEUR(p.value, lang))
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
        rates: Object.fromEntries(used.map((k) => [k, draft.rates[k]])),
        rate: undefined,
        deposit,
        confirmBy: draft.confirmBy,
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
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{t.sq.title}</DialogTitle>
          <DialogDescription>
            {t.sq.intro(reservation.groupName, hotel.nameEs)} · {formatDate(stay.checkIn, lang)} – {formatDate(stay.checkOut, lang)} ({nights}
            {t.nightsUnit})
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-col gap-4">
          {notice && (
            <p role="note" className="rounded-md bg-primary/10 px-3 py-2 text-xs font-medium text-pretty">
              {notice}
            </p>
          )}
          <fieldset className="flex flex-col gap-2">
            <legend className="mb-1 text-xs font-semibold">{t.sq.rates}</legend>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
              {used.map((k) => {
                const v = draft.rates[k]
                const db = hotel.rates?.[k]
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
                      value={v ?? ''}
                      aria-invalid={rateBad(k) || undefined}
                      onChange={(e) => setDraft((d) => ({ ...d, rates: { ...d.rates, [k]: num(e.target.value) } }))}
                      className="h-8 font-mono"
                    />
                    <span className={cn('text-[10px]', db != null && v != null && v !== db ? 'font-semibold text-primary' : 'text-muted-foreground')}>
                      {db == null ? t.sq.noDbRate : `${t.sq.dbRate(formatEUR(db, lang))}${v == null ? '' : ` · ${v === db ? t.sq.sameAsDb : t.sq.special}`}`}
                    </span>
                  </div>
                )
              })}
            </div>
          </fieldset>

          <fieldset className="flex flex-col gap-1.5 border-t pt-3">
            <legend className={cn('mb-1 text-xs font-semibold', (has('deposit') || has('depositPercent')) && 'text-destructive')}>{t.sq.deposit}</legend>
            <div className="flex flex-wrap items-center gap-2">
              <ChoiceButtons
                size="xs"
                label={t.sq.deposit}
                value={draft.depositChoice}
                invalid={has('deposit')}
                options={[
                  { value: 'none', label: t.sq.depositNone },
                  { value: 'yes', label: t.sq.depositYes },
                ]}
                onChange={(v) => setDraft((d) => ({ ...d, depositChoice: v }))}
              />
              {draft.depositChoice === 'yes' && (
                <>
                  <Input
                    type="number"
                    min={1}
                    max={100}
                    aria-label={t.sq.depositPercent}
                    value={draft.depositPercent ?? ''}
                    onChange={(e) => setDraft((d) => ({ ...d, depositPercent: num(e.target.value) }))}
                    aria-invalid={has('depositPercent') || undefined}
                    className="h-8 w-20 font-mono"
                  />
                  <span className="text-xs text-muted-foreground">{t.sq.depositPercent}</span>
                </>
              )}
            </div>
          </fieldset>

          <div className="flex flex-col gap-1 border-t pt-3">
            <Label htmlFor="sq-confirm-by" className={cn('text-xs font-semibold', (has('confirmBy') || has('confirmByRange')) && 'text-destructive')}>
              {t.sq.confirmBy}
            </Label>
            <Input
              id="sq-confirm-by"
              type="date"
              value={draft.confirmBy ?? ''}
              max={stay.checkIn}
              onChange={(e) => setDraft((d) => ({ ...d, confirmBy: e.target.value || undefined }))}
              aria-invalid={has('confirmBy') || has('confirmByRange') || undefined}
              className="h-8 w-44 font-mono text-xs"
            />
            <p className="text-[11px] text-muted-foreground">{t.sq.confirmByHint}</p>
          </div>

          {blockEvidence && (
            <div className="flex flex-col gap-1 border-t pt-3">
              <span className="text-xs font-semibold">{t.sq.blockEvidence}</span>
              <button
                type="button"
                onClick={() => void downloadAttachment(blockEvidence)}
                className="flex w-fit items-center gap-1 text-xs font-medium text-success hover:underline"
              >
                <FileCheck2 className="size-3.5" aria-hidden="true" />
                {blockEvidence.name}
              </button>
            </div>
          )}
          <div className="flex flex-col gap-1.5 border-t pt-3">
            <span className={cn('text-xs font-semibold', has('evidence') && 'text-destructive')}>
              {blockEvidence ? `② ${t.sq.evidence}` : t.sq.evidence}
            </span>
            <p className="text-[11px] text-muted-foreground">{t.sq.evidenceHint}</p>
            <div className="flex flex-wrap items-center gap-2">
              <input
                ref={evidenceRef}
                type="file"
                accept=".pdf,.png,.jpg,.jpeg,.webp"
                className="sr-only"
                aria-label={t.sq.evidence}
                onChange={(e) => {
                  void attachEvidence(e.target.files?.[0])
                  e.target.value = ''
                }}
              />
              <Button type="button" size="sm" variant="outline" disabled={uploading} onClick={() => evidenceRef.current?.click()}>
                <Paperclip aria-hidden="true" />
                {t.rtEvidencePick}
              </Button>
              {blockEvidence && draft.evidence?.path !== blockEvidence.path && (
                // The hotel often answers the conditions and the block in one email.
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  title={t.sq.sameMailHint}
                  onClick={() => setDraft((d) => ({ ...d, evidence: blockEvidence }))}
                >
                  {t.sq.sameMail}
                </Button>
              )}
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
                {used.map((k) => `${room(k)} ${formatEUR(draft.rates[k], lang)} × ${rooms[k]}`).join(' · ')}{' '}
                <span className="font-sans text-muted-foreground">({t.rtPerRoom})</span>
              </p>
              {total != null && (
                <p className="text-xs">
                  {t.sq.total(nights)}: <span className="font-mono font-semibold">{formatEUR(total, lang)}</span>
                </p>
              )}
              {draft.confirmBy && (
                <p className="text-xs">
                  {t.sq.confirmBy}: <span className="font-mono font-semibold">{formatDate(draft.confirmBy, lang)}</span>
                </p>
              )}
              <p className="text-xs font-medium">
                {deposit > 0 ? t.sq.depositAmount(deposit, total != null ? formatEUR(Math.round(total * deposit) / 100, lang) : '') : t.sq.noDeposit}
              </p>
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
