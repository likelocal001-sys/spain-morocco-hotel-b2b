'use client'

import { Minus, Plus, ShieldAlert, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { CONDITION_KINDS, CONDITION_KIND_LABELS, NOTE_REQUIRED, newCondition } from '@/lib/conditions'
import { cityLabel } from '@/lib/i18n'
import { useApp } from '@/lib/store'
import { cn } from '@/lib/utils'
import type { SpecialCondition, SpecialConditionKind } from '@/lib/types'

/** Must-keep stay conditions ("1 night in a Parador somewhere on the trip"), entered by the agency. */
export function SpecialConditionsEditor({
  conditions,
  cities,
  maxNights,
  onChange,
}: {
  conditions: SpecialCondition[]
  /** Cities on the itinerary, in order. */
  cities: string[]
  maxNights: number
  onChange: (conditions: SpecialCondition[]) => void
}) {
  const { t, lang } = useApp()
  const kindItems = CONDITION_KINDS.map((k) => ({ value: k, label: CONDITION_KIND_LABELS[k][lang] }))

  function patch(id: string, changes: Partial<SpecialCondition>) {
    onChange(conditions.map((c) => (c.id === id ? { ...c, ...changes } : c)))
  }

  return (
    <fieldset
      className={cn(
        'flex flex-col gap-3 rounded-lg border-2 p-3',
        conditions.length ? 'border-destructive/50 bg-destructive/[0.03]' : 'border-dashed',
      )}
    >
      <legend className="flex items-center gap-1.5 px-1 text-sm font-semibold">
        <ShieldAlert className="size-4 text-destructive" aria-hidden="true" />
        {t.specialConditions}
      </legend>
      <p className="-mt-1 text-xs text-muted-foreground text-pretty">{t.specialConditionsHint}</p>

      {conditions.map((c, index) => {
        const noteRequired = NOTE_REQUIRED.includes(c.kind)
        return (
          <div key={c.id} className="flex flex-col gap-2.5 rounded-md border bg-card p-3">
            <div className="flex items-center justify-between">
              <span className="font-mono text-xs font-semibold text-destructive">#{index + 1}</span>
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                aria-label={t.removeCondition}
                onClick={() => onChange(conditions.filter((x) => x.id !== c.id))}
              >
                <Trash2 />
              </Button>
            </div>
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-[1fr_auto]">
              <div className="flex flex-col gap-1.5">
                <Label htmlFor={`cond-kind-${c.id}`}>{t.condKind}</Label>
                <Select
                  items={kindItems}
                  value={c.kind}
                  onValueChange={(v) => v && patch(c.id, { kind: v as SpecialConditionKind })}
                >
                  <SelectTrigger id={`cond-kind-${c.id}`} className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {kindItems.map((item) => (
                      <SelectItem key={item.value} value={item.value}>
                        {item.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor={`cond-nights-${c.id}`}>{t.condNights}</Label>
                <div className="flex items-center gap-1">
                  <Button
                    type="button"
                    variant="outline"
                    size="icon-sm"
                    aria-label={`${t.condNights} -1`}
                    onClick={() => patch(c.id, { nights: Math.max(1, c.nights - 1) })}
                  >
                    <Minus />
                  </Button>
                  <Input
                    id={`cond-nights-${c.id}`}
                    type="number"
                    inputMode="numeric"
                    min={1}
                    max={Math.max(1, maxNights)}
                    value={c.nights}
                    onChange={(e) => patch(c.id, { nights: Math.max(1, Math.min(60, Number(e.target.value) || 1)) })}
                    className="h-8 w-14 text-center font-mono tabular-nums"
                  />
                  <Button
                    type="button"
                    variant="outline"
                    size="icon-sm"
                    aria-label={`${t.condNights} +1`}
                    onClick={() => patch(c.id, { nights: Math.min(Math.max(1, maxNights), c.nights + 1) })}
                  >
                    <Plus />
                  </Button>
                </div>
              </div>
            </div>

            {cities.length > 1 && (
              <div className="flex flex-col gap-1.5">
                <span className="text-sm font-medium">{t.condCities}</span>
                <div className="flex flex-wrap gap-1.5" role="group" aria-label={t.condCities}>
                  <button
                    type="button"
                    aria-pressed={c.cities.length === 0}
                    onClick={() => patch(c.id, { cities: [] })}
                    className={cn(
                      'rounded-full border px-2.5 py-1 text-xs transition-colors',
                      c.cities.length === 0 ? 'border-primary bg-primary text-primary-foreground' : 'hover:bg-muted',
                    )}
                  >
                    {t.condAnyCity}
                  </button>
                  {cities.map((city) => {
                    const on = c.cities.includes(city)
                    return (
                      <button
                        key={city}
                        type="button"
                        aria-pressed={on}
                        onClick={() =>
                          patch(c.id, { cities: on ? c.cities.filter((x) => x !== city) : [...c.cities, city] })
                        }
                        className={cn(
                          'rounded-full border px-2.5 py-1 text-xs transition-colors',
                          on ? 'border-primary bg-primary text-primary-foreground' : 'hover:bg-muted',
                        )}
                      >
                        {cityLabel(city, lang)}
                      </button>
                    )
                  })}
                </div>
              </div>
            )}

            <div className="flex flex-col gap-1.5">
              <Label htmlFor={`cond-note-${c.id}`}>
                {t.condNote}
                {noteRequired && <span className="text-xs font-normal text-destructive"> ({t.condNoteRequired})</span>}
              </Label>
              <Input
                id={`cond-note-${c.id}`}
                value={c.note ?? ''}
                placeholder={c.kind === 'specificHotel' ? t.condNotePhHotel : t.condNotePh}
                aria-required={noteRequired || undefined}
                onChange={(e) => patch(c.id, { note: e.target.value })}
              />
            </div>
          </div>
        )
      })}

      <Button type="button" variant="outline" className="w-fit" onClick={() => onChange([...conditions, newCondition()])}>
        <Plus aria-hidden="true" />
        {t.addCondition}
      </Button>
    </fieldset>
  )
}
