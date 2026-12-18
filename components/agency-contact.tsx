'use client'

import { UserRound } from 'lucide-react'
import { toast } from 'sonner'
import useSWR from 'swr'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { useApp } from '@/lib/store'
import { createClient } from '@/lib/supabase/client'
import type { Reservation } from '@/lib/types'
import { cn } from '@/lib/utils'

export interface AgencyPerson {
  id: string
  name: string
}

const NONE = '__none__'
const EMPTY: AgencyPerson[] = []

/** The members of an agency (names only), for choosing who is in charge of a group. */
export function useAgencyPeople(agencyId: string | undefined) {
  const { data = EMPTY } = useSWR(agencyId ? ['agency-people', agencyId] : null, async () => {
    const { data, error } = await createClient().rpc('agency_people', { p_agency: agencyId })
    if (error) throw error
    return ((data ?? []) as { id: string; name: string }[]).map((p) => ({ id: p.id, name: p.name }))
  })
  return data
}

/**
 * "고객사 담당": the agency chooses which of its members follows the group; operations see who it is,
 * to know whom to talk to.
 */
export function AgencyContactControl({ reservation: r, people }: { reservation: Reservation; people: AgencyPerson[] }) {
  const { t, role, profile, setAgencyContact } = useApp()
  const contact = r.agencyContact
  const mine = contact?.id === profile.id

  if (role !== 'client') {
    if (!contact) return null
    return (
      <span className="mt-1 flex w-fit items-center gap-1 rounded-sm bg-accent/60 px-2 py-0.5 text-[11px] font-semibold text-accent-foreground">
        <UserRound className="size-3" aria-hidden="true" />
        {t.agencyContactLabel} {contact.name}
      </span>
    )
  }

  const items = [
    { value: NONE, label: t.agencyContactNone },
    ...people.map((p) => ({ value: p.id, label: p.id === profile.id ? `${p.name} (${t.assigneeMe})` : p.name })),
  ]
  // A member who left is still shown until someone else is chosen.
  if (contact && !people.some((p) => p.id === contact.id)) items.push({ value: contact.id, label: contact.name })

  return (
    <Select
      items={items}
      value={contact?.id ?? NONE}
      disabled={r.status === 'cancelled'}
      onValueChange={async (v) => {
        const id = !v || v === NONE ? null : (v as string)
        if (id === (contact?.id ?? null)) return
        const ok = await setAgencyContact(r.id, id)
        if (ok) toast.success(t.agencyContactSaved, { description: `${r.groupName} · ${items.find((i) => i.value === (id ?? NONE))?.label ?? ''}` })
      }}
    >
      <SelectTrigger
        size="sm"
        aria-label={`${t.agencyContactLabel}: ${r.groupName}`}
        className={cn(
          'mt-1 h-7 w-fit gap-1 px-2 text-[11px] font-semibold',
          mine ? 'border-primary bg-primary text-primary-foreground' : contact ? 'bg-secondary' : 'border-dashed text-muted-foreground',
        )}
      >
        <UserRound className="size-3" aria-hidden="true" />
        <span>{t.agencyContactLabel}</span>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {items.map((item) => (
          <SelectItem key={item.value} value={item.value}>
            {item.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}

export type AgencyContactFilter = 'all' | 'mine' | 'none'

/** "전체 / 내 담당 / 담당 미지정" on the agency's list. */
export function AgencyContactFilterButtons({
  value,
  onChange,
  counts,
}: {
  value: AgencyContactFilter
  onChange: (value: AgencyContactFilter) => void
  counts: Record<AgencyContactFilter, number>
}) {
  const { t } = useApp()
  const options: { value: AgencyContactFilter; label: string }[] = [
    { value: 'all', label: t.agencyContactAll },
    { value: 'mine', label: t.assigneeMine },
    { value: 'none', label: t.agencyContactNone },
  ]
  return (
    <div role="radiogroup" aria-label={t.agencyContactLabel} className="flex flex-wrap gap-1 rounded-sm border p-0.5">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={value === o.value}
          onClick={() => onChange(o.value)}
          className={cn(
            'flex h-7 items-center gap-1.5 rounded-sm px-3 text-xs font-semibold transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
            value === o.value ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:bg-muted hover:text-foreground',
          )}
        >
          {o.value === 'mine' && <UserRound className="size-3.5" aria-hidden="true" />}
          {o.label}
          <span className={cn('rounded px-1 font-mono text-[10px] tabular-nums', value === o.value ? 'bg-white/20' : 'bg-muted')}>
            {counts[o.value]}
          </span>
        </button>
      ))}
    </div>
  )
}
