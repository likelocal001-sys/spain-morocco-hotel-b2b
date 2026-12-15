'use client'

import { useMemo, useState } from 'react'
import { MapPin } from 'lucide-react'
import { toast } from 'sonner'
import useSWR, { useSWRConfig } from 'swr'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { CITIES, cityLabel } from '@/lib/i18n'
import { useApp } from '@/lib/store'
import { createClient } from '@/lib/supabase/client'

export const CITY_OWNERS_KEY = 'city-owners'
const NONE = 'none'

export async function fetchCityOwners(): Promise<Record<string, string>> {
  const { data, error } = await createClient().from('city_owners').select('city, staff_id')
  if (error) throw error
  return Object.fromEntries((data ?? []).map((row) => [row.city as string, row.staff_id as string]))
}

/** Managers choose who owns each city; the server routes stays and bookings from it. */
export function CityOwnersPanel() {
  const { t, lang, members, reservations } = useApp()
  const { data: owners = {}, mutate } = useSWR(CITY_OWNERS_KEY, fetchCityOwners)
  const { mutate: mutateGlobal } = useSWRConfig()
  const [saving, setSaving] = useState<string | null>(null)
  const staff = members.filter((m) => m.role === 'admin' || m.role === 'staff')
  const nameOf = (id: string) => {
    const m = staff.find((s) => s.id === id)
    return m ? m.fullName || m.email : id
  }

  // Open stays per city, to keep the split even.
  const load = useMemo(() => {
    const out: Record<string, number> = {}
    for (const r of reservations) {
      if (r.status === 'cancelled' || r.status === 'confirmed') continue
      for (const s of r.stays ?? []) out[s.city] = (out[s.city] ?? 0) + 1
    }
    return out
  }, [reservations])
  const ownerOf = (city: string) => Object.entries(owners).find(([c]) => c.toLowerCase() === city.toLowerCase())?.[1]
  const cities = [...new Set([...CITIES, ...Object.keys(load)])].sort(
    (a, b) => (load[b] ?? 0) - (load[a] ?? 0) || cityLabel(a, lang).localeCompare(cityLabel(b, lang)),
  )
  const perStaff = new Map<string, number>()
  for (const c of cities) {
    const o = ownerOf(c)
    if (o) perStaff.set(o, (perStaff.get(o) ?? 0) + (load[c] ?? 0))
  }
  const items = [{ value: NONE, label: t.cityOwnersNone }, ...staff.map((m) => ({ value: m.id, label: m.fullName || m.email }))]

  const change = async (city: string, staffId: string) => {
    setSaving(city)
    const { data, error } = await createClient().rpc('set_city_owner', {
      p_city: city,
      p_staff: staffId === NONE ? null : staffId,
    })
    setSaving(null)
    if (error) return toast.error(t.saveFailed)
    toast.success(t.cityOwnersSaved(cityLabel(city, lang), Number(data ?? 0)))
    mutate()
    mutateGlobal('reservations')
  }

  return (
    <section className="flex flex-col gap-3" aria-labelledby="city-owners-title">
      <div>
        <h3 id="city-owners-title" className="flex items-center gap-1.5 text-sm font-semibold">
          <MapPin className="size-4" aria-hidden="true" />
          {t.cityOwnersTitle}
        </h3>
        <p className="mt-1 max-w-3xl text-xs text-muted-foreground text-pretty">{t.cityOwnersDesc}</p>
      </div>
      {perStaff.size > 0 && (
        <p className="flex flex-wrap gap-1.5 text-xs">
          {[...perStaff.entries()].map(([id, n]) => (
            <span key={id} className="rounded-sm bg-secondary px-2 py-0.5 font-medium text-secondary-foreground">
              {t.cityOwnersLoad(nameOf(id), n)}
            </span>
          ))}
        </p>
      )}
      <ul className="grid gap-x-4 gap-y-1.5 rounded-md border bg-card p-3 sm:grid-cols-2 lg:grid-cols-3">
        {cities.map((city) => (
          <li key={city} className="flex items-center gap-2 text-sm">
            <span className="min-w-0 flex-1 truncate">
              {cityLabel(city, lang)}
              {load[city] ? <span className="ml-1 font-mono text-xs text-muted-foreground">{load[city]}</span> : null}
            </span>
            <Select
              items={items}
              value={ownerOf(city) ?? NONE}
              onValueChange={(v) => v && v !== (ownerOf(city) ?? NONE) && change(city, v as string)}
              disabled={saving === city}
            >
              <SelectTrigger aria-label={`${t.cityOwners} · ${cityLabel(city, lang)}`} className="h-8 w-40 text-xs">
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
          </li>
        ))}
      </ul>
    </section>
  )
}
