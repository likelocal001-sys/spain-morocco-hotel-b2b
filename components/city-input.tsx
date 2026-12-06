'use client'

import { CheckCircle2, Sparkles } from 'lucide-react'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { resolveCity, suggestCities, tidyCity } from '@/lib/city-match'
import { cityLabel, isKnownCity } from '@/lib/i18n'
import { useApp } from '@/lib/store'
import type { City } from '@/lib/types'

/** Cities already used by hotels or bookings, so a city typed by hand joins the one already there. */
export function useCitiesInUse(): string[] {
  const { hotels, reservations } = useApp()
  const set = new Set<string>()
  for (const h of hotels) if (h.city?.trim() && !isKnownCity(h.city)) set.add(h.city)
  for (const r of reservations) {
    if (r.city?.trim() && !isKnownCity(r.city)) set.add(r.city)
    for (const s of r.stays ?? []) if (s.city?.trim() && !isKnownCity(s.city)) set.add(s.city)
  }
  return [...set]
}

/**
 * Free-text city field that avoids duplicates: a name matching an existing city (any spelling, accents and
 * case ignored) switches to that city on blur, similar names are offered as suggestions, and a new name that
 * looks like an existing one needs an explicit "it is new" tick.
 */
export function CustomCityInput({
  id,
  value,
  onChange,
  onPick,
  confirmedNew,
  onConfirmNew,
  placeholder,
  className,
}: {
  id: string
  value: string
  onChange: (text: string) => void
  /** An existing city was chosen (exact match or a suggestion). */
  onPick: (city: City) => void
  confirmedNew: boolean
  onConfirmNew: (on: boolean) => void
  placeholder?: string
  className?: string
}) {
  const { t, lang } = useApp()
  const extras = useCitiesInUse()
  const suggestions = suggestCities(value, extras)

  function settle() {
    const match = resolveCity(value, extras)
    if (match) onPick(match)
    else if (value.trim()) onChange(tidyCity(value))
  }

  return (
    <div className="flex flex-col gap-1.5">
      <Input
        id={id}
        value={value}
        placeholder={placeholder}
        onChange={(e) => {
          onChange(e.target.value)
          if (confirmedNew) onConfirmNew(false)
        }}
        onBlur={settle}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault()
            settle()
          }
        }}
        aria-invalid={!value.trim() || (suggestions.length > 0 && !confirmedNew) || undefined}
        aria-describedby={`${id}-hint`}
        className={className}
        autoFocus
      />
      <div id={`${id}-hint`} aria-live="polite" className="flex flex-col gap-1">
        {suggestions.length > 0 ? (
          <div className="flex flex-col gap-1.5 rounded-md border border-warning/50 bg-warning/10 px-2.5 py-2">
            <span className="flex items-center gap-1 text-[11px] font-semibold text-warning-foreground">
              <Sparkles className="size-3" aria-hidden="true" />
              {t.cityMaybe}
            </span>
            <div className="flex flex-wrap gap-1">
              {suggestions.map((city) => (
                <button
                  key={city}
                  type="button"
                  onClick={() => onPick(city)}
                  className="rounded-sm border bg-card px-2 py-0.5 text-xs font-medium hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                >
                  {cityLabel(city, lang)}
                </button>
              ))}
            </div>
            <Label className="flex items-center gap-2 text-[11px] font-normal">
              <Checkbox checked={confirmedNew} onCheckedChange={(on) => onConfirmNew(Boolean(on))} />
              {t.cityNewConfirm}: <span className="font-semibold">{tidyCity(value)}</span>
            </Label>
          </div>
        ) : (
          value.trim() &&
          !resolveCity(value, extras) && (
            <span className="flex items-center gap-1 text-[11px] text-muted-foreground">
              <CheckCircle2 className="size-3" aria-hidden="true" />
              {t.cityWillBeSaved}: <span className="font-medium text-foreground">{tidyCity(value)}</span>
            </span>
          )
        )}
      </div>
    </div>
  )
}
