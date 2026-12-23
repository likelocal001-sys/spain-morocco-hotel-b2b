'use client'

import { Plus, Trash2 } from 'lucide-react'
import { useEffect } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { releaseDaysFor, seasonFor, sortStages, validStage } from '@/lib/release-terms'
import { useApp } from '@/lib/store'
import type { Hotel, PenaltyStage } from '@/lib/types'
import { cn } from '@/lib/utils'

/** Rows being typed may be incomplete; only complete ones are saved. */
export type StageDraft = Partial<PenaltyStage>

export interface TermsValue {
  days?: number
  policy?: string
  stages?: StageDraft[]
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
      {hotel?.cancellationPolicy && (
        <details className="text-[11px] text-muted-foreground">
          <summary className="cursor-pointer">{t.rtTermsBefore}</summary>
          <p className="mt-1 whitespace-pre-wrap">{hotel.cancellationPolicy}</p>
        </details>
      )}
    </fieldset>
  )
}

/** "7일 이내 100%" — a step as people read it. */
export function stageText(s: PenaltyStage, t: ReturnType<typeof useApp>['t'], currency = 'EUR') {
  return t.rtStageLine(s.daysBefore, s.kind === 'percent' ? `${s.value}%` : s.kind === 'nights' ? t.rtNights(s.value) : `${s.value} ${currency}`)
}
