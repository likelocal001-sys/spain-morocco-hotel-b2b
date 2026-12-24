'use client'

import { FileText, PencilLine, Plus, Trash2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import { EvidenceLinks } from '@/components/evidence-links'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { releaseDaysFor, seasonFor, sortStages, validStage } from '@/lib/release-terms'
import { useApp } from '@/lib/store'
import type { AttachedFile, Hotel, PenaltyStage } from '@/lib/types'
import { cn } from '@/lib/utils'

/** Rows being typed may be incomplete; only complete ones are saved. */
export type StageDraft = Partial<PenaltyStage>

export interface TermsValue {
  days?: number
  policy?: string
  stages?: StageDraft[]
}

/**
 * The hotel's saved cancellation terms, when they read as terms (not a phone number or the rates pasted in the
 * wrong box): offered to be checked against the email instead of typed again.
 */
export function savedPolicy(hotel?: Hotel) {
  const text = hotel?.cancellationPolicy?.trim() ?? ''
  if (text.length < 15) return undefined
  return /cancel|annul|anul|release|penal|gastos|frais|cargo|no.?show|cxl|위약|취소/i.test(text) ? text : undefined
}

/** Every penalty row is complete (or there are none). */
export const stagesValid = (stages?: StageDraft[]) => (stages ?? []).every(validStage)

/** The rows to save, in order (furthest from arrival first); undefined when none. */
export const stagesToSave = (stages?: StageDraft[]) =>
  stages?.length ? (sortStages(stages.map((s) => ({ kind: 'percent', ...s })) as PenaltyStage[])) : undefined

/**
 * The release date and cancellation terms of this booking, typed from the hotel email being attached:
 * - the release (one per booking) is filled in from the hotel's season table for the arrival date, to be checked
 *   against the email;
 * - the hotel's wording is pasted whole (no length that cuts it);
 * - the penalties past the release, step by step, so the system can tell what a reduction costs.
 */
export function ReleaseTermsFields({
  id,
  hotel,
  checkIn,
  days,
  policy,
  stages,
  invalidDays,
  invalidPolicy,
  files,
  onChange,
}: {
  id: string
  hotel?: Hotel
  /** Arrival of the booking: picks the hotel's season. */
  checkIn?: string
  days?: number
  policy?: string
  stages?: StageDraft[]
  invalidDays?: boolean
  invalidPolicy?: boolean
  /** The hotel email being attached, opened next to the saved terms to compare. */
  files?: AttachedFile[]
  onChange: (next: TermsValue) => void
}) {
  const { t } = useApp()
  const suggested = checkIn ? releaseDaysFor(hotel, checkIn) : undefined
  const season = checkIn ? seasonFor(hotel, checkIn) : undefined
  const value = { days, policy, stages }
  // The hotel's table gives the release for this arrival: filled in, to be checked against the email.
  useEffect(() => {
    if (days == null && suggested != null) onChange({ ...value, days: suggested })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [suggested])
  // The hotel's saved terms: the staff member checks the email says the same, or writes what it says instead.
  const saved = savedPolicy(hotel)
  const [differs, setDiffers] = useState(() => !saved || Boolean(policy?.trim() && policy.trim() !== saved))
  const same = Boolean(saved && !differs)
  const confirmed = same && policy?.trim() === saved
  const rows = stages ?? []
  const setRow = (i: number, patch: StageDraft) => onChange({ ...value, stages: rows.map((r, j) => (j === i ? { ...r, ...patch } : r)) })
  const num = (v: string) => (v === '' ? undefined : Number(v))

  return (
    <fieldset className="flex flex-col gap-1.5 rounded-md border-2 border-warning/60 bg-warning/10 p-2.5">
      <legend className="px-1 text-xs font-semibold">{t.rtTermsTitle}</legend>
      <p className="text-[11px] text-muted-foreground">{t.rtTermsHint}</p>
      <div className="flex flex-col gap-1">
        <Label htmlFor={`${id}-days`} className={cn('text-xs', invalidDays && 'text-destructive')}>
          {t.releaseDays}
        </Label>
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="flex items-center gap-1">
            D-
            <Input
              id={`${id}-days`}
              type="number"
              inputMode="numeric"
              min={0}
              max={365}
              value={days ?? ''}
              onChange={(e) => onChange({ ...value, days: num(e.target.value) })}
              aria-invalid={invalidDays || undefined}
              className="h-8 w-20 font-mono text-xs"
            />
          </span>
          {suggested != null && (
            <span className={cn('text-[11px]', days === suggested ? 'text-success' : 'font-semibold text-warning-foreground')}>
              {t.rtSeasonSuggest(suggested, season?.label || (season ? `${season.from} ~ ${season.to}` : t.rtSeasonUsual))}
              {days !== suggested && (
                <Button type="button" size="xs" variant="link" className="h-auto px-1" onClick={() => onChange({ ...value, days: suggested })}>
                  {t.rtSeasonApply}
                </Button>
              )}
            </span>
          )}
        </div>
      </div>

      <div className="flex flex-col gap-1">
        <span className="text-xs font-medium">{t.rtStagesTitle}</span>
        <p className="text-[11px] text-muted-foreground">{t.rtStagesHint}</p>
        {rows.length > 0 && (
          <ul className="flex flex-col gap-1">
            {rows.map((s, i) => (
              <li key={i} className={cn('flex flex-wrap items-center gap-1.5 text-xs', !validStage(s) && 'text-destructive')}>
                {t.rtStageWithin}
                <Input
                  aria-label={t.rtStageDays(i + 1)}
                  type="number"
                  inputMode="numeric"
                  min={0}
                  max={365}
                  value={s.daysBefore ?? ''}
                  onChange={(e) => setRow(i, { daysBefore: num(e.target.value) })}
                  className="h-7 w-16 font-mono text-xs"
                />
                {t.rtStageDaysAfter}
                <Input
                  aria-label={t.rtStageValue(i + 1)}
                  type="number"
                  inputMode="decimal"
                  min={0}
                  value={s.value ?? ''}
                  onChange={(e) => setRow(i, { value: num(e.target.value) })}
                  className="h-7 w-20 font-mono text-xs"
                />
                <select
                  aria-label={t.rtStageKind(i + 1)}
                  value={s.kind ?? 'percent'}
                  onChange={(e) => setRow(i, { kind: e.target.value as PenaltyStage['kind'] })}
                  className="h-7 rounded-md border bg-background px-1.5 text-xs"
                >
                  <option value="percent">{t.rtKind.percent}</option>
                  <option value="nights">{t.rtKind.nights}</option>
                  <option value="amount">{t.rtKind.amount}</option>
                </select>
                <Button
                  type="button"
                  size="icon-xs"
                  variant="ghost"
                  aria-label={t.rtStageRemove(i + 1)}
                  onClick={() => onChange({ ...value, stages: rows.filter((_, j) => j !== i) })}
                >
                  <Trash2 aria-hidden="true" />
                </Button>
              </li>
            ))}
          </ul>
        )}
        <Button
          type="button"
          size="xs"
          variant="outline"
          className="w-fit"
          onClick={() => onChange({ ...value, stages: [...rows, { kind: 'percent' }] })}
        >
          <Plus aria-hidden="true" />
          {t.rtStageAdd}
        </Button>
      </div>

      {same ? (
        <div className={cn('flex flex-col gap-1.5 rounded-md border bg-background p-2', invalidPolicy && 'border-destructive ring-1 ring-destructive')}>
          <span className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-medium">{t.rtSavedTitle}</span>
            {files && files.length > 0 && <EvidenceLinks files={files} label={t.rtOpenMail} icon={FileText} className="text-xs" />}
          </span>
          <p className="max-h-48 overflow-y-auto whitespace-pre-wrap rounded-sm bg-muted/50 p-1.5 text-[11px]">{saved}</p>
          <label className={cn('flex items-start gap-2 text-xs font-semibold', invalidPolicy && 'text-destructive')}>
            <Checkbox
              checked={confirmed}
              onCheckedChange={(on) => onChange({ ...value, policy: on ? saved : '' })}
              aria-invalid={invalidPolicy || undefined}
              className="mt-0.5"
            />
            {t.rtSameAsMail}
          </label>
          <Button
            type="button"
            size="xs"
            variant="outline"
            className="w-fit"
            onClick={() => {
              setDiffers(true)
              onChange({ ...value, policy: saved })
            }}
          >
            <PencilLine aria-hidden="true" />
            {t.rtDiffers}
          </Button>
        </div>
      ) : (
      <>
      <Label htmlFor={`${id}-policy`} className={cn('text-xs', invalidPolicy && 'text-destructive')}>
        {t.cancellationPolicy}
      </Label>
      <Textarea
        id={`${id}-policy`}
        rows={4}
        maxLength={8000}
        value={policy ?? ''}
        placeholder={t.rtTermsPolicyPh}
        onChange={(e) => onChange({ ...value, policy: e.target.value })}
        aria-invalid={invalidPolicy || undefined}
        className="max-h-72 min-h-24 overflow-y-auto text-xs"
      />
      {files && files.length > 0 && <EvidenceLinks files={files} label={t.rtOpenMail} icon={FileText} className="w-fit text-xs" />}
      {saved ? (
        <Button
          type="button"
          size="xs"
          variant="link"
          className="h-auto w-fit px-0 text-[11px]"
          onClick={() => {
            setDiffers(false)
            onChange({ ...value, policy: '' })
          }}
        >
          {t.rtBackToSaved}
        </Button>
      ) : (
        hotel?.cancellationPolicy && (
          <details className="text-[11px] text-muted-foreground">
            <summary className="cursor-pointer">{t.rtTermsBefore}</summary>
            <p className="mt-1 whitespace-pre-wrap">{hotel.cancellationPolicy}</p>
          </details>
        )
      )}
      </>
      )}
    </fieldset>
  )
}

/** "7일 이내 100%" — a step as people read it. */
export function stageText(s: PenaltyStage, t: ReturnType<typeof useApp>['t'], currency = 'EUR') {
  return t.rtStageLine(s.daysBefore, s.kind === 'percent' ? `${s.value}%` : s.kind === 'nights' ? t.rtNights(s.value) : `${s.value} ${currency}`)
}
