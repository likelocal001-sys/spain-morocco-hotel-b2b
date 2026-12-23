'use client'

import { Copy, Receipt } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { OutlookButton } from '@/components/outlook-button'
import { buildInvoiceRequestEmail } from '@/lib/hotel-emails'
import { hotelMailRecipients } from '@/lib/hotel-managed'
import { useApp } from '@/lib/store'
import type { Hotel, Reservation, Stay } from '@/lib/types'
import { useAgencyRef } from './spanish-email-dialog'

/** Opens the invoice request to the hotel in Outlook: the stay, the agency's invoicing details, no city tax. */
export function InvoiceRequestButton({ reservation: r, stay, hotel }: { reservation: Reservation; stay: Stay; hotel: Hotel }) {
  const { t } = useApp()
  const agencyRef = useAgencyRef()
  const email = buildInvoiceRequestEmail(r, { key: hotel.id, hotel, stays: [stay] }, agencyRef(r.agencyId).billing)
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
