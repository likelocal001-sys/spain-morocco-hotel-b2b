'use client'

import { useState } from 'react'
import useSWR from 'swr'
import { Hotel as HotelIcon, Lock, MessageSquare, Send, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { HotelMapButton } from '@/components/hotel-map'
import { formatShortDate } from '@/lib/format'
import { formatMoney, hotelCurrency } from '@/lib/currency'
import { Money, useFx, useMoneyText } from '@/components/money'
import { hotelBill } from '@/lib/hotel-approval'
import { boardLabel, busAccessOf, hotelMealLines, rateBoard } from '@/lib/hotel-terms'
import { cityLabel } from '@/lib/i18n'
import { useApp } from '@/lib/store'
import { createClient } from '@/lib/supabase/client'
import type { BusAccess, Hotel, Reservation, RoomType } from '@/lib/types'
import { cn } from '@/lib/utils'
import { ContactEmail, ManagedBadge } from '@/components/managed-hotel'

export interface HotelComment {
  id: number
  hotel_id: string
  agency_id: string
  author_id: string
  author_name: string
  from_ops: boolean
  body: string
  created_at: string
}

/** Comments on one hotel. Row-level security returns only the agency's own thread to an agency. */
function useHotelComments(hotelId: string) {
  return useSWR(['hotel_comments', hotelId], async () => {
    const { data, error } = await createClient()
      .from('hotel_comments')
      .select('*')
      .eq('hotel_id', hotelId)
      .order('created_at', { ascending: true })
    if (error) throw error
    return (data ?? []) as HotelComment[]
  })
}

function Thread({
  hotelId,
  agencyId,
  comments,
  onChanged,
}: {
  hotelId: string
  agencyId: string
  comments: HotelComment[]
  onChanged: () => void
}) {
  const { t, lang, role, profile, agencyName } = useApp()
  const isOps = role !== 'client'
  const [body, setBody] = useState('')
  const [busy, setBusy] = useState(false)

  async function send() {
    const text = body.trim()
    if (!text) return
    setBusy(true)
    const { error } = await createClient().from('hotel_comments').insert({ hotel_id: hotelId, agency_id: agencyId, body: text })
    setBusy(false)
    if (error) return toast.error(t.saveFailed)
    setBody('')
    onChanged()
  }

  async function remove(id: number) {
    const { error } = await createClient().from('hotel_comments').delete().eq('id', id)
    if (error) return toast.error(t.saveFailed)
    onChanged()
  }

  const inputId = `hc-${hotelId}-${agencyId}`
  return (
    <div className="flex flex-col gap-2">
      {isOps && <p className="text-xs font-semibold">{agencyName(agencyId)}</p>}
      {comments.length === 0 ? (
        <p className="text-xs text-muted-foreground">{t.hotelCommentsEmpty}</p>
      ) : (
        <ul className="flex flex-col gap-1.5">
          {comments.map((c) => (
            <li
              key={c.id}
              className={cn('flex flex-col gap-0.5 rounded-md px-2.5 py-1.5 text-sm', c.from_ops ? 'ml-6 bg-primary/5' : 'mr-6 bg-muted')}
            >
              <span className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
                <span className="font-semibold text-foreground">{c.from_ops ? t.hotelCommentOps : agencyName(c.agency_id)}</span>
                {c.author_name && <span>· {c.author_name}</span>}
                <span className="font-mono">· {new Date(c.created_at).toLocaleString(lang === 'ko' ? 'ko-KR' : 'es-ES', { dateStyle: 'short', timeStyle: 'short' })}</span>
                {(isOps || c.author_id === profile.id) && (
                  <button
                    type="button"
                    onClick={() => remove(c.id)}
                    aria-label={t.hotelCommentDelete}
                    className="ml-auto rounded p-0.5 hover:bg-destructive/10 hover:text-destructive"
                  >
                    <Trash2 className="size-3" aria-hidden="true" />
                  </button>
                )}
              </span>
              <span className="whitespace-pre-wrap [overflow-wrap:anywhere]">{c.body}</span>
            </li>
          ))}
        </ul>
      )}
      <Label htmlFor={inputId} className="sr-only">
        {t.hotelCommentPlaceholder}
      </Label>
      <div className="flex items-end gap-2">
        <Textarea
          id={inputId}
          rows={2}
          maxLength={2000}
          value={body}
          placeholder={isOps ? t.hotelCommentReplyPh : t.hotelCommentPlaceholder}
          onChange={(e) => setBody(e.target.value)}
        />
        <Button type="button" size="sm" disabled={busy || !body.trim()} onClick={send}>
          <Send aria-hidden="true" />
          {t.hotelCommentSend}
        </Button>
      </div>
    </div>
  )
}

/**
 * Agency comments on a hotel: an agency writes and reads only its own thread; operations see every
 * agency's thread and can answer in it. Nobody else sees them (enforced by the database).
 */
export function HotelComments({ hotel, agencyId }: { hotel: Hotel; agencyId?: string }) {
  const { t, role, currentAgencyId } = useApp()
  const isOps = role !== 'client'
  const { data: comments = [], mutate, isLoading } = useHotelComments(hotel.id)
  const own = isOps ? agencyId : currentAgencyId
  const agencyIds = isOps ? [...new Set([...(own ? [own] : []), ...comments.map((c) => c.agency_id)])] : own ? [own] : []

  return (
    <section className="flex flex-col gap-3 rounded-lg border p-3">
      <h3 className="flex items-center gap-1.5 text-sm font-semibold">
        <MessageSquare className="size-4" aria-hidden="true" />
        {t.hotelCommentsTitle}
        <span className="text-xs font-normal text-muted-foreground">· {isOps ? t.hotelCommentsOpsNote : t.hotelCommentsAgencyNote}</span>
      </h3>
      {isLoading ? (
        <p className="text-xs text-muted-foreground">…</p>
      ) : agencyIds.length === 0 ? (
        <p className="text-xs text-muted-foreground">{t.hotelCommentsEmpty}</p>
      ) : (
        agencyIds.map((id) => (
          <Thread
            key={id}
            hotelId={hotel.id}
            agencyId={id}
            comments={comments.filter((c) => c.agency_id === id)}
            onChanged={() => mutate()}
          />
        ))
      )}
    </section>
  )
}

function Item({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <>
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0 break-words">{children}</dd>
    </>
  )
}

const ROOM_TYPES: { key: RoomType; label: string }[] = [
  { key: 'single', label: 'Single' },
  { key: 'twin', label: 'Twin' },
  { key: 'triple', label: 'Triple' },
]

/**
 * The hotel's working details for a booked hotel: contacts, bank account, rates and terms. Our
 * commission, internal notes and bank-change history are never shown here (the database does not
 * even send them to agencies).
 */
function HotelDetails({ hotel }: { hotel: Hotel }) {
  const { t, lang } = useApp()
  const cur = hotelCurrency(hotel)
  const money = useMoneyText()
  const contacts = (hotel.contacts ?? []).filter((c) => c.name || c.email || c.phone)
  const bank = hotel.bank
  const rates = ROOM_TYPES.filter((r) => hotel.rates?.[r.key] != null)
  const busLabel: Record<BusAccess, string> = { yes: t.busYes, paid: t.busPaid, reserve: t.busReserve, no: t.busNo }
  const tax = hotel.cityTax
  return (
    <section className="flex flex-col gap-2 rounded-lg border p-3" aria-label={t.hotelDetails}>
      <h3 className="text-sm font-semibold">{t.hotelDetails}</h3>
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1.5 text-sm">
        {contacts.length > 0 && (
          <Item label={t.contacts}>
            <ul className="flex flex-col gap-0.5">
              {contacts.map((c) => (
                <li key={c.id}>
                  {c.name && <span className="font-medium">{c.name}</span>}
                  {c.email && (
                    <ContactEmail hotel={hotel} email={c.email} icon={false} className="block font-mono text-xs underline underline-offset-2" />
                  )}
                  {c.phone && <span className="block font-mono text-xs">{c.phone}</span>}
                </li>
              ))}
            </ul>
          </Item>
        )}
        {bank?.iban && (
          <Item label={t.bankInfo}>
            <span className="block">
              {bank.bankName}
              {bank.holder && ` · ${bank.holder}`}
            </span>
            <span className="block font-mono text-xs tracking-wide">{bank.iban}</span>
            {bank.bic && <span className="block font-mono text-xs text-muted-foreground">BIC {bank.bic}</span>}
          </Item>
        )}
        {hotel.paymentDaysBefore != null && (
          <Item label={t.paymentDaysBefore}>D-{hotel.paymentDaysBefore}</Item>
        )}
        {rates.length > 0 && (
          <Item label={t.roomRates}>
            <span className="font-mono text-xs">
              {rates.map((r) => `${r.label} ${money(hotel.rates![r.key]!, cur, lang)}`).join(' · ')}
              {t.perNight}
            </span>
          </Item>
        )}
        {(hotel.ratesValidFrom || hotel.ratesValidTo) && (
          <Item label={t.ratesValid}>
            <span className="font-mono text-xs">
              {hotel.ratesValidFrom ?? '…'} – {hotel.ratesValidTo ?? '…'}
            </span>
          </Item>
        )}
        {hotel.ratesIncludeBreakfast != null && (
          <Item label={t.ratesBasis}>
            {boardLabel(rateBoard(hotel)!, t)}
            {!hotel.ratesIncludeBreakfast && hotel.breakfastPrice ? ` · ${money(hotel.breakfastPrice, cur, lang)}` : ''}
          </Item>
        )}
        {hotel.releaseDays != null && <Item label={t.releaseDays}>D-{hotel.releaseDays}</Item>}
        {hotel.cancellationPolicy && (
          <Item label={t.cancellationPolicy}>
            <span className="whitespace-pre-wrap">{hotel.cancellationPolicy}</span>
          </Item>
        )}
        {tax && (
          <Item label={t.cityTaxInfo}>
            {money(tax.amount, cur, lang)}
            {tax.maxNights ? ` · ${t.cityTaxMaxNights} ${tax.maxNights}${t.nightsUnit}` : ''} ·{' '}
            {tax.included ? t.cityTaxInRate : t.cityTaxGuestsPay}
          </Item>
        )}
        {hotel.foc && (
          <Item label={t.focInfo}>
            {t.focRuleText(hotel.foc.every, hotel.foc.free, hotel.foc.basis === 'persons')} · {t.rtRoom[hotel.foc.roomType ?? 'single']}
            {hotel.foc.note && ` · ${hotel.foc.note}`}
          </Item>
        )}
        <Item label={t.busAccess}>
          {busLabel[busAccessOf(hotel)]}
          {hotel.busNote && ` · ${hotel.busNote}`}
        </Item>
      </dl>
    </section>
  )
}

/**
 * What the agency and operations need to know about a hotel, and the agency's comments on it. An
 * agency sees the hotel's working details (contacts, bank, rates, terms) once its booking there is
 * confirmed; operations always see them.
 */
/** The group's rooms at this hotel: per stay, rooms × rate × nights for each room type, and the total. */
function GroupHotelBill({ reservation, hotel }: { reservation: Reservation; hotel: Hotel }) {
  const { t, lang, role } = useApp()
  // The agency sees a hotel only where it is booked; a stay still negotiated with it stays hidden.
  const bill = hotelBill(reservation, hotel, { bookedOnly: role === 'client' })
  const cur = hotelCurrency(hotel)
  const money = useMoneyText()
  // A Moroccan hotel's costs are not the agency's (sold in the package price, settled by TON EURASIA).
  if (!bill.stays.length || (role === 'client' && cur === 'MAD')) return null
  return (
    <section aria-label={t.hotelBillTitle} className="rounded-md border bg-card p-3">
      <h3 className="mb-2 text-sm font-semibold">
        {t.hotelBillTitle} <span className="font-normal text-muted-foreground">· {reservation.groupName}</span>
      </h3>
      <div className="flex flex-col gap-3">
        {bill.stays.map(({ stay, nights, lines, foc, vatAdded, total, complete }) => (
          <div key={stay.id}>
            <p className="mb-1 font-mono text-xs text-muted-foreground">
              {formatShortDate(stay.checkIn, lang)} → {formatShortDate(stay.checkOut, lang)} · {nights}
              {t.nightsUnit}
            </p>
            <table className="w-full text-xs tabular-nums">
              <thead>
                <tr className="text-muted-foreground">
                  <th className="py-0.5 text-left font-medium">{t.hotelBillRoom}</th>
                  <th className="py-0.5 text-right font-medium">{t.hotelBillRooms}</th>
                  <th className="py-0.5 text-right font-medium">{t.hotelBillRate}</th>
                  <th className="py-0.5 text-right font-medium">{t.hotelBillAmount}</th>
                </tr>
              </thead>
              <tbody>
                {lines.map((l) => (
                  <tr key={l.type} className="border-t">
                    <td className="py-1">{t.rtRoom[l.type]}</td>
                    <td className="py-1 text-right font-mono">
                      {l.rooms}
                      {t.hotelBillRoomUnit}
                    </td>
                    <td className="py-1 text-right font-mono">{l.rate == null ? t.hotelBillNoRate : <Money amount={l.rate} currency={cur} lang={lang} />}</td>
                    <td className="py-1 text-right font-mono">
                      {l.amount == null ? '—' : <Money amount={l.amount} currency={cur} lang={lang} />}
                      <span className="block text-[10px] text-muted-foreground">
                        {l.rate != null && `${l.rooms} × ${formatMoney(l.rate, cur, lang)} × ${nights}${t.nightsUnit}`}
                      </span>
                    </td>
                  </tr>
                ))}
                {foc && (
                  <tr className="border-t text-success">
                    <td className="py-1" colSpan={3}>
                      {foc.place ? t.sq.focBedLine(foc.rooms) : t.sq.focLine(foc.rooms, t.rtRoom[foc.type])}
                    </td>
                    <td className="py-1 text-right font-mono">
                      − <Money amount={foc.amount} currency={cur} lang={lang} />
                    </td>
                  </tr>
                )}
                {vatAdded && (
                  <tr className="border-t">
                    <td className="py-1" colSpan={3}>
                      {t.sq.vatLine(vatAdded.percent)}
                    </td>
                    <td className="py-1 text-right font-mono">
                      + <Money amount={vatAdded.amount} currency={cur} lang={lang} />
                    </td>
                  </tr>
                )}
                {bill.stays.length > 1 && (
                  <tr className="border-t font-semibold">
                    <td className="py-1" colSpan={3}>
                      {t.hotelBillSubtotal}
                    </td>
                    <td className="py-1 text-right font-mono">
                      <Money amount={total} currency={cur} lang={lang} />
                      {!complete && '+'}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        ))}
      </div>
      <p className="mt-2 flex items-baseline justify-between border-t-2 border-foreground/20 pt-2 text-sm font-bold">
        <span>{t.hotelBillTotal}</span>
        <Money amount={bill.total} currency={cur} lang={lang} className="font-mono tabular-nums" />
      </p>
      {!bill.complete && <p className="mt-1 text-[11px] font-semibold text-destructive">{t.hotelBillIncomplete}</p>}
      <p className="mt-1 text-[11px] text-muted-foreground">{t.hotelBillNote}</p>
    </section>
  )
}

export function HotelInfoDialog({
  hotel,
  agencyId,
  booked = false,
  reservation,
  onClose,
}: {
  hotel: Hotel
  agencyId?: string
  booked?: boolean
  /** The group the hotel was opened from: its rooms and amounts at this hotel are shown. */
  reservation?: Reservation
  onClose: () => void
}) {
  const { t, lang, role } = useApp()
  const fx = useFx()
  const meals = hotelMealLines(hotel, t, lang, fx)
  const showDetails = role !== 'client' || booked
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <HotelIcon className="size-5" aria-hidden="true" />
            {hotel.nameEs}
            <span className="text-sm font-normal text-muted-foreground">
              {hotel.stars}★ · {cityLabel(hotel.city, lang)}
            </span>
          </DialogTitle>
          <DialogDescription className="sr-only">{t.hotelCommentsTitle}</DialogDescription>
        </DialogHeader>
        <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
          {hotel.address && (
            <>
              <dt className="text-muted-foreground">{t.addressShort}</dt>
              <dd className="flex items-center gap-1">
                {hotel.address}
                <HotelMapButton hotel={hotel} compact />
              </dd>
            </>
          )}
          {hotel.phone && (
            <>
              <dt className="text-muted-foreground">{t.phoneShort}</dt>
              <dd className="font-mono">{hotel.phone}</dd>
            </>
          )}
          {meals.length > 0 && (
            <>
              <dt className="text-muted-foreground">{t.hotelMeals}</dt>
              <dd>
                {meals.map((m) => (
                  <span key={m} className="block">
                    {m}
                  </span>
                ))}
              </dd>
            </>
          )}
        </dl>
        {reservation && showDetails && <GroupHotelBill reservation={reservation} hotel={hotel} />}
        {showDetails ? (
          <HotelDetails hotel={hotel} />
        ) : (
          <p className="flex items-start gap-1.5 rounded-md bg-muted px-2.5 py-1.5 text-xs text-muted-foreground">
            <Lock className="mt-px size-3.5 shrink-0" aria-hidden="true" />
            {t.hotelDetailsAfterBooking}
          </p>
        )}
        <HotelComments hotel={hotel} agencyId={agencyId} />
      </DialogContent>
    </Dialog>
  )
}
