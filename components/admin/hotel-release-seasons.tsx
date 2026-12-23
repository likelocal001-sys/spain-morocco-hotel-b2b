'use client'

import { Plus, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { validSeason } from '@/lib/release-terms'
import { useApp } from '@/lib/store'
import type { ReleaseSeason } from '@/lib/types'
import { cn } from '@/lib/utils'

export type SeasonDraft = Partial<ReleaseSeason>

/** Season rows to save: complete ones only, by start date. */
export const seasonsToSave = (rows?: SeasonDraft[]) => {
  const done = (rows ?? []).filter(validSeason).map((s) => ({ from: s.from!, to: s.to!, days: s.days!, ...(s.label?.trim() ? { label: s.label.trim() } : {}) }))
  return done.length ? done.sort((a, b) => a.from.localeCompare(b.from)) : undefined
}

/** A hotel's release by arrival dates (high season, holidays…), one row per period of its terms sheet. */
export function HotelReleaseSeasons({ rows, onChange }: { rows: SeasonDraft[]; onChange: (rows: SeasonDraft[]) => void }) {
  const { t } = useApp()
  const setRow = (i: number, patch: SeasonDraft) => onChange(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)))
  return (
    <div className="flex flex-col gap-1">
      <span className="text-xs font-medium">{t.hsTitle}</span>
      <p className="text-[11px] text-muted-foreground">{t.hsHint}</p>
      {rows.length > 0 && (
        <ul className="flex flex-col gap-1">
          {rows.map((s, i) => (
            <li key={i} className={cn('flex flex-wrap items-center gap-1.5 text-xs', !validSeason(s) && 'text-destructive')}>
              <Input aria-label={t.hsFrom(i + 1)} type="date" value={s.from ?? ''} onChange={(e) => setRow(i, { from: e.target.value || undefined })} className="h-7 w-36 text-xs" />
              ~
              <Input aria-label={t.hsTo(i + 1)} type="date" value={s.to ?? ''} onChange={(e) => setRow(i, { to: e.target.value || undefined })} className="h-7 w-36 text-xs" />
              D-
              <Input
                aria-label={t.hsDays(i + 1)}
                type="number"
                inputMode="numeric"
                min={0}
                max={365}
                value={s.days ?? ''}
                onChange={(e) => setRow(i, { days: e.target.value === '' ? undefined : Number(e.target.value) })}
                className="h-7 w-16 font-mono text-xs"
              />
              <Input
                aria-label={t.hsLabel(i + 1)}
                value={s.label ?? ''}
                placeholder={t.hsLabelPh}
                onChange={(e) => setRow(i, { label: e.target.value })}
                className="h-7 w-32 text-xs"
              />
              <Button type="button" size="icon-xs" variant="ghost" aria-label={t.hsRemove(i + 1)} onClick={() => onChange(rows.filter((_, j) => j !== i))}>
                <Trash2 aria-hidden="true" />
              </Button>
            </li>
          ))}
        </ul>
      )}
      <Button type="button" size="xs" variant="outline" className="w-fit" onClick={() => onChange([...rows, {}])}>
        <Plus aria-hidden="true" />
        {t.hsAdd}
      </Button>
    </div>
  )
}
