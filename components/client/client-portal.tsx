'use client'

import { useEffect, useMemo, useState } from 'react'
import { AlertTriangle, FileSpreadsheet, FileText, Plus, Receipt, Users } from 'lucide-react'
import { PaymentStatusDialog } from '@/components/admin/payment-status-dialog'
import { DocumentDialog, type DocumentKind } from '@/components/document-dialog'
import { StatCard } from '@/components/stat-card'
import { StatusFilter } from '@/components/status-filter'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { getDeadline } from '@/lib/format'
import { useApp } from '@/lib/store'
import type { Reservation, ReservationStatus } from '@/lib/types'
import { ClientReservationsTable } from './client-reservations-table'
import { InvoiceDialog } from './invoice-dialog'
import { AgencyBillingButton, AgencyBillingNotice } from '@/components/agency-billing'
import { NewBookingDialog } from './new-booking-dialog'
import { ExcelImportDialog } from './excel-import-dialog'
import { ClientCancelDialog } from './client-cancel-dialog'
import { PaxUpdateDialog } from '@/components/pax-update-dialog'
import { MonthFilter, departureMonth } from '@/components/month-filter'
import { AgencyDepartureCheckBanner } from '@/components/departure-check'
import { ApprovalPopup } from './approval-popup'
import { FinancePanel } from '@/components/finance/finance-button'
import { AgencyContactFilterButtons, type AgencyContactFilter } from '@/components/agency-contact'

const CONTACT_FILTER_KEY = 'agency-contact-filter'

export function ClientPortal() {
  const { t, reservations, currentAgencyId, agencyName, updateReservation, profile } = useApp()
  const [bookingOpen, setBookingOpen] = useState(false)
  const [importOpen, setImportOpen] = useState(false)
  const [cancelling, setCancelling] = useState<Reservation | null>(null)
  const [paxOpen, setPaxOpen] = useState(false)
  const [roomingFor, setRoomingFor] = useState<Reservation | null>(null)
  const [editing, setEditing] = useState<Reservation | null>(null)
  const [invoiceOpen, setInvoiceOpen] = useState(false)
  const [payingId, setPayingId] = useState<string | null>(null)
  const [doc, setDoc] = useState<{ reservation: Reservation; kind: DocumentKind } | null>(null)
  const [query, setQuery] = useState('')
  const [status, setStatus] = useState<ReservationStatus | 'all'>('all')
  const [month, setMonth] = useState('all')
  const [contactFilter, setContactFilterState] = useState<AgencyContactFilter>('all')
  useEffect(() => {
    try {
      const saved = localStorage.getItem(CONTACT_FILTER_KEY)
      if (saved === 'mine' || saved === 'none') setContactFilterState(saved)
    } catch {}
  }, [])
  const setContactFilter = (v: AgencyContactFilter) => {
    setContactFilterState(v)
    try {
      localStorage.setItem(CONTACT_FILTER_KEY, v)
    } catch {}
  }

  const mine = useMemo(() => reservations.filter((r) => r.agencyId === currentAgencyId), [reservations, currentAgencyId])
  const urgent = mine.filter((r) => ['warn', 'critical', 'expired'].includes(getDeadline(r).level))

  const contactCounts = {
    all: mine.length,
    mine: mine.filter((r) => r.agencyContact?.id === profile.id).length,
    none: mine.filter((r) => !r.agencyContact && r.status !== 'cancelled').length,
  }
  const filtered = mine
    .filter((r) =>
      contactFilter === 'mine' ? r.agencyContact?.id === profile.id : contactFilter === 'none' ? !r.agencyContact && r.status !== 'cancelled' : true,
    )
    .filter((r) => month === 'all' || departureMonth(r) === month)
    .filter((r) => status === 'all' || r.status === status)
    .filter((r) => {
      const q = query.trim().toLowerCase()
      return !q || r.groupName.toLowerCase().includes(q) || r.id.toLowerCase().includes(q)
    })
    .sort((a, b) => a.checkIn.localeCompare(b.checkIn))

  return (
    <div className="flex flex-col gap-7">
      <div className="flex flex-col justify-between gap-3 md:flex-row md:items-end">
        <div>
          <p className="text-xs tracking-wide text-muted-foreground uppercase">{agencyName(currentAgencyId)}</p>
          <h1 className="mt-1 font-serif text-3xl font-bold text-balance">{t.clientTitle}</h1>
          <p className="mt-1 text-sm text-muted-foreground text-pretty">{t.clientSubtitle}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <AgencyBillingButton />
          <Button variant="outline" onClick={() => setInvoiceOpen(true)}>
            <Receipt aria-hidden="true" />
            {t.monthlyInvoice}
          </Button>
        </div>
      </div>

      <FinancePanel />

      <AgencyBillingNotice />

      <ApprovalPopup
        onFind={(groupName) => {
          // The group from the popup: shown alone in the list below, whatever filters were on.
          setQuery(groupName)
          setStatus('all')
          setMonth('all')
          setContactFilterState('all')
          requestAnimationFrame(() => document.getElementById('client-search')?.scrollIntoView({ behavior: 'smooth', block: 'start' }))
        }}
      />

      <AgencyDepartureCheckBanner reservations={mine} onCancel={setCancelling} />

      <div className="grid gap-3 md:grid-cols-[2fr_1fr_1fr]">
      <button
        type="button"
        onClick={() => setImportOpen(true)}
        className="group flex w-full items-center gap-4 rounded-lg border-2 border-primary bg-primary px-5 py-4 text-left text-primary-foreground shadow-sm transition-colors hover:bg-primary/90 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:outline-none"
      >
        <span className="flex size-11 shrink-0 items-center justify-center rounded-md bg-primary-foreground/15">
          <FileSpreadsheet className="size-6" aria-hidden="true" />
        </span>
        <span className="flex min-w-0 flex-col">
          <span className="text-base font-bold">{t.excelOrder}</span>
          <span className="text-sm text-primary-foreground/80">{t.excelOrderHint}</span>
        </span>
        <span className="ml-auto hidden rounded-md bg-primary-foreground px-3 py-1.5 text-sm font-semibold text-primary sm:block">
          {t.importChoose}
        </span>
      </button>
      <button
        type="button"
        onClick={() => setBookingOpen(true)}
        className="flex w-full items-center gap-4 rounded-lg border-2 border-primary/40 bg-card px-5 py-4 text-left transition-colors hover:border-primary hover:bg-secondary/50 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:outline-none"
      >
        <span className="flex size-11 shrink-0 items-center justify-center rounded-md bg-secondary text-primary">
          <Plus className="size-6" aria-hidden="true" />
        </span>
        <span className="flex min-w-0 flex-col">
          <span className="text-base font-bold">{t.manualOrder}</span>
          <span className="text-sm text-muted-foreground">{t.manualOrderHint}</span>
        </span>
      </button>
      <button
        type="button"
        onClick={() => setPaxOpen(true)}
        className="flex w-full items-center gap-4 rounded-lg border-2 border-primary/40 bg-card px-5 py-4 text-left transition-colors hover:border-primary hover:bg-secondary/50 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:outline-none"
      >
        <span className="flex size-11 shrink-0 items-center justify-center rounded-md bg-secondary text-primary">
          <Users className="size-6" aria-hidden="true" />
        </span>
        <span className="flex min-w-0 flex-col">
          <span className="text-base font-bold">{t.paxTileTitle}</span>
          <span className="text-sm text-muted-foreground">{t.paxTileHint}</span>
        </span>
      </button>
      </div>

      <div className="grid grid-cols-2 gap-x-6 gap-y-5 lg:grid-cols-4">
        <StatCard label={t.statTotal} value={mine.length} icon={FileText} />
        <StatCard
          label={t.statActive}
          value={mine.filter((r) => r.status === 'pending' || r.status === 'in_progress').length}
        />
        <StatCard label={t.statConfirmed} value={mine.filter((r) => r.status === 'confirmed').length} tone="success" />
        <StatCard label={t.statUrgent} value={urgent.length} tone={urgent.length ? 'danger' : 'default'} icon={AlertTriangle} />
      </div>

      {urgent.length > 0 && (
        <div
          role="alert"
          className="flex items-start gap-3 border-l-2 border-destructive bg-destructive/5 px-4 py-3 text-sm"
        >
          <AlertTriangle className="mt-0.5 size-4 shrink-0 text-destructive" aria-hidden="true" />
          <div className="flex flex-col gap-1">
            <p className="font-medium text-destructive">
              {urgent.length}
              {t.urgentCount} · {urgent.map((r) => r.id).join(', ')}
            </p>
            <p className="text-muted-foreground">{t.urgentBanner}</p>
          </div>
        </div>
      )}

      <section className="rounded-md border bg-card">
        <div className="flex flex-col gap-2 border-b p-3 sm:flex-row sm:items-center">
          <label htmlFor="client-search" className="sr-only">
            {t.searchPlaceholder}
          </label>
          <Input
            id="client-search"
            type="search"
            placeholder={t.searchPlaceholder}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            className="sm:max-w-xs"
          />
          <AgencyContactFilterButtons value={contactFilter} onChange={setContactFilter} counts={contactCounts} />
          <MonthFilter reservations={mine} value={month} onChange={setMonth} />
          <StatusFilter value={status} onChange={setStatus} />
        </div>
        <ClientReservationsTable
          reservations={filtered}
          onOpenDocument={(reservation, kind) => setDoc({ reservation, kind })}
          onEdit={setEditing}
          onRooming={setRoomingFor}
          onCancel={setCancelling}
          onWithdrawCancel={(r) => {
            updateReservation(r.id, { cancelRequest: undefined })
            toast(t.clientCancelWithdrawnToast, { description: r.id })
          }}
          onOpenPayments={(reservation) => setPayingId(reservation.id)}
        />
      </section>

      <NewBookingDialog open={bookingOpen} onOpenChange={setBookingOpen} />
      <ExcelImportDialog open={importOpen} onOpenChange={setImportOpen} />
      <PaxUpdateDialog open={paxOpen} onOpenChange={setPaxOpen} />
      {roomingFor && (
        <PaxUpdateDialog open reservation={roomingFor} onOpenChange={(o) => !o && setRoomingFor(null)} />
      )}
      {cancelling && <ClientCancelDialog reservation={cancelling} onClose={() => setCancelling(null)} />}
      {editing && (
        <NewBookingDialog
          key={editing.id}
          open
          reservation={editing}
          onOpenChange={(o) => !o && setEditing(null)}
        />
      )}
      <InvoiceDialog open={invoiceOpen} onOpenChange={setInvoiceOpen} />
      {payingId && <PaymentStatusDialog reservationId={payingId} mode="client" onClose={() => setPayingId(null)} />}
      {doc && <DocumentDialog reservation={doc.reservation} kind={doc.kind} onOpenChange={(o) => !o && setDoc(null)} />}
    </div>
  )
}
