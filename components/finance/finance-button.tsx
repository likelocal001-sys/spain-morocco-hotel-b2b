'use client'

import { useEffect, useMemo, useState } from 'react'
import { OPEN_FINANCE_EVENT } from '@/components/admin/agency-decision-popup'
import { Landmark } from 'lucide-react'
import {
  bookedStays,
  HotelLedgerCard,
  PaymentDialog,
  PendingCharges,
  useHotelGroups,
  type BookedStay,
} from '@/components/finance/ledger-views'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { useApp } from '@/lib/store'
import { useLedger } from '@/lib/use-ledger'

/**
 * "재경" in the header of an agency's finance members: the hotels' final amounts to confirm, the credit
 * left with each hotel and the transfers (bank receipts go to the hotel by email).
 */
export function FinanceButton() {
  const { t, profile } = useApp()
  const ledger = useLedger()
  const [open, setOpen] = useState(false)
  useEffect(() => {
    const show = () => setOpen(true)
    window.addEventListener(OPEN_FINANCE_EVENT, show)
    return () => window.removeEventListener(OPEN_FINANCE_EVENT, show)
  }, [])
  if (!profile.finance) return null
  const pending = ledger.entries.filter((e) => e.kind === 'charge' && e.status === 'pending').length
  return (
    <>
      <button
        type="button"
        title={t.fin.buttonHint}
        onClick={() => setOpen(true)}
        className="relative flex items-center gap-1.5 rounded-md bg-primary px-3 py-1.5 text-sm font-bold text-primary-foreground shadow-sm transition-colors hover:bg-primary/90"
      >
        <Landmark className="size-4" aria-hidden="true" />
        {t.fin.button}
        {pending > 0 && (
          <span className="ml-0.5 rounded-full bg-destructive px-1.5 text-[10px] leading-4 font-bold text-white" aria-label={t.fin.pendingTitle(pending)}>
            {pending}
          </span>
        )}
      </button>
      {open && <FinanceDialog ledger={ledger} onClose={() => setOpen(false)} />}
    </>
  )
}

function FinanceDialog({ ledger, onClose }: { ledger: ReturnType<typeof useLedger>; onClose: () => void }) {
  const { t, reservations, currentAgencyId, hotelById } = useApp()
  const [paying, setPaying] = useState<BookedStay | null>(null)
  const stays = useMemo(
    () => bookedStays(reservations.filter((r) => r.agencyId === currentAgencyId), (id) => hotelById(id)?.nameEs),
    [reservations, currentAgencyId, hotelById],
  )
  const groups = useHotelGroups(stays, ledger.balances)
  const payingBalance = paying && ledger.balances.find((b) => b.agencyId === paying.reservation.agencyId && b.hotelId === paying.hotelId)

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="flex max-h-[90dvh] flex-col gap-3 sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Landmark className="size-5" aria-hidden="true" />
            {t.fin.title}
          </DialogTitle>
          <DialogDescription>{t.fin.desc}</DialogDescription>
        </DialogHeader>
        <div className="-mx-1 flex flex-1 flex-col gap-3 overflow-y-auto px-1">
          <PendingCharges entries={ledger.entries} ledger={ledger} />
          <h3 className="text-sm font-bold">{t.fin.hotels}</h3>
          {groups.length === 0 ? (
            <p className="py-8 text-center text-sm text-muted-foreground">{t.fin.noHotels}</p>
          ) : (
            groups.map((g) => (
              <HotelLedgerCard
                key={`${g.agencyId}|${g.hotelId}`}
                hotelId={g.hotelId}
                hotelName={g.hotelName}
                balance={g.balance}
                stays={g.stays}
                ledger={ledger}
                mode="agency"
                onPay={setPaying}
                onVoid={() => {}}
              />
            ))
          )}
        </div>
        {paying && <PaymentDialog target={paying} balance={payingBalance ?? undefined} ledger={ledger} onClose={() => setPaying(null)} />}
      </DialogContent>
    </Dialog>
  )
}
