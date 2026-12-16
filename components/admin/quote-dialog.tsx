'use client'

import { useId, useRef, useState } from 'react'
import { AlertTriangle, ClipboardPaste, FileCheck2, Paperclip } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { downloadAttachment, uploadAttachment, validateAttachment } from '@/lib/attachments'
import { formatShortDate, nightsBetween } from '@/lib/format'
import { paxLine } from '@/lib/hotel-emails'
import { cityLabel } from '@/lib/i18n'
import {
  checkQuote,
  draftOf,
  emptyDraft,
  euro,
  neededTypes,
  parseAmount,
  quoteTotal,
  toPerRoom,
  type HotelQuote,
  type QuoteDraft,
  type QuoteProblem,
} from '@/lib/quotes'
import { useApp } from '@/lib/store'
import { createClient } from '@/lib/supabase/client'
import type { RoomCounts, RoomType, Stay } from '@/lib/types'
import { cn } from '@/lib/utils'

/** One required choice: nothing is selected until the person picks. */
function Choice<T extends string>({
  label,
  value,
  options,
  onChange,
  invalid,
}: {
  label: string
  value?: T
  options: { value: T; label: string }[]
  onChange: (v: T) => void
  invalid: boolean
}) {
  const name = useId()
  return (
    <fieldset className="flex flex-col gap-1.5">
      <legend className={cn('mb-1 text-sm font-semibold', invalid && 'text-destructive')}>{label}</legend>
      <div role="radiogroup" aria-label={label} className="flex flex-wrap gap-1.5">
        {options.map((o) => (
          <label
            key={o.value}
            className={cn(
              'flex cursor-pointer items-center gap-1.5 rounded-md border px-3 py-1.5 text-sm transition-colors',
              value === o.value ? 'border-primary bg-primary text-primary-foreground' : 'bg-card hover:bg-muted',
              invalid && value == null && 'border-destructive/60',
            )}
          >
            <input type="radio" name={name} className="sr-only" checked={value === o.value} onChange={() => onChange(o.value)} />
            {o.label}
          </label>
        ))}
      </div>
    </fieldset>
  )
}

function AmountInput({ id, label, value, onChange, invalid, hint }: { id: string; label: string; value: string; onChange: (v: string) => void; invalid: boolean; hint?: string }) {
  return (
    <div className="flex flex-col gap-1">
      <Label htmlFor={id} className="text-xs">
        {label}
      </Label>
      <div className="flex items-center gap-1.5">
        <Input
          id={id}
          inputMode="decimal"
          autoComplete="off"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          aria-invalid={invalid || undefined}
          className="h-9 w-32 text-right font-mono text-base tabular-nums"
        />
        <span className="text-sm text-muted-foreground">€</span>
        {hint && <span className="text-xs font-medium text-primary">{hint}</span>}
      </div>
    </div>
  )
}

/**
 * Staff record a hotel's price for one group from the hotel's email. Every term that changes the amount is a
 * required choice, prices are range-checked per room and night, the email screenshot is required, and the
 * person confirms the summary (any later change clears the confirmation). The database checks it all again.
 */
export function QuoteDialog({
  inquiryId,
  hotelName,
  groupName,
  stay,
  rooms,
  saved,
  onClose,
  onSaved,
}: {
  inquiryId: number
  hotelName: string
  groupName: string
  stay: Pick<Stay, 'city' | 'checkIn' | 'checkOut'>
  rooms: RoomCounts
  saved?: HotelQuote | null
  onClose: () => void
  onSaved: () => void
}) {
  const { t, lang } = useApp()
  const [draft, setDraft] = useState<QuoteDraft>(() => (saved ? draftOf(saved) : emptyDraft()))
  const [tried, setTried] = useState(false)
  const [uploading, setUploading] = useState(false)
  const [saving, setSaving] = useState(false)
  const fileRef = useRef<HTMLInputElement>(null)
  const nights = nightsBetween(stay.checkIn, stay.checkOut)
  const types = neededTypes(rooms)
  const { problems, warnings, quote } = checkQuote(draft, stay, rooms)
  const has = (code: QuoteProblem['code'], type?: RoomType) =>
    problems.some((p) => p.code === code && (!type || ('type' in p && p.type === type)))
  const show = (code: QuoteProblem['code'], type?: RoomType) => tried && has(code, type)

  // Any change after confirming asks for the confirmation again.
  const set = (patch: Partial<QuoteDraft>) => setDraft((d) => ({ ...d, ...patch, confirmed: 'confirmed' in patch ? Boolean(patch.confirmed) : false }))

  async function attach(file: File | undefined) {
    if (!file) return
    const problem = validateAttachment(file, 'evidence')
    if (problem) return toast.error(problem === 'type' ? t.evidenceFileError : t.errFileSize)
    setUploading(true)
    try {
      set({ evidence: await uploadAttachment(file, 'evidence') })
      toast.success(t.qEvidencePasted)
    } catch {
      toast.error(t.uploadFailed)
    } finally {
      setUploading(false)
    }
  }

  async function save() {
    setTried(true)
    if (!quote) return
    setSaving(true)
    const { error } = await createClient().from('hotel_inquiries').update({ quote }).eq('id', inquiryId)
    setSaving(false)
    if (error) {
      const code = /quote_invalid:([\w:]+)/.exec(error.message ?? '')?.[1] ?? 'error'
      return toast.error(t.qServerRefused(code), { duration: 15_000 })
    }
    toast.success(t.qSaved)
    onSaved()
    onClose()
  }

  const typeName = (type: RoomType) => t.qRoomType[type]
  const problemText = (p: QuoteProblem) => {
    switch (p.code) {
      case 'price':
      case 'priceFormat':
        return t.qProblem[p.code](typeName(p.type))
      case 'priceLow':
      case 'priceHigh':
        return t.qProblem[p.code](typeName(p.type), euro(p.perRoom))
      default:
        return t.qProblem[p.code]
    }
  }

  // Live summary of what will be saved, as soon as the amounts are readable.
  const perRoom: Partial<Record<RoomType, number>> = {}
  for (const type of types) {
    const v = parseAmount(draft.prices[type] ?? '')
    if (draft.basis && Number.isFinite(v)) perRoom[type] = toPerRoom(v, type, draft.basis)
  }
  const preview =
    draft.basis && draft.breakfast && draft.vat && draft.cityTax && types.every((type) => perRoom[type] != null)
      ? quoteTotal(
          {
            perRoom,
            breakfast: draft.breakfast,
            breakfastPrice: parseAmount(draft.breakfastPrice) || 0,
            vat: draft.vat,
            cityTax: draft.cityTax,
            cityTaxAmount: parseAmount(draft.cityTaxAmount) || 0,
          },
          rooms,
          nights,
        )
      : null
  const termLabel = (v?: string) => (v === 'included' ? t.qIncluded : v === 'extra' ? t.qExtra : v === 'none' ? t.qNone : '—')

  return (
    <Dialog open onOpenChange={(o) => !o && !saving && onClose()}>
      <DialogContent className="max-h-[94vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{t.qTitle(hotelName, groupName)}</DialogTitle>
          <DialogDescription>{t.qDesc}</DialogDescription>
        </DialogHeader>
        <p className="rounded-md bg-muted/60 px-3 py-2 font-mono text-sm">
          {t.qStay(
            cityLabel(stay.city, lang),
            `${formatShortDate(stay.checkIn, lang)} – ${formatShortDate(stay.checkOut, lang)}`,
            nights,
            paxLine(rooms),
          )}
        </p>

        <div className="flex flex-col gap-4">
          <Choice
            label={t.qBasis}
            value={draft.basis}
            invalid={show('basis')}
            onChange={(basis) => set({ basis })}
            options={[
              { value: 'room', label: t.qBasisRoom },
              { value: 'person', label: t.qBasisPerson },
            ]}
          />

          <fieldset className="flex flex-col gap-2">
            <legend className="mb-1 text-sm font-semibold">{t.qPrices}</legend>
            {types.map((type) => {
              const room = perRoom[type]
              return (
                <AmountInput
                  key={type}
                  id={`q-${inquiryId}-${type}`}
                  label={`${typeName(type)} · ${t.qRoomsOf(rooms[type])}`}
                  value={draft.prices[type] ?? ''}
                  onChange={(v) => set({ prices: { ...draft.prices, [type]: v } })}
                  invalid={show('price', type) || show('priceFormat', type) || has('priceLow', type) || has('priceHigh', type)}
                  hint={draft.basis === 'person' && room != null ? t.qPerRoomIs(euro(room)) : undefined}
                />
              )
            })}
          </fieldset>

          <div className="flex flex-col gap-2">
            <Choice
              label={t.qBreakfast}
              value={draft.breakfast}
              invalid={show('breakfast')}
              onChange={(breakfast) => set({ breakfast })}
              options={[
                { value: 'included', label: t.qIncluded },
                { value: 'extra', label: t.qExtra },
              ]}
            />
            {draft.breakfast === 'extra' && (
              <AmountInput
                id={`q-${inquiryId}-breakfast`}
                label={t.qBreakfastPrice}
                value={draft.breakfastPrice}
                onChange={(breakfastPrice) => set({ breakfastPrice })}
                invalid={show('breakfastPrice')}
              />
            )}
          </div>

          <Choice
            label={t.qVat}
            value={draft.vat}
            invalid={show('vat')}
            onChange={(vat) => set({ vat })}
            options={[
              { value: 'included', label: t.qIncluded },
              { value: 'extra', label: t.qExtra },
            ]}
          />

          <div className="flex flex-col gap-2">
            <Choice
              label={t.qCityTax}
              value={draft.cityTax}
              invalid={show('cityTax')}
              onChange={(cityTax) => set({ cityTax })}
              options={[
                { value: 'included', label: t.qIncluded },
                { value: 'extra', label: t.qExtra },
                { value: 'none', label: t.qNone },
              ]}
            />
            {draft.cityTax === 'extra' && (
              <AmountInput
                id={`q-${inquiryId}-citytax`}
                label={t.qCityTaxAmount}
                value={draft.cityTaxAmount}
                onChange={(cityTaxAmount) => set({ cityTaxAmount })}
                invalid={show('cityTaxAmount')}
              />
            )}
          </div>

          <fieldset className="flex flex-col gap-1.5">
            <legend className={cn('mb-1 text-sm font-semibold', show('evidence') && 'text-destructive')}>{t.qEvidence}</legend>
            <p className="text-xs text-muted-foreground">{t.qEvidenceHint}</p>
            <div className="flex flex-wrap items-center gap-2">
              <input
                ref={fileRef}
                type="file"
                accept=".pdf,.png,.jpg,.jpeg,.webp"
                className="sr-only"
                aria-label={t.qEvidence}
                onChange={(e) => {
                  void attach(e.target.files?.[0])
                  e.target.value = ''
                }}
              />
              <Button type="button" size="sm" variant="outline" disabled={uploading} onClick={() => fileRef.current?.click()}>
                <Paperclip aria-hidden="true" />
                {t.qEvidencePick}
              </Button>
              <div
                role="button"
                tabIndex={0}
                aria-label={t.qEvidencePaste}
                onPaste={(e) => {
                  const item = [...e.clipboardData.items].find((i) => i.type.startsWith('image/'))
                  const file = item?.getAsFile()
                  if (!file) return
                  e.preventDefault()
                  const ext = file.type.split('/')[1] === 'jpeg' ? 'jpg' : file.type.split('/')[1] || 'png'
                  void attach(new File([file], `captura-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.${ext}`, { type: file.type }))
                }}
                className="flex min-w-48 flex-1 items-center justify-center gap-1.5 rounded-md border-2 border-dashed px-3 py-2 text-xs text-muted-foreground focus:border-primary focus:bg-secondary/50 focus:outline-none"
              >
                <ClipboardPaste className="size-3.5" aria-hidden="true" />
                {t.qEvidencePaste}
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
          </fieldset>

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="flex flex-col gap-1">
              <Label htmlFor={`q-${inquiryId}-mail`} className="text-xs">
                {t.qMailUrl}
              </Label>
              <Input
                id={`q-${inquiryId}-mail`}
                type="url"
                inputMode="url"
                placeholder="https://outlook.office.com/mail/…"
                value={draft.mailUrl}
                onChange={(e) => set({ mailUrl: e.target.value })}
                aria-invalid={has('mailUrl') || undefined}
              />
              <span className="text-[11px] text-muted-foreground">{t.qMailUrlHint}</span>
            </div>
            <div className="flex flex-col gap-1">
              <Label htmlFor={`q-${inquiryId}-option`} className="text-xs">
                {t.qOption}
              </Label>
              <Input
                id={`q-${inquiryId}-option`}
                type="date"
                value={draft.optionUntil}
                max={stay.checkIn}
                onChange={(e) => set({ optionUntil: e.target.value })}
                aria-invalid={has('optionUntil') || undefined}
              />
            </div>
          </div>

          <section aria-label={t.qSummary} className="flex flex-col gap-1.5 rounded-md border-2 border-primary/30 bg-secondary/40 p-3">
            <h3 className="text-sm font-semibold">{t.qSummary}</h3>
            {preview ? (
              <ul className="flex flex-col gap-0.5 font-mono text-xs">
                {types.map((type) => (
                  <li key={type}>{t.qLine(typeName(type), euro(perRoom[type]!), rooms[type], nights, euro(perRoom[type]! * rooms[type] * nights))}</li>
                ))}
                {draft.breakfast === 'extra' && (
                  <li>{t.qLineBreakfast(euro(parseAmount(draft.breakfastPrice) || 0), preview.people, nights, euro(preview.breakfast))}</li>
                )}
                {draft.vat === 'extra' && <li>{t.qLineVat(euro(preview.vat))}</li>}
                {draft.cityTax === 'extra' && (
                  <li>{t.qLineCityTax(euro(parseAmount(draft.cityTaxAmount) || 0), preview.people, nights, euro(preview.cityTax))}</li>
                )}
                <li className="mt-1 border-t pt-1 text-sm font-bold">
                  {t.qTotal}: {euro(preview.total)}
                </li>
                <li className="font-sans text-muted-foreground">{t.qTerms(termLabel(draft.breakfast), termLabel(draft.vat), termLabel(draft.cityTax))}</li>
              </ul>
            ) : (
              <p className="text-xs text-muted-foreground">—</p>
            )}
            {warnings.map((w) => (
              <p key={w.code} className="flex items-center gap-1 text-xs font-semibold text-warning-foreground">
                <AlertTriangle className="size-3.5" aria-hidden="true" />
                {t.qWarn[w.code]}
              </p>
            ))}
            <label className="mt-1 flex items-start gap-2 text-sm font-medium">
              <Checkbox
                checked={draft.confirmed}
                onCheckedChange={(on) => set({ confirmed: Boolean(on) })}
                aria-invalid={show('confirm') || undefined}
                className="mt-0.5"
              />
              {t.qConfirm}
            </label>
            <span className="text-[11px] text-muted-foreground">{t.qConfirmReset}</span>
          </section>

          {problems.length > 0 && (tried || problems.some((p) => p.code === 'priceLow' || p.code === 'priceHigh')) && (
            <div role="alert" className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">
              <p className="font-semibold">{t.qMissing}</p>
              <ul className="list-inside list-disc text-xs">
                {problems.map((p, i) => (
                  <li key={i}>{problemText(p)}</li>
                ))}
              </ul>
            </div>
          )}
        </div>

        <div className="-mx-4 -mb-4 flex flex-col-reverse gap-2 border-t bg-muted/50 p-4 sm:flex-row sm:justify-end">
          <Button variant="outline" disabled={saving} onClick={onClose}>
            {t.cancel}
          </Button>
          <Button disabled={saving || uploading} onClick={save}>
            {t.qSave}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
