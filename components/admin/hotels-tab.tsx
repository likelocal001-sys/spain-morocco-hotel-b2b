'use client'

import { useState } from 'react'
import { Ban, Bus, Mail, Pencil, Phone, Plus, Trash2 } from 'lucide-react'
import { HotelMapButton } from '@/components/hotel-map'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { formatEUR, getStays } from '@/lib/format'
import { cityLabel, cityOptions } from '@/lib/i18n'
import { busAccessOf, byHotelName, hotelInfoGaps, type HotelInfoGap } from '@/lib/hotel-terms'
import { hasLocation } from '@/lib/maps'
import { banLabel } from '@/lib/hotel-bans'
import { useApp } from '@/lib/store'
import { cn } from '@/lib/utils'
import type { Hotel } from '@/lib/types'
import { HotelFormDialog } from './hotel-form-dialog'
import { HotelNoticeButton } from './hotel-notice'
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
  const [stars, setStars] = useState('all')
  const [onlyParador, setOnlyParador] = useState(false)
  const [editing, setEditing] = useState<Hotel | 'new' | null>(null)

  const [onlyIncomplete, setOnlyIncomplete] = useState(false)
  const [onlyBanned, setOnlyBanned] = useState(false)
  const cityItems = [{ value: 'all', label: t.allCities }, ...cityOptions(lang, hotels.map((h) => h.city))]
  const gapLabel: Record<HotelInfoGap, string> = {
    address: t.gapAddress,
    phone: t.gapPhone,
    email: t.gapEmail,
    bank: t.gapBank,
    iban: t.gapIban,
    city: t.gapCity,
    stars: t.gapStars,
    rates: t.gapRates,
    ratesSeason: t.gapRatesSeason,
    ratesBasis: t.gapRatesBasis,
    payment: t.gapPayment,
    release: t.gapRelease,
    cancellation: t.gapCancellation,
    cityTax: t.gapCityTax,
    bus: t.gapBus,
  }
  const busLabel = { yes: t.busYes, paid: t.busPaid, reserve: t.busReserve, no: t.busNo }
  const incompleteCount = hotels.filter((h) => hotelInfoGaps(h).length).length
  // Star ratings of the hotels in the chosen city, with how many hotels each has.
  const cityHotels = hotels.filter((h) => city === 'all' || h.city === city)
  const starItems = [
    { value: 'all', label: t.allStars },
    ...[...new Set(cityHotels.map((h) => h.stars ?? 0))]
      .sort((a, b) => b - a)
      .map((s) => ({
        value: String(s),
        label: `${s ? `${s}★` : t.gapStars} (${cityHotels.filter((h) => (h.stars ?? 0) === s).length})`,
      })),
  ]
  // A rating the chosen city does not have shows every hotel instead of none.
  const currentStars = starItems.some((i) => i.value === stars) ? stars : 'all'

  const rows = hotels.filter((h) => {
    const q = query.trim().toLowerCase()
    return (
      (city === 'all' || h.city === city) &&
      (currentStars === 'all' || String(h.stars ?? 0) === currentStars) &&
      (!onlyParador || h.parador) &&
      (!onlyIncomplete || hotelInfoGaps(h).length > 0) &&
      (!onlyBanned || Boolean(h.bans?.length)) &&
      (!q || h.nameEs.toLowerCase().includes(q))
    )
  }).sort(byHotelName)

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
        <Select items={starItems} value={currentStars} onValueChange={(v) => v && setStars(v as string)}>
          <SelectTrigger className="w-full sm:w-36" aria-label={t.inqStars}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {starItems.map((item) => (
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
        <Label className="flex w-fit items-center gap-2 text-xs font-normal">
          <Checkbox checked={onlyIncomplete} onCheckedChange={(on) => setOnlyIncomplete(Boolean(on))} />
          {t.onlyIncomplete}
          {incompleteCount > 0 && (
            <span className="rounded-sm bg-destructive px-1.5 py-px font-mono text-[10px] font-bold text-white">{incompleteCount}</span>
          )}
        </Label>
        <Label className="flex w-fit items-center gap-2 text-xs font-normal">
          <Checkbox checked={onlyBanned} onCheckedChange={(on) => setOnlyBanned(Boolean(on))} />
          {t.banFilterOnly}
        </Label>
        <span className="text-xs text-muted-foreground sm:ml-auto">
          {rows.length}
          {t.hotelCount}
        </span>
        {isManager && <TrashButton onClick={() => setTrashOpen(true)} />}
        <HotelNoticeButton />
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
            <TableHead className="sticky right-0 bg-muted pr-4 text-right">
              <span className="sr-only">{t.edit}</span>
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((h) => {
            const gaps = hotelInfoGaps(h)
            const bus = busAccessOf(h)
            return (
            <TableRow key={h.id} className={cn(gaps.length > 0 && 'bg-destructive/[0.03]')}>
              {/* Wraps, so a long list of missing fields does not push the buttons out of view. */}
              <TableCell className="min-w-[220px] max-w-[360px] pl-4 whitespace-normal">
                <p className="flex flex-wrap items-center gap-1.5 text-sm font-medium">
                  {h.nameEs}
                  {h.parador && (
                    <span className="rounded-sm bg-brand/15 px-1.5 py-px text-[10px] font-semibold text-brand">
                      {t.paradorLabel}
                    </span>
                  )}
                  {h.bans?.map((b) => (
                    <span key={b.brand} className="flex items-center gap-0.5 rounded-sm border border-destructive px-1.5 py-px text-[10px] font-bold text-destructive">
                      <Ban className="size-3" aria-hidden="true" />
                      {t.banBadge(banLabel(b, t.banExceptWord))}
                    </span>
                  ))}
                  {gaps.length > 0 && (
                    <span className="rounded-sm bg-destructive px-1.5 py-px text-[10px] font-bold text-white">
                      {t.hotelIncomplete}
                    </span>
                  )}
                </p>
                {gaps.length > 0 && (
                  <p className="text-[11px] text-destructive">
                    {t.hotelIncompleteMissing}: {gaps.map((g) => gapLabel[g]).join(', ')}
                  </p>
                )}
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
                    bus === 'no'
                      ? 'bg-destructive/10 text-destructive'
                      : bus === 'yes'
                        ? 'bg-success/10 text-success'
                        : 'bg-warning/15 text-warning-foreground',
                  )}
                >
                  <Bus className="size-3" aria-hidden="true" />
                  {busLabel[bus]}
                </span>
              </TableCell>
              <TableCell className="max-w-[340px] text-xs whitespace-normal text-muted-foreground">{h.notes}</TableCell>
              {/* Always on screen, even when the table scrolls sideways. */}
              <TableCell className="sticky right-0 bg-card pr-4 text-right whitespace-nowrap shadow-[-8px_0_8px_-8px_rgba(0,0,0,0.15)]">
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
            )
          })}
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
