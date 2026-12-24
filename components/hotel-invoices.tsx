'use client'

import { useState } from 'react'
import { Receipt } from 'lucide-react'
import { InvoiceVersionLinks } from '@/components/invoice-versions'
import { invoiceVersions } from '@/lib/hotel-approval'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { formatShortDate, getStays, hasInvoice } from '@/lib/format'
import { cityLabel } from '@/lib/i18n'
import { useApp } from '@/lib/store'
import type { Reservation } from '@/lib/types'

/** The hotels' invoices of a booking, for the agency to open (shown once there is at least one). */
export function HotelInvoicesButton({ reservation: r }: { reservation: Reservation }) {
  const { t, lang, hotelById } = useApp()
  const [open, setOpen] = useState(false)
  const stays = getStays(r).filter((s) => s.hotelId)
  const count = stays.filter((s) => hasInvoice(r, s.id)).length
  if (r.status === 'cancelled' || count === 0) return null
  return (
    <>
      <Button variant="outline" size="xs" onClick={() => setOpen(true)}>
        <Receipt aria-hidden="true" />
        {t.invoiceButton}
        <span className="font-mono tabular-nums">
          {count}/{stays.length}
        </span>
      </Button>
      {open && (
        <Dialog open onOpenChange={(o) => !o && setOpen(false)}>
          <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-lg">
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2">
                <Receipt className="size-5" aria-hidden="true" />
                {t.hotelInvoiceTitle}
              </DialogTitle>
              <DialogDescription>
                <span className="font-mono">{r.id}</span> · {r.groupName}
              </DialogDescription>
            </DialogHeader>
            <p className="text-xs text-muted-foreground">{t.hotelInvoiceDesc}</p>
            <ul className="flex flex-col gap-2">
              {stays.map((stay) => {
                const versions = hasInvoice(r, stay.id) ? invoiceVersions(r.negotiation?.[stay.id]) : []
                return (
                  <li key={stay.id} className="flex flex-wrap items-center justify-between gap-2 rounded-md border p-3">
                    <p className="text-sm font-semibold">
                      {hotelById(stay.hotelId)?.nameEs}
                      <span className="ml-1.5 text-xs font-normal text-muted-foreground">
                        {cityLabel(stay.city, lang)} · {formatShortDate(stay.checkIn, lang)}–{formatShortDate(stay.checkOut, lang)}
                      </span>
                    </p>
                    {versions.length ? (
                      <InvoiceVersionLinks versions={versions} city={stay.city} className="text-xs" />
                    ) : (
                      <span className="text-xs text-muted-foreground">{t.invoiceNone}</span>
                    )}
                  </li>
                )
              })}
            </ul>
          </DialogContent>
        </Dialog>
      )}
    </>
  )
}
