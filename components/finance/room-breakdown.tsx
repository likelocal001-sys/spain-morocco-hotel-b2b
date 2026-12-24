'use client'

import { useMoneyText } from '@/components/money'
import { cityCurrency } from '@/lib/currency'
import { expectedInvoice } from '@/lib/hotel-approval'
import { useApp } from '@/lib/store'
import type { Reservation, RoomType, Stay } from '@/lib/types'
import { cn } from '@/lib/utils'

/** S (single) · D (double/twin) · T (triple), as hotels write them. */
const CODE: Record<RoomType, string> = { single: 'S', twin: 'D', triple: 'T' }

/**
 * How the stay's amount is made, for finance to check against the invoice:
 * "(S × 3) + (D × 10) + (T × 2) = 15실 · 2박", then each room type's rate × rooms × nights, the free rooms,
 * the VAT added and the total.
 */
export function RoomBreakdown({ reservation, stay, hotelId, className }: { reservation: Reservation; stay: Stay; hotelId: string; className?: string }) {
  const { t, lang, hotelById } = useApp()
  const money = useMoneyText()
  const bill = expectedInvoice(reservation, stay, hotelById(hotelId))
  if (!bill) return null
  const cur = cityCurrency(stay.city)
  const rooms = bill.lines.reduce((s, l) => s + l.rooms, 0)
  return (
    <div data-testid="room-breakdown" className={cn('mt-1 flex flex-col gap-0.5 text-left font-mono text-[10px] leading-snug text-muted-foreground', className)}>
      <span className="font-semibold text-foreground">
        {bill.lines.map((l) => `(${CODE[l.type]} × ${l.rooms})`).join(' + ')} = {t.fin.rbRooms(rooms)} · {t.fin.rbNights(bill.nights)}
      </span>
      {bill.lines.map((l) => (
        <span key={l.type}>
          {CODE[l.type]} {t.rtRoom[l.type]} {money(l.rate, cur, lang)} × {t.fin.rbRooms(l.rooms)} × {t.fin.rbNights(bill.nights)} = {money(l.amount, cur, lang)}
        </span>
      ))}
      {bill.foc && (
        <span>
          {t.fin.rbFoc(bill.foc.place ? `${CODE.twin}½` : CODE[bill.foc.type], bill.foc.rooms)} −{money(bill.foc.amount, cur, lang)}
        </span>
      )}
      {bill.vatAdded && (
        <span>
          {t.fin.rbVat(bill.vatAdded.percent)} +{money(bill.vatAdded.amount, cur, lang)}
        </span>
      )}
      <span className="border-t pt-0.5 font-bold text-foreground">
        {t.fin.rbTotal} {money(bill.total, cur, lang)}
      </span>
    </div>
  )
}
