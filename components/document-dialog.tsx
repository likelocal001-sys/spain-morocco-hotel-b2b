'use client'

import { Copy, Download, Printer } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { cityLabel, stayRequestLabels } from '@/lib/i18n'
import {
  formatDate,
  getStays,
  nightsBetween,
  stayEstimateBreakdown,
  stayPayments,
  toISODate,
  totalRooms,
} from '@/lib/format'
import { printElement } from '@/lib/print'
import { hasLocation, mapsLinkFor } from '@/lib/maps'
import { conditionStatus, describeCondition, openConditions } from '@/lib/conditions'
import { useAttachmentDownload } from '@/hooks/use-attachment-download'
import { useApp } from '@/lib/store'
import { hotelMealLines } from '@/lib/hotel-terms'
import { cityCurrency, formatMoney, moneyText } from '@/lib/currency'
import { Money, MoneyTotal } from '@/components/money'
import { cn } from '@/lib/utils'
import { BrandLogo } from '@/components/brand-logo'
import type { Dict } from '@/lib/i18n'
import type { Hotel, Lang, Reservation, RoomType, Stay } from '@/lib/types'

export type DocumentKind = 'voucher' | 'payment'

export function DocRow({ label, value }: { label: React.ReactNode; value: React.ReactNode }) {
  return (
    <div className="grid grid-cols-[140px_1fr] gap-3 border-b border-dashed py-2 text-sm last:border-0">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="font-medium">{value}</dd>
    </div>
  )
}

export function DocHeader({ title, subtitle }: { title: string; subtitle: string }) {
  const { t, lang } = useApp()
  return (
    <div className="flex items-start justify-between gap-4 border-b-2 border-primary pb-4">
      <div>
        <BrandLogo />
        <p className="mt-1 font-mono text-[10px] font-bold tracking-widest text-primary">SPAIN HOTEL DESK</p>
        <h2 className="mt-2 text-xl font-bold">{title}</h2>
        <p className="text-xs text-muted-foreground">{subtitle}</p>
      </div>
      <div className="text-right text-xs text-muted-foreground">
        <p>{t.issuedOn}</p>
        <p className="font-mono text-foreground">{formatDate(toISODate(new Date()), lang)}</p>
      </div>
    </div>
  )
}

export function PrintButton({ title, disabled }: { title?: string; disabled?: boolean }) {
  const { t } = useApp()
  const handlePrint = (event: React.MouseEvent<HTMLButtonElement>) => {
    const scope = event.currentTarget.closest('[data-slot="dialog-content"], [role="dialog"]') ?? document
    const area = scope.querySelector<HTMLElement>('.print-area')
    if (area) printElement(area, title)
    else window.print()
  }
  return (
    <Button onClick={handlePrint} className="no-print" disabled={disabled}>
      <Printer aria-hidden="true" />
      {t.print}
    </Button>
  )
}

function HotelPaymentList({ reservation }: { reservation: Reservation }) {
  const { t, lang, hotelById } = useApp()
  const payments = stayPayments(reservation)
  // Each payment in its hotel's currency (dirhams in Morocco).
  const parts = payments.map((p) => ({ amount: p.amount ?? 0, currency: cityCurrency(p.stay.city) }))

  return (
    <section className="mt-4 flex flex-col gap-2.5" aria-label={t.stayPayments}>
      <h3 className="text-sm font-semibold">{t.stayPayments}</h3>
      <ol className="flex flex-col gap-2.5">
        {payments.map((p, index) => {
          const hotel = hotelById(p.stay.hotelId)
          const bank = hotel?.bank
          return (
            <li key={p.stay.id} className="rounded-lg border p-3">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-dashed pb-2">
                <span className="text-sm font-semibold">
                  <span className="font-mono text-muted-foreground">{index + 1}. </span>
                  {cityLabel(p.stay.city, lang)} · {hotel?.nameEs ?? t.unassigned}
                </span>
                {p.paid && (
                  <span className="rounded bg-success/10 px-1.5 py-0.5 text-[11px] font-semibold text-success">{t.paid}</span>
                )}
              </div>
              <dl>
                <DocRow
                  label={t.amountDue}
                  value={<Money amount={p.amount} currency={cityCurrency(p.stay.city)} lang={lang} className="font-mono text-base font-bold text-primary" />}
                />
                <DocRow
                  label={t.payBefore}
                  value={
                    <span className={cn('font-mono font-bold', !p.paid && 'text-destructive')}>
                      {formatDate(p.limit, lang)}
                    </span>
                  }
                />
                <DocRow
                  label={t.bankInfo}
                  value={
                    bank?.iban ? (
                      <span className="flex flex-col gap-0.5 text-xs">
                        <span>
                          {bank.bankName} · {bank.holder}
                        </span>
                        <span className="font-mono text-sm tracking-wide">{bank.iban}</span>
                        {bank.bic && <span className="font-mono text-muted-foreground">BIC {bank.bic}</span>}
                      </span>
                    ) : (
                      <span className="rounded bg-destructive/10 px-1.5 py-0.5 text-xs font-semibold text-destructive">
                        {t.bankMissing}
                      </span>
                    )
                  }
                />
              </dl>
            </li>
          )
        })}
      </ol>
      {payments.length > 1 && (
        <div className="flex items-center justify-between rounded-lg bg-secondary px-3 py-2 text-sm">
          <span className="font-medium">{t.totalAmount}</span>
          <MoneyTotal parts={parts} lang={lang} className="font-mono text-lg font-bold text-primary" />
        </div>
      )}
    </section>
  )
}

const ROOM_LABEL: Record<RoomType, string> = { single: 'Single', twin: 'Twin', triple: 'Triple' }

/** Rooms booked at one hotel with the negotiated rate per room-night, and what the stay costs in total. */
function stayRoomSummary(reservation: Reservation, stay: Stay, t: Dict, lang: Lang) {
  const breakdown = stayEstimateBreakdown(reservation, stay)
  const lines = breakdown.lines.map(
    (l) => `${ROOM_LABEL[l.type]} ${l.rooms} × ${l.rate != null ? `${formatMoney(l.rate, cityCurrency(stay.city), lang)}${t.perNight}` : t.rateTbd}`,
  )
  const amount = stayPayments(reservation).find((p) => p.stay.id === stay.id)?.amount
  return { lines, nights: breakdown.nights, total: amount || undefined }
}

/** Each special condition with the stay that fulfils it once the team has verified it. */
function conditionLines(reservation: Reservation, t: Dict, lang: Lang, hotelById: (id?: string) => Hotel | undefined) {
  return (reservation.specialConditions ?? []).map((c) => {
    const status = conditionStatus(reservation, c, hotelById)
    const where =
      status.state === 'verified'
        ? status.assigned
            .map((s) => `${cityLabel(s.city, lang)} · ${hotelById(s.hotelId)?.nameEs ?? ''}`)
            .join(', ')
        : undefined
    return { id: c.id, text: describeCondition(c, t, lang), where, verified: status.state === 'verified' }
  })
}

/** The whole itinerary as plain text, ready to paste into a message or email. */
function itineraryText(reservation: Reservation, t: Dict, lang: Lang, hotelById: (id?: string) => Hotel | undefined) {
  const lines = [`[${reservation.id}] ${reservation.groupName}`, t.itinerary, '']
  getStays(reservation).forEach((stay, index) => {
    const hotel = hotelById(stay.hotelId)
    const name = hotel ? `${hotel.nameEs} (${hotel.stars}★)` : `${t.unassigned} (${stay.stars}★)`
    lines.push(`${index + 1}. ${cityLabel(stay.city, lang)} · ${name}`)
    lines.push(
      `   ${formatDate(stay.checkIn, lang)} – ${formatDate(stay.checkOut, lang)} (${nightsBetween(stay.checkIn, stay.checkOut)}${t.nightsUnit})`,
    )
    if (hotel?.address) lines.push(`   ${t.addressShort}: ${hotel.address}`)
    if (hotel?.phone) lines.push(`   ${t.phoneShort}: ${hotel.phone}`)
    if (hotel) for (const meal of hotelMealLines(hotel, t, lang)) lines.push(`   ${meal}`)
    if (hotel && hasLocation(hotel)) lines.push(`   ${t.mapShort}: ${mapsLinkFor(hotel)}`)
    const rooms = stayRoomSummary(reservation, stay, t, lang)
    if (rooms.lines.length) lines.push(`   ${t.roomRates}: ${rooms.lines.join(', ')}`)
    if (rooms.total) lines.push(`   ${t.hotelTotal}: ${moneyText(rooms.total, cityCurrency(stay.city), lang)} (${rooms.nights}${t.nightsUnit})`)
    const requests = stayRequestLabels(stay, lang)
    if (requests.length) lines.push(`   ${t.requests}: ${requests.join(', ')}`)
    lines.push('')
  })
  const conditions = conditionLines(reservation, t, lang, hotelById)
  if (conditions.length) {
    lines.push(t.specialConditions)
    conditions.forEach((c, i) =>
      lines.push(`${i + 1}. ${c.text}${c.verified ? ` → ${c.where} ✓` : ` (${t.condPending})`}`),
    )
  }
  return lines.join('\n').trim()
}

async function copyText(text: string) {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    // Older in-app browsers: fall back to a hidden textarea.
    const area = document.createElement('textarea')
    area.value = text
    area.setAttribute('readonly', '')
    area.style.position = 'fixed'
    area.style.opacity = '0'
    document.body.appendChild(area)
    area.select()
    const ok = document.execCommand('copy')
    area.remove()
    return ok
  }
}

export function DocumentDialog({
  reservation,
  kind,
  onOpenChange,
}: {
  reservation: Reservation | null
  kind: DocumentKind
  onOpenChange: (open: boolean) => void
}) {
  const { t, lang, hotelById, agencyName, role } = useApp()
  const download = useAttachmentDownload()
  if (!reservation) return null
  const conditions = conditionLines(reservation, t, lang, hotelById)
  // Staff cannot hand out a voucher while a special condition is still unverified.
  const voucherLocked = kind === 'voucher' && role !== 'client' && openConditions(reservation, hotelById).length > 0
  const stays = getStays(reservation)
  const nights = stays.reduce((sum, s) => sum + nightsBetween(s.checkIn, s.checkOut), 0)
  const { single, twin, triple } = reservation.rooms

  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader className="no-print">
          <DialogTitle>{kind === 'voucher' ? t.voucher : t.paymentNotice}</DialogTitle>
          <DialogDescription className="font-mono">{reservation.id}</DialogDescription>
        </DialogHeader>

        <div className="print-area rounded-lg border bg-card p-5">
          <DocHeader
            title={kind === 'voucher' ? 'Hotel Voucher · 호텔 확정서' : 'Payment Notice · 결제 안내서'}
            subtitle={agencyName(reservation.agencyId)}
          />
          <dl className="mt-4">
            <DocRow label={t.reference} value={<span className="font-mono">{reservation.id}</span>} />
            <DocRow label={t.groupName} value={reservation.groupName} />
            <DocRow
              label={t.itinerary}
              value={
                <ol className="flex flex-col gap-1">
                  {stays.map((stay, index) => {
                    const hotel = hotelById(stay.hotelId)
                    const stayRequests = kind === 'voucher' ? stayRequestLabels(stay, lang) : []
                    return (
                      <li key={stay.id}>
                        <span className="font-mono text-muted-foreground">{index + 1}. </span>
                        {cityLabel(stay.city, lang)} · {hotel ? `${hotel.nameEs} · ${hotel.stars}★` : `${t.unassigned} · ${stay.stars}★`}
                        <span className="block font-mono text-xs text-muted-foreground">
                          {formatDate(stay.checkIn, lang)} – {formatDate(stay.checkOut, lang)} (
                          {nightsBetween(stay.checkIn, stay.checkOut)}
                          {t.nightsUnit})
                        </span>
                        {kind === 'voucher' && hotel && (hotel.address || hotel.phone || hotelMealLines(hotel, t, lang).length > 0) && (
                          <span className="mt-0.5 block text-xs font-normal text-muted-foreground">
                            {hotel.address && (
                              <span className="block">
                                {t.addressShort}:{' '}
                                {hasLocation(hotel) ? (
                                  <a
                                    href={mapsLinkFor(hotel)}
                                    target="_blank"
                                    rel="noreferrer"
                                    className="text-foreground underline decoration-border underline-offset-2"
                                  >
                                    {hotel.address}
                                  </a>
                                ) : (
                                  <span className="text-foreground">{hotel.address}</span>
                                )}
                              </span>
                            )}
                            {hotel.phone && (
                              <span className="block">
                                {t.phoneShort}:{' '}
                                <a href={`tel:${hotel.phone.replace(/[^+\d]/g, '')}`} className="font-mono text-foreground">
                                  {hotel.phone}
                                </a>
                              </span>
                            )}
                            {hotelMealLines(hotel, t, lang).map((meal) => (
                              <span key={meal} className="block text-foreground">
                                {meal}
                              </span>
                            ))}
                          </span>
                        )}
                        {kind === 'voucher' &&
                          (() => {
                            const rooms = stayRoomSummary(reservation, stay, t, lang)
                            if (!rooms.lines.length) return null
                            return (
                              <span className="mt-1 block rounded border border-dashed px-2 py-1 text-xs font-normal">
                                <span className="flex flex-wrap gap-x-3 gap-y-0.5">
                                  {rooms.lines.map((line) => (
                                    <span key={line} className="font-mono">
                                      {line}
                                    </span>
                                  ))}
                                </span>
                                {rooms.total != null && (
                                  <span className="mt-0.5 flex justify-between border-t border-dashed pt-0.5">
                                    <span className="text-muted-foreground">
                                      {t.hotelTotal} ({rooms.nights}
                                      {t.nightsUnit})
                                    </span>
                                    <Money amount={rooms.total} currency={cityCurrency(stay.city)} lang={lang} className="font-mono font-bold" />
                                  </span>
                                )}
                              </span>
                            )
                          })()}
                        {stayRequests.length > 0 && (
                          <span className="mt-1 block rounded bg-warning/15 px-2 py-1 text-xs font-normal">
                            <span className="font-semibold">{t.requests}: </span>
                            {stayRequests.join(', ')}
                          </span>
                        )}
                      </li>
                    )
                  })}
                </ol>
              }
            />
            <DocRow
              label={`${t.checkIn} / ${t.checkOut}`}
              value={`${formatDate(reservation.checkIn, lang)} – ${formatDate(reservation.checkOut, lang)} (${nights}${t.nightsUnit})`}
            />
            <DocRow
              label={t.guests}
              value={`Single ${single} · Twin ${twin} · Triple ${triple} = ${totalRooms(reservation.rooms)}${t.roomsUnit}`}
            />
            <DocRow label={t.board} value={reservation.breakfast ? t.boardBB : t.boardRO} />
            {kind === 'voucher' && conditions.length > 0 && (
              <DocRow
                label={t.specialConditions}
                value={
                  <ol className="flex flex-col gap-1">
                    {conditions.map((c, i) => (
                      <li key={c.id} className="rounded border border-primary/40 px-2 py-1">
                        <span className="font-mono text-muted-foreground">{i + 1}. </span>
                        {c.text}
                        <span className={cn('block text-xs', c.verified ? 'font-semibold' : 'text-muted-foreground')}>
                          {c.verified ? `→ ${c.where} ✓` : t.condPending}
                        </span>
                      </li>
                    ))}
                  </ol>
                }
              />
            )}
            {kind === 'voucher' &&
              (() => {
                const parts = stayPayments(reservation).map((p) => ({ amount: p.amount ?? 0, currency: cityCurrency(p.stay.city) }))
                return parts.some((p) => p.amount > 0) ? (
                  <DocRow
                    label={t.totalAmount}
                    value={<MoneyTotal parts={parts} lang={lang} className="font-mono text-base font-bold text-primary" />}
                  />
                ) : null
              })()}
            {kind === 'voucher' && reservation.requests?.trim() && (
              <DocRow label={t.commonRequests} value={reservation.requests} />
            )}
          </dl>
          {kind === 'payment' && <HotelPaymentList reservation={reservation} />}
          <p className="mt-4 rounded-md bg-muted px-3 py-2 text-xs text-muted-foreground">
            {kind === 'voucher' ? t.voucherNote : t.paymentWarning}
          </p>
        </div>

        {voucherLocked && (
          <p role="alert" className="no-print rounded-md bg-destructive/10 px-3 py-2 text-sm font-medium text-destructive">
            {t.voucherConditionsOpen}
          </p>
        )}
        <div className="no-print flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          {kind === 'voucher' && (
            <Button
              variant="outline"
              disabled={voucherLocked}
              onClick={async () => {
                const ok = await copyText(itineraryText(reservation, t, lang, hotelById))
                if (ok) toast.success(t.itineraryCopied)
                else toast.error(t.copyFailed)
              }}
            >
              <Copy aria-hidden="true" />
              {t.copyItinerary}
            </Button>
          )}
          {kind === 'voucher' && reservation.voucherFile && (
            <Button
              variant="outline"
              onClick={() => reservation.voucherFile && download(reservation.voucherFile)}
            >
              <Download aria-hidden="true" />
              {t.originalVoucher}
            </Button>
          )}
          <PrintButton disabled={voucherLocked} />
        </div>
      </DialogContent>
    </Dialog>
  )
}
