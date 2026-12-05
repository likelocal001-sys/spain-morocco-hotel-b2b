'use client'

import { useState } from 'react'
import { Bus, Mail, Pencil, Phone, Plus, Trash2 } from 'lucide-react'
import { HotelMapButton } from '@/components/hotel-map'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { formatEUR, getStays } from '@/lib/format'
import { CITIES, cityLabel } from '@/lib/i18n'
import { hasLocation } from '@/lib/maps'
import { useApp } from '@/lib/store'
import { cn } from '@/lib/utils'
import type { Hotel } from '@/lib/types'
import { HotelFormDialog } from './hotel-form-dialog'
import { TrashButton, TrashDialog, TypedDeleteDialog } from './delete-dialogs'

export function HotelsTab() {
  const { t, lang, hotels, role, reservations, deleteHotel } = useApp()
  const isManager = role === 'admin'
  const [deletingHotel, setDeletingHotel] = useState<Hotel | null>(null)
  const [trashOpen, setTrashOpen] = useState(false)
  // Non-cancelled reservations that use a hotel; the database refuses to delete it while any exist.
  const usedBy = (hotelId: string) =>
    reservations
      .filter((r) => r.status !== 'cancelled' && getStays(r).some((s) => s.hotelId === hotelId))
      .map((r) => r.id)
  const [query, setQuery] = useState('')
  const [city, setCity] = useState('all')
  const [onlyParador, setOnlyParador] = useState(false)
  const [editing, setEditing] = useState<Hotel | 'new' | null>(null)

  const filterCities = [...new Set<string>([...CITIES, ...hotels.map((h) => h.city)])].sort((a, b) =>
    a.localeCompare(b, 'es', { sensitivity: 'base' }),
  )
  const cityItems = [
    { value: 'all', label: t.allCities },
    ...filterCities.map((c) => ({ value: c, label: cityLabel(c, lang) })),
  ]

  const rows = hotels.filter((h) => {
    const q = query.trim().toLowerCase()
    return (
      (city === 'all' || h.city === city) &&
      (!onlyParador || h.parador) &&
      (!q || h.nameEs.toLowerCase().includes(q))
    )
  })

  return (
    <section className="rounded-md border bg-card">
      <div className="flex flex-col gap-2 border-b p-3 sm:flex-row sm:items-center">
        <label htmlFor="hotel-search" className="sr-only">
          {t.searchHotels}
        </label>
        <Input
          id="hotel-search"
          type="search"
          placeholder={t.searchHotels}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          className="sm:max-w-xs"
        />
        <Select items={cityItems} value={city} onValueChange={(v) => v && setCity(v as string)}>
          <SelectTrigger className="w-full sm:w-44" aria-label={t.city}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {cityItems.map((item) => (
              <SelectItem key={item.value} value={item.value}>
                {item.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Label className="flex w-fit items-center gap-2 text-xs font-normal">
          <Checkbox checked={onlyParador} onCheckedChange={(on) => setOnlyParador(Boolean(on))} />
          {t.onlyParador}
        </Label>
        <span className="text-xs text-muted-foreground sm:ml-auto">
          {rows.length}
          {t.hotelCount}
        </span>
        {isManager && <TrashButton onClick={() => setTrashOpen(true)} />}
        <Button onClick={() => setEditing('new')}>
          <Plus aria-hidden="true" />
          {t.addHotel}
        </Button>
      </div>

      <Table className="min-w-[1000px]">
        <TableHeader>
          <TableRow className="bg-muted/50 hover:bg-muted/50">
            <TableHead className="pl-4">{t.hotelNameEs}</TableHead>
            <TableHead>{t.city}</TableHead>
            <TableHead>{t.grade}</TableHead>
            <TableHead>{t.contacts}</TableHead>
            <TableHead>{t.feeRateLabel}</TableHead>
            <TableHead>{t.busParking}</TableHead>
            <TableHead>{t.priceNotes}</TableHead>
            <TableHead className="pr-4 text-right">
              <span className="sr-only">{t.edit}</span>
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((h) => (
            <TableRow key={h.id}>
              <TableCell className="pl-4">
                <p className="flex flex-wrap items-center gap-1.5 text-sm font-medium">
                  {h.nameEs}
                  {h.parador && (
                    <span className="rounded-sm bg-brand/15 px-1.5 py-px text-[10px] font-semibold text-brand">
                      {t.paradorLabel}
                    </span>
                  )}
                </p>
                {hasLocation(h) ? (
                  <HotelMapButton hotel={h} />
                ) : (
                  <span className="text-[11px] text-muted-foreground">{t.noLocation}</span>
                )}
              </TableCell>
              <TableCell className="text-xs">{cityLabel(h.city, lang)}</TableCell>
              <TableCell>
                <span className="font-mono text-xs text-warning-foreground" aria-label={`${h.stars}${t.starsSuffix}`}>
                  {'★'.repeat(h.stars)}
                  <span className="text-border">{'★'.repeat(5 - h.stars)}</span>
                </span>
              </TableCell>
              <TableCell>
                <ul className="flex flex-col gap-1.5">
                  {h.contacts.map((c) => (
                    <li key={c.id}>
                      {c.name && <p className="text-xs font-medium">{c.name}</p>}
                      {c.email && (
                        <a
                          href={`mailto:${c.email}`}
                          className="flex items-center gap-1 text-xs text-brand hover:underline"
                        >
                          <Mail className="size-3" aria-hidden="true" />
                          {c.email}
                        </a>
                      )}
                      {c.phone && (
                        <a
                          href={`tel:${c.phone.replace(/\s/g, '')}`}
                          className="flex items-center gap-1 font-mono text-[11px] text-muted-foreground hover:text-foreground"
                        >
                          <Phone className="size-3" aria-hidden="true" />
                          {c.phone}
                        </a>
                      )}
                    </li>
                  ))}
                </ul>
              </TableCell>
              <TableCell className="font-mono text-xs tabular-nums">{formatEUR(h.feeRate, lang)}</TableCell>
              <TableCell>
                <span
                  className={cn(
                    'inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-medium',
                    h.busParking ? 'bg-success/10 text-success' : 'bg-destructive/10 text-destructive',
                  )}
                >
                  <Bus className="size-3" aria-hidden="true" />
                  {h.busParking ? t.available : t.unavailable}
                </span>
              </TableCell>
              <TableCell className="max-w-[340px] text-xs whitespace-normal text-muted-foreground">{h.notes}</TableCell>
              <TableCell className="pr-4 text-right whitespace-nowrap">
                {isManager && (
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    className="text-destructive hover:bg-destructive/10 hover:text-destructive"
                    aria-label={`${t.deleteHotel}: ${h.nameEs}`}
                    title={t.deleteHotel}
                    onClick={() => setDeletingHotel(h)}
                  >
                    <Trash2 />
                  </Button>
                )}
                <Button variant="ghost" size="icon-sm" aria-label={`${t.edit}: ${h.nameEs}`} onClick={() => setEditing(h)}>
                  <Pencil />
                </Button>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>

      {deletingHotel && (
        <TypedDeleteDialog
          title={t.deleteHotelTitle}
          warn={
            usedBy(deletingHotel.id).length
              ? `${t.errHotelInUse}: ${usedBy(deletingHotel.id).join(', ')}`
              : t.deleteHotelWarn
          }
          subject={`${deletingHotel.nameEs} · ${cityLabel(deletingHotel.city, lang)}`}
          expected={deletingHotel.nameEs}
          typeLabel={t.deleteTypeName}
          onDelete={() => deleteHotel(deletingHotel.id, deletingHotel.nameEs)}
          onClose={() => setDeletingHotel(null)}
        />
      )}
      {trashOpen && <TrashDialog kind="hotel" onClose={() => setTrashOpen(false)} />}
      {editing && <HotelFormDialog hotel={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />}
    </section>
  )
}
