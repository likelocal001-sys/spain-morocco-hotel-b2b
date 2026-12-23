'use client'

import { useState } from 'react'
import { AlertTriangle } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { formatShortDate, getStays, isBlockSecured, nightsBetween, stayPayments } from '@/lib/format'
import { cityLabel } from '@/lib/i18n'
import { useApp } from '@/lib/store'
import type { Reservation } from '@/lib/types'

/**
 * 'direct': no hotel blocked yet (still pending, or operations are only asking hotels) → the agency cancels
 *   itself, e.g. a group entered by mistake; operations are told and let the hotels they asked know.
 * 'request': a hotel holds rooms (step 4) or the booking is confirmed → the agency asks operations to cancel,
 *   so the blocks can be passed on or released before the deadline.
 * Paid bookings go through operations directly.
 */
export function agencyCancelMode(r: Reservation): 'direct' | 'request' | null {
  if (r.paid || stayPayments(r).some((p) => p.paid)) return null
  const blocked = getStays(r).some((s) => isBlockSecured(r, s.id))
  if (r.status === 'pending' || (r.status === 'in_progress' && !blocked)) return 'direct'
  if ((r.status === 'in_progress' || r.status === 'confirmed') && r.cancelRequest?.status !== 'open') return 'request'
  return null
}

export function ClientCancelDialog({ reservation: r, onClose }: { reservation: Reservation; onClose: () => void }) {
  const { t, lang, updateReservation } = useApp()
  const [checked, setChecked] = useState(false)
  const [reason, setReason] = useState('')
  const mode = agencyCancelMode(r)
  const stays = getStays(r)
  const nights = stays.reduce((sum, s) => sum + nightsBetween(s.checkIn, s.checkOut), 0)

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{mode === 'request' ? t.clientCancelRequestTitle : t.clientCancelTitle}</DialogTitle>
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
          {mode === 'request' ? (
            <>
              <li className="flex gap-2">
                <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                {r.status === 'confirmed' ? t.clientCancelConfirmedWarn : t.clientCancelRequestWarn}
              </li>
              <li className="flex gap-2">
                <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                {t.clientCancelWarn}
              </li>
            </>
          ) : (
            <>
              {r.status === 'in_progress' && (
                <li className="flex gap-2">
                  <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                  {t.clientCancelInProgressWarn}
                </li>
              )}
              <li className="flex gap-2">
                <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                {t.clientCancelWarn}
              </li>
            </>
          )}
        </ul>

        {mode && (
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="cancel-reason">{t.cancelReason}</Label>
            <Textarea
              id="cancel-reason"
              rows={2}
              maxLength={500}
              value={reason}
              placeholder={t.cancelReasonPh}
              onChange={(e) => setReason(e.target.value)}
            />
          </div>
        )}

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
            disabled={!checked || !mode}
            onClick={() => {
              if (!checked || !mode) return
              if (mode === 'direct') {
                updateReservation(r.id, { status: 'cancelled', ...(reason.trim() ? { cancelReason: reason.trim() } : {}) })
                toast(t.cancelledToast, { description: `${r.id} · ${r.groupName}` })
              } else {
                updateReservation(r.id, {
                  cancelRequest: { status: 'open', requestedAt: new Date().toISOString(), reason: reason.trim() },
                })
                toast(t.cancelRequestSentToast, { description: `${r.id} · ${r.groupName}` })
              }
              onClose()
            }}
          >
            {mode === 'request' ? t.clientCancelRequestSend : t.clientCancelConfirm}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
