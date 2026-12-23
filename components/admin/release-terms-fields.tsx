'use client'

import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { useApp } from '@/lib/store'
import type { Hotel } from '@/lib/types'
import { cn } from '@/lib/utils'

/**
 * The release date and cancellation terms, typed from the hotel email being attached. They are asked with every
 * email (terms change from one email to the next), never filled in from the hotel's record: what the hotel had
 * before is only shown as a hint.
 */
export function ReleaseTermsFields({
  id,
  hotel,
  days,
  policy,
  invalidDays,
  invalidPolicy,
  onChange,
}: {
  id: string
  hotel?: Hotel
  days?: number
  policy?: string
  invalidDays?: boolean
  invalidPolicy?: boolean
  onChange: (next: { days?: number; policy?: string }) => void
}) {
  const { t } = useApp()
  const before = hotel && (hotel.releaseDays != null || hotel.cancellationPolicy)
  return (
    <fieldset className="flex flex-col gap-1.5 rounded-md border-2 border-warning/60 bg-warning/10 p-2.5">
      <legend className="px-1 text-xs font-semibold">{t.rtTermsTitle}</legend>
      <p className="text-[11px] text-muted-foreground">{t.rtTermsHint}</p>
      <div className="flex flex-wrap items-end gap-2">
        <div className="flex flex-col gap-1">
          <Label htmlFor={`${id}-days`} className={cn('text-xs', invalidDays && 'text-destructive')}>
            {t.releaseDays}
          </Label>
          <div className="flex items-center gap-1 text-xs">
            D-
            <Input
              id={`${id}-days`}
              type="number"
              inputMode="numeric"
              min={0}
              max={365}
              value={days ?? ''}
              onChange={(e) => onChange({ days: e.target.value === '' ? undefined : Number(e.target.value), policy })}
              aria-invalid={invalidDays || undefined}
              className="h-8 w-20 font-mono text-xs"
            />
          </div>
        </div>
      </div>
      <Label htmlFor={`${id}-policy`} className={cn('text-xs', invalidPolicy && 'text-destructive')}>
        {t.cancellationPolicy}
      </Label>
      <Textarea
        id={`${id}-policy`}
        rows={2}
        maxLength={500}
        value={policy ?? ''}
        placeholder={t.rtTermsPolicyPh}
        onChange={(e) => onChange({ days, policy: e.target.value })}
        aria-invalid={invalidPolicy || undefined}
        className="min-h-14 text-xs"
      />
      {before && (
        <p className="text-[11px] text-muted-foreground">
          {t.rtTermsBefore}: {[hotel.releaseDays != null && `D-${hotel.releaseDays}`, hotel.cancellationPolicy].filter(Boolean).join(' · ')}
        </p>
      )}
    </fieldset>
  )
}
