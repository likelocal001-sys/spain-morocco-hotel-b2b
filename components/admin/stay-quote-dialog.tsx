'use client'

// The hotel's quote for one booking: the rates for these dates, the deposit it asks for and its email (as the
// agency will see it), checked like the hotel rates before anything is saved.
import { useEffect, useRef, useState } from 'react'
import { ClipboardPaste, Paperclip, Plus, X } from 'lucide-react'
import { EvidenceFileList, MAX_CAPTURES, splitFiles } from '@/components/evidence-links'
import { toast } from 'sonner'
import { ChoiceButtons } from '@/components/choice-buttons'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { staffRef } from '@/lib/assignee'
import { uploadAttachment, validateAttachment } from '@/lib/attachments'
import { confirmSchedule } from '@/lib/confirm-mail'
import { recordFiles } from '@/lib/hotel-approval'
import { stayRooms, stayRoomsHeld } from '@/lib/stay-rooms'
import { formatRooms } from '@/lib/room-change'
import { formatDate, nightsBetween } from '@/lib/format'
import { cityCurrency, currencyLabel, currencyMessage, type Currency } from '@/lib/currency'
import { Money, useMoneyText } from '@/components/money'
import { noDepositGroup } from '@/lib/hotel-deposit'
import { checkQuote, depositOf, depositScheduleOf, type QuoteDraft, type QuoteProblem } from '@/lib/stay-quote'
import { billTerms, stayBill } from '@/lib/stay-bill'
import { fillEmptyHotelTerms, vatLabel } from '@/lib/hotel-terms'
import { useApp } from '@/lib/store'
import { ReleaseTermsFields, stageText, stagesToSave } from './release-terms-fields'
import { ConditionsReader } from './conditions-reader'
import { hotelTermsPatch } from '@/lib/release-terms'
import { withPriceLog } from '@/lib/hotel-price-log'
import { quoteDiffs, type QuoteDiff } from '@/lib/stay-quotes'
import { useStayQuotes } from './stay-quotes'
import type { AttachedFile, FocRule, Hotel, Reservation, RoomType, Stay, StayNegotiation } from '@/lib/types'
import { cn } from '@/lib/utils'

const TYPES: RoomType[] = ['single', 'twin', 'triple']

/** What a saved quote writes onto the stay's negotiation. */
export type QuotePatch = Pick<StayNegotiation, 'rates' | 'rate' | 'deposit' | 'depositSchedule' | 'quote' | 'confirmBy' | 'release' | 'vatIncluded' | 'board' | 'foc' | 'focNone' | 'cityTax'>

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
  blockFiles,
  onSave,
  onClose,
}: {
  reservation: Reservation
  stay: Stay
  hotel: Hotel
  saveLabel?: string
  /** Why the dialog opened (e.g. the block is being secured and the agency will be asked to confirm). */
  notice?: string
  /** The hotel's block confirmation just attached (internal, one or more screenshots): shown as ①. */
  blockFiles?: AttachedFile[]
  onSave: (patch: QuotePatch) => void | Promise<unknown>
  onClose: () => void
}) {
  const { t, lang, profile, saveHotel } = useApp()
  const cur = cityCurrency(stay.city)
  const money = useMoneyText()
  const current = reservation.negotiation?.[stay.id]
  // What this hotel holds (a room change not yet accepted by it is shown apart).
  const rooms = stayRooms(reservation, stay)
  const heldRooms = stayRoomsHeld(reservation, stay)
  const used = TYPES.filter((k) => rooms[k] > 0)
  const nights = nightsBetween(stay.checkIn, stay.checkOut)
  // A quote already given for this booking is shown again; otherwise the rates start empty, so the rates of
  // these dates are always typed from the hotel's email (the usual rate is shown next to each box).
  // Step 4: the hotel's conditions email just attached is the one the agency decides on.
  const fromBlock = blockFiles?.length ? splitFiles(blockFiles) : {}
  // The agency arranges this hotel group's deposit itself: none is entered here.
  const noDeposit = noDepositGroup(hotel)
  // FOC and city tax as this booking's email gives them: the quote's own when saved before, else the hotel's.
  const priceTerms = (() => {
    const focNone = current?.focNone ?? (current?.foc ? undefined : hotel.focNone)
    const tax = current?.cityTax ?? hotel.cityTax
    return {
      focNone,
      foc: focNone ? undefined : current?.foc ?? hotel.foc,
      cityTaxNone: tax ? !tax.amount && !tax.included : undefined,
      cityTax: tax && (tax.amount || tax.included) ? tax : undefined,
    }
  })()
  // The hotel's usual meals, offered until this email says otherwise.
  const hotelBoard: QuoteDraft['board'] =
    hotel.ratesIncludeBreakfast == null ? undefined : !hotel.ratesIncludeBreakfast ? 'ro' : hotel.ratesIncludeDinner ? 'hb' : 'bb'
  const [draft, setDraft] = useState<QuoteDraft>(() => {
    const start: QuoteDraft = current?.quote
      ? {
          rates: Object.fromEntries(used.map((k) => [k, current.rates?.[k] ?? current.rate])),
          depositChoice: (current.deposit ?? 0) > 0 ? 'yes' : 'none',
          // Payments saved before are shown again; an older quote has only the total %, its date still to type.
          depositParts:
            (current.deposit ?? 0) > 0
              ? current.depositSchedule?.length
                ? current.depositSchedule.map((p) => ({ ...p }))
                : [{ percent: current.deposit }]
              : undefined,
          vatIncluded: current.vatIncluded ?? hotel.ratesIncludeVat,
          board: current.board ?? hotelBoard,
          ...priceTerms,
          evidence: current.quote.evidence,
          extra: current.quote.extra,
          mailUrl: current.quote.mailUrl,
          confirmBy: current.confirmBy,
          // The same email again: its terms as typed. A new email (step 4) asks for them anew.
          ...(blockFiles?.length ? {} : { releaseDays: current.release?.days, cancelPolicy: current.release?.policy, penaltyStages: current.release?.stages }),
          ...fromBlock,
        }
      : {
          // Prices chosen from a candidate's answer for this group are offered; staff still check them against the email.
          rates: current?.ratesSource === 'candidate' ? Object.fromEntries(used.map((k) => [k, current.rates?.[k]])) : {},
          ...(current?.ratesSource === 'candidate' && current.deposit != null
            ? { depositChoice: current.deposit > 0 ? ('yes' as const) : ('none' as const), depositParts: current.deposit > 0 ? [{ percent: current.deposit }] : undefined }
            : {}),
          confirmBy: defaultConfirmBy(reservation),
          // The hotel's usual terms say whether its rates carry VAT; staff check it against this email.
          vatIncluded: hotel.ratesIncludeVat,
          board: current?.board ?? hotelBoard,
          ...priceTerms,
          ...fromBlock,
        }
    return noDeposit ? { ...start, depositChoice: 'none', depositParts: undefined } : start
  })
  // The answer chosen in the comparison table: its VAT and FOC fill in what is still empty, and what is typed
  // from the hotel's conditions email is checked against it.
  const { quotes } = useStayQuotes(reservation.id)
  const candidate = quotes.find((q) => q.stayId === stay.id && q.hotelId === hotel.id)
  const filled = useRef(false)
  useEffect(() => {
    if (!candidate || filled.current) return
    filled.current = true
    setDraft((d) => ({
      ...d,
      ...(!current?.quote && candidate.vatIncluded != null ? { vatIncluded: candidate.vatIncluded } : {}),
      ...(!current?.quote && !current?.board && candidate.board ? { board: candidate.board } : {}),
      ...(!current?.quote && candidate.foc && !d.focNone && !(d.foc?.every && d.foc?.free)
        ? { foc: { ...d.foc, every: candidate.foc.every, free: candidate.foc.free } }
        : {}),
    }))
  }, [candidate, current?.quote])
  const key = JSON.stringify(draft)
  const [confirmedKey, setConfirmedKey] = useState<string | null>(null)
  const confirmed = confirmedKey === key
  const [tried, setTried] = useState(false)
  const [saving, setSaving] = useState(false)
  const problems = checkQuote(draft, rooms, confirmed, stay.checkIn, undefined, cur)
  const has = (code: QuoteProblem['code']) => tried && problems.some((p) => p.code === code)
  const rateBad = (k: RoomType) => tried && problems.some((p) => (p.code === 'rate' || p.code === 'rateRange') && p.type === k)
  // What the invoice should come to: free rooms off, VAT added when these rates have none.
  const bill = stayBill(
    draft.rates,
    rooms,
    nights,
    billTerms(hotel, { vatIncluded: draft.vatIncluded, foc: draft.foc, focNone: draft.focNone, cityTax: draft.cityTax }, stay.city),
  )
  const total = bill?.total
  const deposit = depositOf(draft)
  const diffs = quoteDiffs(
    { rates: draft.rates, vatIncluded: draft.vatIncluded, board: draft.board, foc: draft.foc, focNone: draft.focNone, deposit: draft.depositChoice ? deposit : undefined },
    candidate,
    used,
  )

  const P = t.sq.problem
  const room = (k: RoomType) => t.rtRoom[k]
  const describe = (p: QuoteProblem) => {
    switch (p.code) {
      case 'rate':
        return P.rate(room(p.type))
      case 'rateRange':
        return currencyMessage((v) => P.rateRange(room(p.type), v), money(p.value, cur, lang), cur)
      default:
        return P[p.code]
    }
  }

  const boardName = (b: 'ro' | 'bb' | 'hb') => (b === 'ro' ? t.sq.boardRo : b === 'hb' ? t.sq.boardHb : t.sq.boardBb)
  const diffText = (d: QuoteDiff) => {
    const focText = (f?: { every: number; free: number }) => (f ? `${f.free}/${f.every}` : t.focBasisNone)
    switch (d.code) {
      case 'rate':
        return t.sq.diffRate(room(d.type), money(d.quoted, cur, lang), money(d.typed, cur, lang))
      case 'vat':
        return t.sq.diffVat(d.quoted ? t.rtIncluded : t.rtExtra, d.typed ? t.rtIncluded : t.rtExtra)
      case 'foc':
        return t.sq.diffFoc(focText(d.quoted), focText(d.typed))
      case 'deposit':
        return t.sq.diffDeposit(d.quoted, d.typed)
      case 'board':
        return t.sq.diffBoard(boardName(d.quoted), boardName(d.typed))
    }
  }

  const evidenceRef = useRef<HTMLInputElement>(null)
  const [uploading, setUploading] = useState(false)
  const files = recordFiles(draft)
  const setFiles = (next: AttachedFile[]) => setDraft((d) => ({ ...d, ...splitFiles(next) }))
  // Long emails take several screenshots: each file picked or pasted is added after the ones already there.
  async function attachEvidence(picked: File[]) {
    if (picked.length === 0) return
    const room = MAX_CAPTURES - files.length
    if (picked.length > room) toast.error(t.evidenceMany(MAX_CAPTURES))
    const take = picked.slice(0, Math.max(0, room))
    for (const file of take) {
      const problem = validateAttachment(file, 'evidence')
      if (problem) return void toast.error(problem === 'type' ? t.evidenceFileError : t.errFileSize)
    }
    if (take.length === 0) return
    setUploading(true)
    try {
      const uploaded: AttachedFile[] = []
      for (const file of take) uploaded.push(await uploadAttachment(file, 'evidence'))
      setDraft((d) => ({ ...d, ...splitFiles([...recordFiles(d), ...uploaded]) }))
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
        vatIncluded: draft.vatIncluded,
        board: draft.board,
        foc: draft.focNone ? undefined : draft.foc,
        focNone: draft.focNone || undefined,
        // "None" is kept as a zero tax, so the hotel's usual tax does not come back for this booking.
        cityTax: draft.cityTaxNone ? { amount: 0 } : draft.cityTax,
        deposit,
        depositSchedule: deposit > 0 ? depositScheduleOf(draft) : undefined,
        confirmBy: draft.confirmBy,
        release: {
          days: draft.releaseDays!,
          policy: draft.cancelPolicy!.trim(),
          ...(stagesToSave(draft.penaltyStages) ? { stages: stagesToSave(draft.penaltyStages) } : {}),
          at: new Date().toISOString(),
          byName: by.name,
        },
        quote: {
          at: new Date().toISOString(),
          byId: by.id,
          byName: by.name,
          evidence: draft.evidence,
          ...(draft.extra?.length ? { extra: draft.extra } : {}),
          ...(draft.mailUrl?.trim() ? { mailUrl: draft.mailUrl.trim() } : {}),
        },
      })
      // The hotel's record follows its latest email, keeping its season table and full terms sheet; its notes
      // keep every price it gave, by date.
      const patch = hotelTermsPatch(hotel, draft.releaseDays!, draft.cancelPolicy!.trim())
      const termed = patch ? { ...hotel, ...patch } : hotel
      const logged = withPriceLog(termed, {
        on: new Date().toISOString().slice(0, 10),
        group: reservation.groupName,
        checkIn: stay.checkIn,
        checkOut: stay.checkOut,
        rates: Object.fromEntries(used.map((k) => [k, draft.rates[k]])),
        currency: cur,
        board: draft.board ?? candidate?.board,
        vatIncluded: draft.vatIncluded,
        foc: draft.focNone ? undefined : draft.foc,
        focNone: draft.focNone,
        deposit,
        source: 'block',
        by: by.name,
      })
      // A hotel record with empty price fields gets them from this email (its filled fields are never changed).
      const fill = fillEmptyHotelTerms(logged ?? termed, {
        rates: Object.fromEntries(used.map((k) => [k, draft.rates[k]])),
        vatIncluded: draft.vatIncluded,
        board: draft.board,
        foc: draft.focNone ? undefined : draft.foc,
        focNone: draft.focNone,
        cityTax: draft.cityTaxNone ? { amount: 0 } : draft.cityTax,
        evidence: draft.evidence,
      })
      if (patch || logged || fill) saveHotel(fill?.hotel ?? logged ?? termed)
      if (fill) toast.info(t.sq.hotelFilled(fill.filled.map((f) => t.sq.hotelFields[f]).join(', ')), { duration: 8000 })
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
          {!current?.quote && current?.ratesSource === 'candidate' && (
            <p role="note" className="rounded-md bg-primary/10 px-3 py-2 text-xs font-medium text-pretty">
              {t.cq.ratesFromCandidate}
            </p>
          )}
          <ConditionsReader
            checkIn={stay.checkIn}
            strip={[reservation.groupName, reservation.id]}
            onRead={(patch) =>
              setDraft((d) => ({
                ...d,
                ...patch,
                rates: { ...d.rates, ...patch.rates },
                ...(noDeposit ? { depositChoice: d.depositChoice, depositParts: d.depositParts } : {}),
                ...(patch.foc ? { focNone: undefined } : {}),
                ...(patch.cityTax ? { cityTaxNone: undefined } : {}),
              }))
            }
          />
          <fieldset className="flex flex-col gap-2">
            <legend className="mb-1 text-xs font-semibold">{currencyLabel(t.sq.rates, cur)}</legend>
            {cur === 'MAD' && <p className="mb-1 text-[11px] font-medium text-brand">{t.madNotice}</p>}
            {heldRooms && (
              <p role="status" className="mb-1 rounded-sm border border-warning/60 bg-warning/10 px-2 py-1 text-[11px] font-medium">
                {t.sq.pendingRooms(formatRooms(heldRooms), formatRooms(rooms))}
              </p>
            )}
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
                      placeholder={currencyLabel(t.ratePlaceholder, cur)}
                      value={v ?? ''}
                      aria-invalid={rateBad(k) || undefined}
                      onChange={(e) => setDraft((d) => ({ ...d, rates: { ...d.rates, [k]: num(e.target.value) } }))}
                      className="h-8 font-mono"
                    />
                    <span className={cn('text-[10px]', db != null && v != null && v !== db ? 'font-semibold text-primary' : 'text-muted-foreground')}>
                      {db == null ? t.sq.noDbRate : `${t.sq.dbRate(money(db, cur, lang))}${v == null ? '' : ` · ${v === db ? t.sq.sameAsDb : t.sq.special}`}`}
                    </span>
                  </div>
                )
              })}
            </div>
            <div className="mt-1 flex flex-col gap-1">
              <span className={cn('text-xs font-medium', has('vat') && 'text-destructive')}>
                {t.sq.vat} · {vatLabel(hotel, t)}
              </span>
              <ChoiceButtons
                size="xs"
                label={t.sq.vat}
                value={draft.vatIncluded == null ? undefined : draft.vatIncluded ? 'included' : 'extra'}
                invalid={has('vat')}
                onChange={(v) => setDraft((d) => ({ ...d, vatIncluded: v === 'included' }))}
                options={[
                  { value: 'included', label: t.rtIncluded },
                  { value: 'extra', label: t.rtExtra },
                ]}
              />
              <p className="text-[11px] text-muted-foreground">{t.sq.vatHint}</p>
            </div>
            <div className="mt-1 flex flex-col gap-1">
              <span className={cn('text-xs font-medium', has('board') && 'text-destructive')}>{t.sq.boardTitle}</span>
              <ChoiceButtons
                size="xs"
                label={t.sq.boardTitle}
                value={draft.board}
                invalid={has('board')}
                onChange={(v) => setDraft((d) => ({ ...d, board: v }))}
                options={[
                  { value: 'ro', label: t.sq.boardRo },
                  { value: 'bb', label: t.sq.boardBb },
                  { value: 'hb', label: t.sq.boardHb },
                ]}
              />
              <p className="text-[11px] text-muted-foreground">{t.sq.boardHint}</p>
            </div>
            <QuotePriceTerms draft={draft} setDraft={setDraft} focBad={has('foc')} taxBad={has('cityTax')} />
          </fieldset>

          <fieldset className="flex flex-col gap-1.5 border-t pt-3">
            <legend className={cn('mb-1 text-xs font-semibold', (has('deposit') || has('depositPercent') || has('depositSum')) && 'text-destructive')}>{t.sq.deposit}</legend>
            {noDeposit ? (
              <div role="note" className="flex flex-col gap-1 rounded-md border border-warning/50 bg-warning/10 p-2 text-xs">
                <span className="font-semibold">
                  {t.sq.depositNone} · {t.noDepositTitle(noDeposit)}
                </span>
                <span className="text-muted-foreground">{t.noDepositWhy(noDeposit)}</span>
              </div>
            ) : (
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
                onChange={(v) =>
                  setDraft((d) => ({ ...d, depositChoice: v, depositParts: v === 'yes' && !d.depositParts?.length ? [{}] : d.depositParts }))
                }
              />
            </div>
            )}
            {!noDeposit && draft.depositChoice === 'yes' && (
              <DepositParts
                parts={draft.depositParts?.length ? draft.depositParts : [{}]}
                total={total}
                currency={cur}
                checkIn={stay.checkIn}
                invalid={{ percent: has('depositPercent') || has('depositSum'), due: has('depositDue') || has('depositDueRange') }}
                onChange={(parts) => setDraft((d) => ({ ...d, depositParts: parts }))}
              />
            )}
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

          <ReleaseTermsFields
            id="sq-release"
            files={recordFiles(draft)}
            hotel={hotel}
            checkIn={stay.checkIn}
            days={draft.releaseDays}
            policy={draft.cancelPolicy}
            stages={draft.penaltyStages}
            invalidDays={has('releaseDays')}
            invalidPolicy={has('cancelPolicy')}
            onChange={(v) => setDraft((d) => ({ ...d, releaseDays: v.days, cancelPolicy: v.policy, penaltyStages: v.stages }))}
          />

          <div className="flex flex-col gap-1.5 border-t pt-3">
            <span className={cn('text-xs font-semibold', has('evidence') && 'text-destructive')}>
              {t.sq.evidence}
            </span>
            <p className="text-[11px] text-muted-foreground">{t.sq.evidenceHint}</p>
            <p className="text-[11px] text-muted-foreground">{t.evidenceMultiHint}</p>
            <div className="flex flex-wrap items-center gap-2">
              <input
                ref={evidenceRef}
                type="file"
                accept=".pdf,.png,.jpg,.jpeg,.webp"
                multiple
                className="sr-only"
                aria-label={t.sq.evidence}
                onChange={(e) => {
                  const picked = [...(e.target.files ?? [])]
                  e.target.value = ''
                  void attachEvidence(picked)
                }}
              />
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={uploading || files.length >= MAX_CAPTURES}
                onClick={() => evidenceRef.current?.click()}
              >
                <Paperclip aria-hidden="true" />
                {uploading ? t.uploading : files.length ? t.evidenceAddMore : t.rtEvidencePick}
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
                  void attachEvidence([new File([file], `cotizacion-${new Date().toISOString().slice(0, 10)}-${files.length + 1}.${ext}`, { type: file.type })])
                }}
                className="flex min-w-40 flex-1 items-center justify-center gap-1.5 rounded-md border-2 border-dashed px-3 py-1.5 text-xs text-muted-foreground focus:border-primary focus:bg-secondary/50 focus:outline-none"
              >
                <ClipboardPaste className="size-3.5" aria-hidden="true" />
                {t.rtEvidencePaste}
              </div>
            </div>
            <EvidenceFileList files={files} onRemove={(i) => setFiles(files.filter((_, j) => j !== i))} />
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
                {used.map((k) => `${room(k)} ${money(draft.rates[k], cur, lang)} × ${rooms[k]}`).join(' · ')}{' '}
                <span className="font-sans text-muted-foreground">({t.rtPerRoom})</span>
              </p>
              {bill && (bill.foc || bill.vatAdded) && (
                <p className="text-xs">
                  {t.sq.gross}: <Money amount={bill.gross} currency={cur} lang={lang} className="font-mono" />
                  {bill.foc && (
                    <span className="text-success">
                      {' '}
                      · {bill.foc.place ? t.sq.focBedLine(bill.foc.rooms) : t.sq.focLine(bill.foc.rooms, room(bill.foc.type))} −<Money amount={bill.foc.amount} currency={cur} lang={lang} className="font-mono" />
                    </span>
                  )}
                  {bill.vatAdded && (
                    <span>
                      {' '}
                      · {t.sq.vatLine(bill.vatAdded.percent)} +<Money amount={bill.vatAdded.amount} currency={cur} lang={lang} className="font-mono" />
                    </span>
                  )}
                </p>
              )}
              {total != null && (
                <p className="text-xs">
                  {t.sq.total(nights)} · {t.sq.invoiceTotal}: <Money amount={total} currency={cur} lang={lang} className="font-mono font-semibold" />
                </p>
              )}
              {draft.confirmBy && (
                <p className="text-xs">
                  {t.sq.confirmBy}: <span className="font-mono font-semibold">{formatDate(draft.confirmBy, lang)}</span>
                </p>
              )}
              <p className="text-xs">
                {t.releaseDays}: <span className="font-mono font-semibold">D-{draft.releaseDays}</span>
                {stagesToSave(draft.penaltyStages)?.map((s) => ` · ${stageText(s, t, cur)}`)}
              </p>
              <p className="text-xs font-medium">
                {deposit > 0 ? t.sq.depositAmount(deposit, total != null ? money(Math.round(total * deposit) / 100, cur, lang) : '') : t.sq.noDeposit}
              </p>
              {deposit > 0 &&
                (depositScheduleOf(draft) ?? []).map((p, i, all) => (
                  <p key={i} className="font-mono text-[11px]">
                    {all.length > 1 ? `${t.sq.depositPart(i + 1)} ` : ''}
                    {p.percent}%{total != null ? ` = ${money(Math.round(total * p.percent) / 100, cur, lang)}` : ''} · {t.sq.depositDueShort}{' '}
                    {formatDate(p.due, lang)}
                  </p>
                ))}
              {diffs.length > 0 && (
                <div role="alert" className="rounded-sm border border-warning/60 bg-warning/10 px-2 py-1.5 text-[11px]">
                  <p className="font-semibold">{t.sq.diffTitle}</p>
                  <ul className="list-disc pl-4">
                    {diffs.map((d, i) => (
                      <li key={i}>{diffText(d)}</li>
                    ))}
                  </ul>
                  <p className="text-muted-foreground">{t.sq.diffHint}</p>
                </div>
              )}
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

type Part = NonNullable<QuoteDraft['depositParts']>[number]

/**
 * The deposit as the hotel asks for it: one line per payment (1st, 2nd, …), each a % of the total and the date to
 * pay by, its amount shown as typed; "+ 납부 추가" adds a payment. The total % and amount are under them.
 */
function DepositParts({
  parts,
  total,
  currency,
  checkIn,
  invalid,
  onChange,
}: {
  parts: Part[]
  total?: number
  currency: Currency
  checkIn: string
  invalid: { percent: boolean; due: boolean }
  onChange: (parts: Part[]) => void
}) {
  const { t, lang } = useApp()
  const money = useMoneyText()
  const set = (i: number, change: Partial<Part>) => onChange(parts.map((p, j) => (j === i ? { ...p, ...change } : p)))
  const sum = parts.reduce((s, p) => s + (p.percent ?? 0), 0)
  const amountOf = (pct?: number) => (total != null && pct ? money(Math.round(total * pct) / 100, currency, lang) : '')
  return (
    <div role="group" aria-label={t.sq.depositPayments} className="flex flex-col gap-1.5 rounded-md border bg-muted/30 p-2">
      <p className="text-[11px] text-muted-foreground">{t.sq.depositPartsHint}</p>
      <ol className="flex flex-col gap-1.5">
        {parts.map((p, i) => {
          const n = i + 1
          const late = Boolean(p.due && p.due > checkIn)
          return (
            <li key={i} className="flex flex-wrap items-center gap-2">
              <span className="w-10 shrink-0 text-xs font-semibold">{t.sq.depositPart(n)}</span>
              <Input
                type="number"
                min={1}
                max={100}
                aria-label={t.sq.depositPartPercent(n)}
                value={p.percent ?? ''}
                onChange={(e) => set(i, { percent: num(e.target.value) })}
                aria-invalid={(invalid.percent && (p.percent == null || p.percent < 1 || p.percent > 100 || sum > 100)) || undefined}
                className="h-8 w-20 font-mono"
              />
              <span className="text-xs text-muted-foreground">%</span>
              <Input
                type="date"
                max={checkIn}
                aria-label={t.sq.depositPartDue(n)}
                value={p.due ?? ''}
                onChange={(e) => set(i, { due: e.target.value || undefined })}
                aria-invalid={(invalid.due && (!p.due || late)) || undefined}
                className="h-8 w-40 font-mono text-xs"
              />
              <span className="min-w-20 font-mono text-xs tabular-nums">{amountOf(p.percent) && `= ${amountOf(p.percent)}`}</span>
              {parts.length > 1 && (
                <Button
                  type="button"
                  size="icon-xs"
                  variant="ghost"
                  aria-label={t.sq.depositPartRemove(n)}
                  onClick={() => onChange(parts.filter((_, j) => j !== i))}
                >
                  <X aria-hidden="true" />
                </Button>
              )}
            </li>
          )
        })}
      </ol>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Button type="button" size="xs" variant="outline" disabled={parts.length >= 6} onClick={() => onChange([...parts, {}])}>
          <Plus aria-hidden="true" />
          {t.sq.depositPartAdd}
        </Button>
        <span className={cn('text-xs font-semibold', sum > 100 && 'text-destructive')}>
          {t.sq.depositPartsTotal(sum, amountOf(sum))}
        </span>
      </div>
    </div>
  )
}

/** This email's free rooms and city tax: prefilled from the hotel, changed when this email says otherwise. */
function QuotePriceTerms({
  draft,
  setDraft,
  focBad,
  taxBad,
}: {
  draft: QuoteDraft
  setDraft: React.Dispatch<React.SetStateAction<QuoteDraft>>
  focBad: boolean
  taxBad: boolean
}) {
  const { t } = useApp()
  const foc = draft.foc
  const setFoc = (patch: Partial<FocRule>) =>
    setDraft((d) => ({ ...d, focNone: undefined, foc: { every: d.foc?.every ?? 0, free: d.foc?.free ?? 0, ...d.foc, ...patch } }))
  const num = (v: string) => (v.trim() === '' ? 0 : Number(v.replace(',', '.')))
  const taxChoice = draft.cityTaxNone ? 'none' : draft.cityTax?.included ? 'included' : draft.cityTax ? 'extra' : undefined
  return (
    <div className="mt-1 flex flex-col gap-2">
      <div className="flex flex-col gap-1">
        <span className={cn('text-xs font-medium', focBad && 'text-destructive')}>{t.sq.focTitle}</span>
        <div className="flex flex-wrap items-center gap-2 text-[11px]">
          <ChoiceButtons
            size="xs"
            label={t.sq.focTitle}
            invalid={focBad}
            value={draft.focNone ? 'none' : foc ? (foc.basis ?? 'rooms') : undefined}
            onChange={(v) => (v === 'none' ? setDraft((d) => ({ ...d, focNone: true, foc: undefined })) : setFoc({ basis: v }))}
            options={[
              { value: 'none', label: t.focBasisNone },
              { value: 'rooms', label: t.focBasisRooms },
              { value: 'persons', label: t.focBasisPersons },
            ]}
          />
          {foc && (
            <>
              <Label className="flex items-center gap-1 font-normal">
                {t.focEvery}
                <Input
                  type="number"
                  inputMode="numeric"
                  min={0}
                  aria-label={t.focEvery}
                  value={foc.every || ''}
                  onChange={(e) => setFoc({ every: num(e.target.value) })}
                  className="h-7 w-14 font-mono"
                />
              </Label>
              <Label className="flex items-center gap-1 font-normal">
                {t.focFree}
                <Input
                  type="number"
                  inputMode="numeric"
                  min={0}
                  aria-label={t.focFree}
                  value={foc.free || ''}
                  onChange={(e) => setFoc({ free: num(e.target.value) })}
                  className="h-7 w-14 font-mono"
                />
              </Label>
              <ChoiceButtons
                size="xs"
                label={t.focRoomType}
                value={foc.place ? 'place' : (foc.roomType ?? 'single')}
                onChange={(v) => setFoc(v === 'place' ? { roomType: 'twin', place: true } : { roomType: v, place: undefined })}
                options={[
                  ...(['single', 'twin', 'triple'] as const).map((k) => ({ value: k, label: t.rtRoom[k] })),
                  { value: 'place' as const, label: t.focBed },
                ]}
              />
            </>
          )}
        </div>
      </div>
      <div className="flex flex-col gap-1">
        <span className={cn('text-xs font-medium', taxBad && 'text-destructive')}>{t.sq.cityTaxTitle}</span>
        <div className="flex flex-wrap items-center gap-2 text-[11px]">
          <ChoiceButtons
            size="xs"
            label={t.sq.cityTaxTitle}
            invalid={taxBad}
            value={taxChoice}
            onChange={(v) =>
              setDraft((d) =>
                v === 'none'
                  ? { ...d, cityTaxNone: true, cityTax: undefined }
                  : { ...d, cityTaxNone: undefined, cityTax: { amount: d.cityTax?.amount ?? 0, ...d.cityTax, included: v === 'included' || undefined } },
              )
            }
            options={[
              { value: 'none', label: t.sq.cityTaxNone },
              { value: 'extra', label: t.sq.cityTaxExtra },
              { value: 'included', label: t.cityTaxIncluded },
            ]}
          />
          {draft.cityTax && !draft.cityTax.included && (
            <Label className="flex items-center gap-1 font-normal">
              {t.cityTaxPerPerson} €
              <Input
                type="number"
                inputMode="decimal"
                min={0}
                step="0.01"
                aria-label={t.cityTaxPerPerson}
                value={draft.cityTax.amount || ''}
                onChange={(e) => setDraft((d) => ({ ...d, cityTax: { ...d.cityTax!, amount: num(e.target.value) } }))}
                className="h-7 w-20 font-mono"
              />
            </Label>
          )}
        </div>
        <p className="text-[11px] text-muted-foreground">{t.sq.priceTermsHint}</p>
      </div>
    </div>
  )
}
