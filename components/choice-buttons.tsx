'use client'

import { useId } from 'react'
import { cn } from '@/lib/utils'

/** A required choice shown as buttons: nothing is selected until the person picks one. */
export function ChoiceButtons<T extends string>({
  label,
  value,
  options,
  onChange,
  invalid = false,
  size = 'sm',
}: {
  label: string
  value?: T
  options: { value: T; label: string }[]
  onChange: (v: T) => void
  invalid?: boolean
  size?: 'xs' | 'sm'
}) {
  const name = useId()
  return (
    <div role="radiogroup" aria-label={label} aria-invalid={invalid || undefined} className="flex flex-wrap gap-1.5">
      {options.map((o) => (
        <label
          key={o.value}
          className={cn(
            'flex cursor-pointer items-center rounded-md border transition-colors has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring',
            size === 'xs' ? 'px-2 py-1 text-xs' : 'px-3 py-1.5 text-sm',
            value === o.value ? 'border-primary bg-primary text-primary-foreground' : 'bg-card hover:bg-muted',
            invalid && value == null && 'border-destructive/60 bg-destructive/5',
          )}
        >
          <input type="radio" name={name} className="sr-only" checked={value === o.value} onChange={() => onChange(o.value)} />
          {o.label}
        </label>
      ))}
    </div>
  )
}
