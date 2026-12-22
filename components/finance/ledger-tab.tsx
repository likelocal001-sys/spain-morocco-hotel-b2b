'use client'

import { useMemo, useState } from 'react'
import { Receipt } from 'lucide-react'
import {
  AdjustDialog,
  bookedStays,
  ChargeDialog,
  HotelLedgerCard,
  useHotelGroups,
  VoidDialog,
  type BookedStay,
} from '@/components/finance/ledger-views'
import { DepositList } from '@/components/finance/deposit-list'
import { Button } from '@/components/ui/button'
import type { LedgerEntry } from '@/lib/ledger'
import { useApp } from '@/lib/store'
import { useLedger } from '@/lib/use-ledger'

/**
 * "Liquidación y crédito" for operations: pass on each hotel's final amount and invoice (the agency's
 * finance member confirms it), follow the agencies' transfers and the credit each agency keeps with a hotel.
 */
export function LedgerTab() {
  const { t, reservations, agencies, agencyName, hotelById } = useApp()
  const ledger = useLedger()
  const [agency, setAgency] = useState('')
  const [charging, setCharging] = useState<{ initial?: BookedStay } | null>(null)
  const [voiding, setVoiding] = useState<LedgerEntry | null>(null)
  const [adjusting, setAdjusting] = useState<{ agencyId: string; hotelId: string; hotelName: string } | null>(null)

  const stays = useMemo(() => bookedStays(reservations, (id) => hotelById(id)?.nameEs), [reservations, hotelById])
  const groups = useHotelGroups(stays, ledger.balances)
  const shown = agency ? groups.filter((g) => g.agencyId === agency) : groups
  const agencyIds = useMemo(() => [...new Set(groups.map((g) => g.agencyId))], [groups])

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="font-serif text-xl font-bold">{t.fin.tab}</h2>
          <p className="text-sm text-muted-foreground">{t.fin.tabDesc}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label={t.fin.adjustAgency}
            value={agency}
            onChange={(e) => setAgency(e.target.value)}
            className="h-9 rounded-md border bg-background px-2 text-sm"
          >
            <option value="">{t.fin.allAgencies}</option>
            {agencyIds
              .filter((id) => agencies.some((a) => a.id === id))
              .map((id) => (
                <option key={id} value={id}>
                  {agencyName(id)}
                </option>
              ))}
          </select>
          <Button onClick={() => setCharging({})}>
            <Receipt aria-hidden="true" />
            {t.fin.sendCharge}
          </Button>
        </div>
      </div>
      <DepositList stays={agency ? stays.filter((b) => b.reservation.agencyId === agency) : stays} ledger={ledger} agencyLabel={agencyName} />
      {shown.length === 0 ? (
        <p className="py-10 text-center text-sm text-muted-foreground">{t.fin.noHotels}</p>
      ) : (
        <div className="grid gap-3 lg:grid-cols-2">
          {shown.map((g) => (
            <HotelLedgerCard
              key={`${g.agencyId}|${g.hotelId}`}
              hotelId={g.hotelId}
              hotelName={g.hotelName}
              agencyLabel={agencyName(g.agencyId)}
              balance={g.balance}
              stays={g.stays}
              ledger={ledger}
              mode="ops"
              onCharge={(b) => setCharging({ initial: b })}
              onAdjust={() => setAdjusting({ agencyId: g.agencyId, hotelId: g.hotelId, hotelName: g.hotelName })}
              onVoid={setVoiding}
            />
          ))}
        </div>
      )}
      {charging && <ChargeDialog targets={stays} initial={charging.initial} ledger={ledger} onClose={() => setCharging(null)} />}
      {voiding && <VoidDialog entry={voiding} ledger={ledger} onClose={() => setVoiding(null)} />}
      {adjusting && <AdjustDialog {...adjusting} ledger={ledger} onClose={() => setAdjusting(null)} />}
    </div>
  )
}
