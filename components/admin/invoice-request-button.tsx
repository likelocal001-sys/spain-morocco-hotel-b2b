'use client'

import { Copy, Hourglass, Receipt } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { OutlookButton } from '@/components/outlook-button'
import { buildInvoiceRequestEmail } from '@/lib/hotel-emails'
import { proformaWaitsForRooming } from '@/lib/hotel-approval'
import { hotelMailRecipients } from '@/lib/hotel-managed'
import { useApp } from '@/lib/store'
import type { Hotel, Reservation, Stay } from '@/lib/types'
import { useAgencyRef } from './spanish-email-dialog'

/** Opens the invoice request to the hotel in Outlook: the stay, the agency's invoicing details, no city tax. */
export function InvoiceRequestButton({ reservation: r, stay, hotel }: { reservation: Reservation; stay: Stay; hotel: Hotel }) {
  const { t } = useApp()
  const agencyRef = useAgencyRef()
  const email = buildInvoiceRequestEmail(r, { key: hotel.id, hotel, stays: [stay] }, agencyRef(r.agencyId).billing)
  // No deposit: the hotel gives its proforma only with the final rooming list, so it is not asked before.
  if (proformaWaitsForRooming(r, stay))
    return (
      <p role="note" className="flex items-start gap-1.5 rounded-md border border-dashed bg-muted/40 px-2.5 py-2 text-[11px] text-muted-foreground">
        <Hourglass className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
        <span>
          <span className="block font-semibold text-foreground">{t.invoiceWaitRooming}</span>
          {t.invoiceWaitRoomingHint}
        </span>
      </p>
    )
  return (
    <div className="flex flex-col gap-1 rounded-md border border-primary/30 bg-secondary/40 px-2.5 py-2">
      <div className="flex flex-wrap gap-1">
        <OutlookButton size="sm" variant="outline" hotel={hotel} draft={{ to: hotelMailRecipients(hotel), ...email }} className="w-fit">
          <Receipt aria-hidden="true" />
          {t.invoiceRequestMail}
        </OutlookButton>
        {/* To answer in the thread already open with the hotel: paste the text into that email's reply. */}
        <Button
          type="button"
          size="sm"
          variant="ghost"
          title={t.invoiceRequestCopyHint}
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(email.body)
              toast.success(t.copied)
            } catch {
              toast.error(t.copyFailed)
            }
          }}
        >
          <Copy aria-hidden="true" />
          {t.copy}
        </Button>
      </div>
      <p className="text-[11px] font-medium text-destructive">{t.invoiceRequestHint}</p>
    </div>
  )
}
