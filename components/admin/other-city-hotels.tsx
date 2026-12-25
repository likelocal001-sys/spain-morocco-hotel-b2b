'use client'

// A group can sleep in another city than the one on the agency's itinerary (a Casablanca day, the night in Fes):
// the hotel lists offer the hotels of another city with the same currency. The stay's city is left as the agency
// wrote it; only the hotel comes from elsewhere.
import { MapPin } from 'lucide-react'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { cityCurrency } from '@/lib/currency'
import { cityLabel } from '@/lib/i18n'
import { useApp } from '@/lib/store'
import type { Hotel } from '@/lib/types'

/** Cities whose hotels a stay in `city` may use: the other cities with hotels, in the same currency. */
export function otherHotelCities(hotels: Hotel[], city: string) {
  const cur = cityCurrency(city)
  return [...new Set(hotels.map((h) => h.city))].filter((c) => c && c !== city && cityCurrency(c) === cur).sort((a, b) => a.localeCompare(b))
}

/** The city whose hotels are listed: the one chosen, else the current hotel's, else the stay's. */
export const listedCity = (stayCity: string, chosen: string | null, hotel?: Hotel) => chosen ?? (hotel && hotel.city !== stayCity ? hotel.city : stayCity)

export function OtherCityPicker({
  stayCity,
  value,
  onChange,
  id,
}: {
  stayCity: string
  /** The city listed now. */
  value: string
  onChange: (city: string) => void
  id: string
}) {
  const { t, lang, hotels } = useApp()
  const cities = otherHotelCities(hotels, stayCity)
  if (!cities.length) return null
  const items = [stayCity, ...cities].map((c) => ({ value: c, label: c === stayCity ? t.otherCity.own(cityLabel(c, lang)) : cityLabel(c, lang) }))
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className="flex items-center gap-1 text-[11px] text-muted-foreground">
        <MapPin className="size-3" aria-hidden="true" />
        {t.otherCity.label}
      </label>
      <Select items={items} value={value} onValueChange={(v) => v && onChange(v as string)}>
        <SelectTrigger id={id} size="sm" className="h-7 w-full text-xs">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {items.map((i) => (
            <SelectItem key={i.value} value={i.value}>
              {i.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {value !== stayCity && <p className="text-[11px] font-medium text-warning-foreground">{t.otherCity.note(cityLabel(stayCity, lang), cityLabel(value, lang))}</p>}
    </div>
  )
}
