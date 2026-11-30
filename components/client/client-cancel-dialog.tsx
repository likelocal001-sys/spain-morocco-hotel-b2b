'use client'

import { useState } from 'react'
import { AlertTriangle } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Label } from '@/components/ui/label'
import { formatShortDate, getStays, nightsBetween, stayPayments } from '@/lib/format'
import { cityLabel } from '@/lib/i18n'
import { useApp } from '@/lib/store'
import type { Reservation } from '@/lib/types'

/** Agencies may cancel only while the booking is pending or in progress and nothing has been paid. */
export function canAgencyCancel(r: Reservation) {
  return (r.status === 'pending' || r.status === 'in_progress') && !r.paid && !stayPayments(r).some((p) => p.paid)
}

export function ClientCancelDialog({ reservation: r, onClose }: { reservation: Reservation; onClose: () => void }) {
  const { t, lang, updateReservation } = useApp()
  const [checked, setChecked] = useState(false)
  const stays = getStays(r)
  const nights = stays.reduce((sum, s) => sum + nightsBetween(s.checkIn, s.checkOut), 0)

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t.clientCancelTitle}</DialogTitle>
          <DialogDescription className="sr-only">{t.clientCancelWarn}</DialogDescription>
        </DialogHeader>

        <div className="flex flex-col gap-1 rounded-md border bg-muted/40 px-3 py-2.5">
          <p className="flex flex-wrap items-baseline gap-2">
            <span className="font-mono text-xs text-muted-foreground">{r.id}</span>
            <span className="font-semibold">{r.groupName}</span>
          </p>
          <p className="font-mono text-xs text-muted-foreground">
            {formatShortDate(r.checkIn, lang)} – {formatShortDate(r.checkOut, lang)} · {nights}
            {t.nightsUnit}
          </p>
          <p className="text-sm">{stays.map((s) => cityLabel(s.city, lang)).join(' → ')}</p>
        </div>

        <ul className="flex flex-col gap-1.5 rounded-md bg-destructive/10 px-3 py-2.5 text-sm text-destructive">
          <li className="flex gap-2">
            <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
            {t.clientCancelWarn}
          </li>
          {r.status === 'in_progress' && (
            <li className="flex gap-2">
              <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
              {t.clientCancelWarnInProgress}
            </li>
          )}
        </ul>

        <Label className="flex items-start gap-2 text-sm font-normal">
          <Checkbox checked={checked} onCheckedChange={(on) => setChecked(Boolean(on))} className="mt-0.5" />
          {t.clientCancelCheck}
        </Label>

        <div className="-mx-4 -mb-4 flex flex-col-reverse gap-2 border-t bg-muted/50 p-4 sm:flex-row sm:justify-end">
          <Button type="button" variant="outline" onClick={onClose}>
            {t.goBack}
          </Button>
          <Button
            type="button"
            variant="destructive"
            disabled={!checked}
            onClick={() => {
              if (!checked || !canAgencyCancel(r)) return
              updateReservation(r.id, { status: 'cancelled' })
              toast(t.cancelledToast, { description: `${r.id} · ${r.groupName}` })
              onClose()
            }}
          >
            {t.clientCancelConfirm}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
