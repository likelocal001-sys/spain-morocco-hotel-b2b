'use client'

import { useMemo, useState } from 'react'
import { FileText, FolderOpen, Mail, Receipt, Ticket } from 'lucide-react'
import { EvidenceLinks } from '@/components/evidence-links'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { agencyDocuments, type AgencyDocKind } from '@/lib/agency-docs'
import { departureOf } from '@/lib/confirm-mail'
import { formatShortDate } from '@/lib/format'
import { cityLabel } from '@/lib/i18n'
import { useApp } from '@/lib/store'

const ICONS: Record<AgencyDocKind, typeof Mail> = { mail: Mail, invoice: Receipt, voucher: Ticket }

/**
 * "서류함" in the agency's header, on every screen: every file operations shared on the agency's bookings
 * (hotel emails, invoices, vouchers), by group, each opening in a new tab.
 */
export function AgencyDocumentsButton() {
  const { t } = useApp()
  const [open, setOpen] = useState(false)
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="flex items-center gap-1 rounded-sm border border-border px-2 py-1 text-xs font-semibold text-foreground transition-colors hover:border-foreground/40"
      >
        <FolderOpen className="size-4" aria-hidden="true" />
        {t.docsButton}
      </button>
      {open && <AgencyDocumentsDialog onClose={() => setOpen(false)} />}
    </>
  )
}

function AgencyDocumentsDialog({ onClose }: { onClose: () => void }) {
  const { t, lang, reservations, currentAgencyId, hotelById } = useApp()
  const [query, setQuery] = useState('')
  const groups = useMemo(
    () =>
      reservations
        .filter((r) => r.agencyId === currentAgencyId)
        .map((r) => ({ r, docs: agencyDocuments(r, hotelById) }))
        .filter((g) => g.docs.length > 0)
        .sort((a, b) => departureOf(a.r).localeCompare(departureOf(b.r))),
    [reservations, currentAgencyId, hotelById],
  )
  const q = query.trim().toLowerCase()
  const shown = q ? groups.filter((g) => g.r.groupName.toLowerCase().includes(q) || g.r.id.toLowerCase().includes(q)) : groups
  const label = (kind: AgencyDocKind) => (kind === 'mail' ? t.sq.viewMail : kind === 'invoice' ? t.invoiceOpen : t.docsVoucher)

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="flex max-h-[90dvh] flex-col gap-3 sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <FolderOpen className="size-5" aria-hidden="true" />
            {t.docsTitle}
          </DialogTitle>
          <DialogDescription>{t.docsDesc}</DialogDescription>
        </DialogHeader>
        <Input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t.searchPlaceholder} aria-label={t.searchPlaceholder} />
        <div className="-mx-1 flex-1 overflow-y-auto px-1">
          {shown.length === 0 ? (
            <p className="py-10 text-center text-sm text-muted-foreground">{t.docsEmpty}</p>
          ) : (
            <ul className="flex flex-col gap-3">
              {shown.map(({ r, docs }) => (
                <li key={r.id} className="rounded-md border p-3">
                  <p className="flex flex-wrap items-baseline gap-x-2 text-sm font-semibold">
                    {r.groupName}
                    <span className="font-mono text-[11px] font-normal text-muted-foreground">
                      {r.id} · {formatShortDate(departureOf(r), lang)}
                    </span>
                  </p>
                  <ul className="mt-2 flex flex-col gap-1.5">
                    {docs.map((d, i) => {
                      const Icon = ICONS[d.kind]
                      return (
                        <li key={`${d.kind}-${d.stay?.id ?? i}`} className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
                          <span className="min-w-0 text-muted-foreground">
                            {d.stay
                              ? `${cityLabel(d.stay.city, lang)} · ${formatShortDate(d.stay.checkIn, lang)}${d.hotel ? ` · ${d.hotel.nameEs}` : ''}`
                              : t.docsWholeBooking}
                          </span>
                          <EvidenceLinks files={d.files} label={label(d.kind)} icon={Icon ?? FileText} />
                        </li>
                      )
                    })}
                  </ul>
                </li>
              ))}
            </ul>
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}
