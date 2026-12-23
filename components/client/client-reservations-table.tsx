'use client'

import { BellRing, CircleCheck, FileCheck2, FileSpreadsheet, Pencil, PencilLine, Undo2, Upload, Wallet, XCircle } from 'lucide-react'
import { agencyCancelMode } from './client-cancel-dialog'
import { RoomStatusChips } from '@/components/room-status-chips'
import { formatRooms, hasOpenRoomChange } from '@/lib/room-change'
import { hasPendingProposal, lastRejectedProposal } from '@/lib/proposal'
import { RequestOutcomeList } from '@/components/request-outcomes'
import { SpecialRequestsSummary } from '@/components/special-requests-summary'
import { DepartureBadge, PaxBadge } from '@/components/departure-badge'
import { ConfirmDepartureButton, DepartureCheckChip } from '@/components/departure-check'
import { ProofChip, ProofReviewDialog } from '@/components/client-proof'
import { HotelInvoicesButton } from '@/components/hotel-invoices'
import { useState } from 'react'
import type { DocumentKind } from '@/components/document-dialog'
import { DeadlineCell, HotelCell, RoomsCell, StatusBadge, StayCell } from '@/components/reservation-cells'
import { Button } from '@/components/ui/button'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { getDeadline, stayPayments, unseenRevisions } from '@/lib/format'
import { useAttachmentDownload } from '@/hooks/use-attachment-download'
import { useOrderSheetViewer } from '@/components/order-sheet-viewer'
import { useApp } from '@/lib/store'
import { AgencyContactControl, useAgencyPeople } from '@/components/agency-contact'
import { cn } from '@/lib/utils'
import type { Reservation } from '@/lib/types'

export function ClientReservationsTable({
  reservations,
  onOpenDocument,
  onEdit,
  onCancel,
  onWithdrawCancel,
  onRooming,
  onOpenPayments,
}: {
  reservations: Reservation[]
  onOpenDocument: (reservation: Reservation, kind: DocumentKind) => void
  onEdit: (reservation: Reservation) => void
  onCancel: (reservation: Reservation) => void
  onWithdrawCancel: (reservation: Reservation) => void
  onRooming: (reservation: Reservation) => void
  onOpenPayments: (reservation: Reservation) => void
}) {
  const { t, currentAgencyId } = useApp()
  const people = useAgencyPeople(currentAgencyId || undefined)
  const download = useAttachmentDownload()
  const orderSheet = useOrderSheetViewer()
  const [proofId, setProofId] = useState<string | null>(null)

  if (reservations.length === 0) {
    return <p className="px-4 py-12 text-center text-sm text-muted-foreground">{t.noResults}</p>
  }

  return (
    <>
    {orderSheet.dialog}
    {proofId && <ProofReviewDialog reservationId={proofId} onClose={() => setProofId(null)} />}
    <Table className="min-w-[900px]">
      <TableHeader>
        <TableRow className="bg-muted/50 hover:bg-muted/50">
          <TableHead className="pl-4">{t.colId}</TableHead>
          <TableHead>{t.colGroup}</TableHead>
          <TableHead>{t.colStay}</TableHead>
          <TableHead>{t.colHotel}</TableHead>
          <TableHead>{t.colRooms}</TableHead>
          <TableHead>{t.colStatus}</TableHead>
          <TableHead>{t.colLimit}</TableHead>
          <TableHead className="pr-4">{t.colDocs}</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {reservations.map((r) => {
          const level = getDeadline(r).level
          const confirmed = r.status === 'confirmed'
          return (
            <TableRow
              key={r.id}
              className={cn(
                (level === 'critical' || level === 'expired') && 'bg-destructive/[0.04]',
                level === 'warn' && 'bg-warning/[0.07]',
              )}
            >
              <TableCell className="pl-4 font-mono text-xs font-medium">{r.id}</TableCell>
              <TableCell className="min-w-[236px] max-w-[280px] text-sm font-medium whitespace-normal">
                {r.groupName}
                <AgencyContactControl reservation={r} people={people} />
                <PaxBadge reservation={r} />
                <DepartureBadge reservation={r} />
                <DepartureCheckChip reservation={r} />
                <RoomStatusChips reservation={r} />
                <SpecialRequestsSummary reservation={r} />
                {hasOpenRoomChange(r) && (
                  <span className="mt-1 flex w-fit items-center gap-1 rounded-sm bg-warning/25 px-2 py-0.5 text-[11px] font-semibold text-warning-foreground">
                    {t.roomChangePendingAgency} {formatRooms(r.roomChange!.from)} → {formatRooms(r.roomChange!.to)}
                  </span>
                )}
                {r.status !== 'cancelled' && r.cancelRequest?.status === 'open' && (
                  <span className="mt-1 flex w-fit items-center gap-1 rounded-sm bg-destructive/10 px-2 py-0.5 text-[11px] font-semibold text-destructive">
                    <BellRing className="size-3" aria-hidden="true" />
                    {t.clientCancelPending}
                  </span>
                )}
                {r.status !== 'cancelled' && r.cancelRequest?.status === 'rejected' && (
                  <span className="mt-1 flex w-fit flex-col rounded-sm bg-muted px-2 py-0.5 text-[11px] text-muted-foreground">
                    <span className="font-semibold">{t.clientCancelRejected}</span>
                    {r.cancelRequest.rejectReason && <span>{r.cancelRequest.rejectReason}</span>}
                  </span>
                )}
                {hasPendingProposal(r) ? (
                  <span className="mt-1 flex w-fit items-center gap-1 rounded-sm bg-warning/15 px-2 py-0.5 text-[11px] font-medium text-warning-foreground">
                    <PencilLine className="size-3" aria-hidden="true" />
                    {t.proposalPendingAgency}
                  </span>
                ) : (
                  unseenRevisions(r).length > 0 && (
                    <span className="mt-1 flex w-fit items-center gap-1 rounded-sm bg-warning/15 px-2 py-0.5 text-[11px] font-medium text-warning-foreground">
                      <PencilLine className="size-3" aria-hidden="true" />
                      {t.revisionPending}
                    </span>
                  )
                )}
                <ProofChip reservation={r} onClick={() => setProofId(r.id)} />
                <RequestOutcomeList reservation={r} />
                {r.status !== 'cancelled' && lastRejectedProposal(r) && (
                  <span className="mt-1 flex w-fit flex-col rounded-sm bg-muted px-2 py-0.5 text-[11px] text-muted-foreground">
                    <span className="font-semibold">{t.proposalRejectedAgency}</span>
                    {lastRejectedProposal(r)!.rejectReason && <span>{lastRejectedProposal(r)!.rejectReason}</span>}
                  </span>
                )}
              </TableCell>
              <TableCell>
                <StayCell reservation={r} />
              </TableCell>
              <TableCell>
                <HotelCell reservation={r} showBooked />
              </TableCell>
              <TableCell>
                <RoomsCell reservation={r} />
              </TableCell>
              <TableCell>
                <StatusBadge status={r.status} />
              </TableCell>
              <TableCell>
                <DeadlineCell reservation={r} />
              </TableCell>
              <TableCell className="pr-4">
                {/* Wraps onto a second line instead of running off the right edge. */}
                <div className="flex w-[236px] flex-wrap gap-1">
                  <Button variant="outline" size="xs" disabled={r.status === 'cancelled'} onClick={() => onEdit(r)}>
                    <Pencil aria-hidden="true" />
                    {t.edit}
                  </Button>
                  <Button
                    variant="outline"
                    size="xs"
                    disabled={!confirmed}
                    onClick={() => onOpenDocument(r, 'voucher')}
                  >
                    <FileCheck2 aria-hidden="true" />
                    {t.voucher}
                  </Button>
                  <Button
                    variant="outline"
                    size="xs"
                    disabled={!confirmed || !r.paymentLimit}
                    onClick={() => onOpenDocument(r, 'payment')}
                  >
                    <Wallet aria-hidden="true" />
                    {t.paymentNotice}
                  </Button>
                  <HotelInvoicesButton reservation={r} />
                  {confirmed && (
                    <Button
                      size="xs"
                      variant={r.paid ? 'outline' : 'default'}
                      className={cn(r.paid && 'border-success/40 text-success hover:bg-success/10 hover:text-success')}
                      onClick={() => onOpenPayments(r)}
                    >
                      <CircleCheck aria-hidden="true" />
                      {r.paid ? t.deposited : t.markDeposited}{' '}
                      <span className="font-mono tabular-nums">
                        {stayPayments(r).filter((p) => p.paid).length}/{stayPayments(r).length}
                      </span>
                    </Button>
                  )}
                  {agencyCancelMode(r) && (
                    <Button
                      variant="outline"
                      size="xs"
                      className="border-destructive/40 text-destructive hover:bg-destructive/10 hover:text-destructive"
                      onClick={() => onCancel(r)}
                    >
                      <XCircle aria-hidden="true" />
                      {agencyCancelMode(r) === 'request' ? t.clientCancelRequest : t.clientCancel}
                    </Button>
                  )}
                  {r.status !== 'cancelled' && r.cancelRequest?.status === 'open' && (
                    <Button variant="ghost" size="xs" onClick={() => onWithdrawCancel(r)}>
                      <Undo2 aria-hidden="true" />
                      {t.clientCancelWithdraw}
                    </Button>
                  )}
                  <ConfirmDepartureButton reservation={r} />
                  {r.status !== 'cancelled' && (
                    <Button variant="outline" size="xs" onClick={() => onRooming(r)}>
                      <Upload aria-hidden="true" />
                      {t.roomingUploadBtn}
                    </Button>
                  )}
                  {r.orderFile && (
                    <Button
                      variant="ghost"
                      size="xs"
                      title={r.orderFile.name}
                      onClick={() => orderSheet.show(r)}
                    >
                      <FileSpreadsheet aria-hidden="true" />
                      {t.orderFileBtn}
                    </Button>
                  )}
                  {r.roomingList && (
                    <Button
                      variant="ghost"
                      size="icon-xs"
                      aria-label={`${t.roomingList}: ${r.roomingList.name}`}
                      title={r.roomingList.name}
                      onClick={() => r.roomingList && download(r.roomingList)}
                    >
                      <FileSpreadsheet />
                    </Button>
                  )}
                </div>
              </TableCell>
            </TableRow>
          )
        })}
      </TableBody>
    </Table>
    </>
  )
}
