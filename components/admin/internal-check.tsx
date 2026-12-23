'use client'

// The manager's check of a Moroccan hotel (see internalCheck in lib/hotel-approval.ts): the agency does not
// confirm Moroccan hotels, the manager does, from the stay's negotiation panel.
import { useState } from 'react'
import { CheckCheck, XCircle } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import type { ApprovalState } from '@/lib/hotel-approval'
import { useApp } from '@/lib/store'
import type { Reservation, Stay } from '@/lib/types'

export function InternalCheck({ reservation, stay, approval }: { reservation: Reservation; stay: Stay; approval: ApprovalState }) {
  const { t, role, checkInternalHotel, notifications, markNotificationsRead } = useApp()
  const [rejecting, setRejecting] = useState(false)
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const manager = role === 'admin'
  const open = reservation.status !== 'cancelled' && (approval === 'internal' || approval === 'rejected')

  const send = async (ok: boolean) => {
    setBusy(true)
    const done = await checkInternalHotel(reservation.id, stay.id, ok, ok ? undefined : note.trim())
    setBusy(false)
    if (!done) return
    // The request in the manager's popup is answered.
    const asked = notifications.filter((n) => n.kind === 'hotel_check_requested' && !n.readAt && n.detail.stay === stay.id)
    if (asked.length) markNotificationsRead(asked.map((n) => n.id))
    toast.success(ok ? t.internalDone : t.internalRejected)
    setRejecting(false)
    setNote('')
  }

  return (
    <div className="flex flex-col gap-1.5 rounded-md border border-dashed border-primary/40 bg-primary/5 px-2.5 py-2 text-[11px]">
      <p className="text-muted-foreground text-pretty">{t.internalNotice}</p>
      {approval === 'internal' && <p className="font-semibold text-warning-foreground">{t.internalPending}</p>}
      {manager && open && !rejecting && (
        <div className="flex flex-wrap gap-1.5">
          <Button type="button" size="sm" className="h-7 px-2 text-xs" disabled={busy} onClick={() => send(true)}>
            <CheckCheck aria-hidden="true" />
            {t.internalOk}
          </Button>
          {approval === 'internal' && (
            <Button type="button" size="sm" variant="outline" className="h-7 px-2 text-xs text-destructive" disabled={busy} onClick={() => setRejecting(true)}>
              <XCircle aria-hidden="true" />
              {t.internalReject}
            </Button>
          )}
        </div>
      )}
      {manager && open && rejecting && (
        <div className="flex flex-col gap-1.5">
          <Textarea
            aria-label={t.internalRejectReason}
            placeholder={t.internalRejectReason}
            value={note}
            maxLength={1000}
            onChange={(e) => setNote(e.target.value)}
            className="min-h-14 text-xs"
          />
          <div className="flex gap-1.5">
            <Button type="button" size="sm" variant="destructive" className="h-7 px-2 text-xs" disabled={busy || !note.trim()} onClick={() => send(false)}>
              {t.internalRejectSend}
            </Button>
            <Button type="button" size="sm" variant="ghost" className="h-7 px-2 text-xs" disabled={busy} onClick={() => setRejecting(false)}>
              {t.cancel}
            </Button>
          </div>
        </div>
      )}
    </div>
  )
}
