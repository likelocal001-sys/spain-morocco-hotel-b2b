'use client'

// Cancellation email to a hotel the team moves away from: the staff member writes the reason (in the hotel's
// language), and Outlook opens with the email ready to send. Wholesaler hotels stay blocked by OutlookButton.
import { useId, useState } from 'react'
import { Mail } from 'lucide-react'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { OutlookButton } from '@/components/outlook-button'
import { internalCheck } from '@/lib/hotel-approval'
import { buildHotelCancelEmail } from '@/lib/hotel-emails'
import { hotelMailRecipients } from '@/lib/hotel-managed'
import { useApp } from '@/lib/store'
import type { Hotel, Reservation, Stay } from '@/lib/types'

export function HotelCancelMail({ reservation, hotel, stays }: { reservation: Reservation; hotel?: Hotel; stays: Stay[] }) {
  const { t } = useApp()
  const id = useId()
  const [reason, setReason] = useState('')
  if (!hotel || !stays.length) return null
  // Moroccan hotels are written to in French, the others in Spanish.
  const lang = internalCheck(stays[0]) ? 'fr' : 'es'
  const recipients = hotelMailRecipients(hotel)
  const ready = reason.trim().length >= 3
  const email = buildHotelCancelEmail(reservation, { key: hotel.id, hotel, stays }, reason, lang)
  return (
    <div className="flex flex-col gap-1.5 rounded-md border bg-muted/30 p-2.5" data-testid="hotel-cancel-mail">
      <p className="flex items-center gap-1.5 text-xs font-semibold">
        <Mail className="size-3.5" aria-hidden="true" />
        {t.cancelMail.title} · {hotel.nameEs}
      </p>
      <Label htmlFor={id} className="text-xs font-normal">
        {t.cancelMail.reason(lang)}
      </Label>
      <Textarea
        id={id}
        value={reason}
        maxLength={1000}
        placeholder={t.cancelMail.placeholder(lang)}
        onChange={(e) => setReason(e.target.value)}
        className="min-h-16 text-sm"
      />
      <p className="text-[11px] text-muted-foreground">{recipients.length ? t.cancelMail.hint : t.cancelMail.noAddress}</p>
      <OutlookButton
        hotel={hotel}
        size="sm"
        variant="outline"
        className="w-fit"
        disabled={!ready || !recipients.length}
        title={ready ? undefined : t.cancelMail.reasonNeeded}
        draft={{ to: recipients, ...email }}
      >
        <Mail aria-hidden="true" />
        {t.cancelMail.open}
      </OutlookButton>
    </div>
  )
}
