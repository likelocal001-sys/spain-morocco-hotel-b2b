'use client'

import { RoomStatusChips } from '@/components/room-status-chips'
import { Fragment, useEffect, useMemo, useRef, useState } from 'react'
import {
  BadgeCheck,
  UserRound,
  BedDouble,
  BellRing,
  CircleDollarSign,
  FileSpreadsheet,
  Handshake,
  Mail,
  Pencil,
  Trash2,
  PencilLine,
  Users,
  XCircle,
} from 'lucide-react'
import { toast } from 'sonner'
import { DeadlineCell, HotelCell, RoomsCell, StatusBadge, StayCell } from '@/components/reservation-cells'
import { StatusFilter } from '@/components/status-filter'
import { ScheduleButton, SchedulePanel } from '@/components/transport'
import { ProductLinkChip } from '@/components/product-url'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { blockProgress, formatEUR, formatShortDate, getDeadline, negotiationProgress, stayPayments, unseenRevisions } from '@/lib/format'
import { useAttachmentDownload } from '@/hooks/use-attachment-download'
import { useOrderSheetViewer } from '@/components/order-sheet-viewer'
import { useApp } from '@/lib/store'
import { cn } from '@/lib/utils'
import type { Reservation, ReservationStatus } from '@/lib/types'
import { ConfirmAction } from './confirm-action'
import { TrashButton, TrashDialog, TypedDeleteDialog } from './delete-dialogs'
import { ConfirmDialog } from './confirm-dialog'
import { ConditionsBadge } from './special-conditions-panel'
import { CancelRequestBadge, CancelRequestDialog, hasOpenCancelRequest } from './cancel-request-dialog'
import { UrgentChangeChip, hasUnseenRevision, type UrgentFocus } from './urgent-alerts'
import { hasPendingProposal, urgentChangeDays } from '@/lib/proposal'
import { canHandle, canWork, needsAssignee } from '@/lib/assignee'
import { openRequestCount } from '@/lib/request-replies'
import { AssigneeControl, StayOwnersLine } from './assignee'
import { SpecialDateChip } from './special-dates'
import { RoomChangeBadge, RoomChangeDialog } from './room-change-dialog'
import { ProofStatusChip } from '@/components/client-proof'
import { PaxUpdateDialog } from '@/components/pax-update-dialog'
import { MonthFilter, departureMonth } from '@/components/month-filter'
import { hasOpenRoomChange } from '@/lib/room-change'
import { openConditions } from '@/lib/conditions'
import { emailNeedsAttention } from './spanish-email-dialog'
import { NegotiationWorkspace } from './negotiation-workspace'
import { TodoChip } from './todo-chip'
import { SpecialRequestsSummary } from '@/components/special-requests-summary'
import { DepartureBadge, PaxBadge } from '@/components/departure-badge'
import { DepartureCheckChip, DepartureCheckPanel } from '@/components/departure-check'
import { PaymentStatusDialog } from './payment-status-dialog'
import { SpanishEmailDialog } from './spanish-email-dialog'
import { AgencyContactControl } from '@/components/agency-contact'

const NO_PEOPLE: never[] = []

export function PipelineTab({ focus }: { focus?: { kind: UrgentFocus; nonce: number } | null }) {
  const { t, lang, role, profile, reservations, agencies, agencyName, updateReservation, hotelById, deleteReservation } = useApp()
  const isManager = role === 'admin'
  const [deletingRes, setDeletingRes] = useState<Reservation | null>(null)
  const [trashOpen, setTrashOpen] = useState(false)
  const download = useAttachmentDownload()
  const orderSheet = useOrderSheetViewer()
  const [status, setStatus] = useState<ReservationStatus | 'all'>('all')
  const [agency, setAgency] = useState('all')
  const [query, setQuery] = useState('')
  const [confirming, setConfirming] = useState<Reservation | null>(null)
  const [emailing, setEmailing] = useState<Reservation | null>(null)
  const [workspaceId, setWorkspaceId] = useState<string | null>(null)
  const [payingId, setPayingId] = useState<string | null>(null)
  const [cancelling, setCancelling] = useState<Reservation | null>(null)
  const [onlyOpenConds, setOnlyOpenConds] = useState(false)
  const [onlyCancelReq, setOnlyCancelReq] = useState(false)
  const [onlyRevision, setOnlyRevision] = useState(false)
  const [onlyRoom, setOnlyRoom] = useState(false)
  const [onlyMine, setOnlyMine] = useState(false)
  const [month, setMonth] = useState('all')
  const [onlyUnassigned, setOnlyUnassigned] = useState(false)
  const [roomChangeId, setRoomChangeId] = useState<string | null>(null)
  const [paxOpen, setPaxOpen] = useState(false)
  const sectionRef = useRef<HTMLElement>(null)

  // Banner / notification click: show exactly the urgent items.
  useEffect(() => {
    if (!focus) return
    setStatus('all')
    setMonth('all')
    setQuery('')
    setOnlyOpenConds(false)
    setOnlyCancelReq(focus.kind === 'cancel')
    setOnlyRevision(focus.kind === 'revision')
    setOnlyRoom(focus.kind === 'room')
    setOnlyUnassigned(focus.kind === 'unassigned')
    setOnlyMine(false)
    sectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }, [focus])
  const [cancelReqId, setCancelReqId] = useState<string | null>(null)
  const [scheduleId, setScheduleId] = useState<string | null>(null)

  const byAgency = useMemo(
    () => reservations.filter((r) => agency === 'all' || r.agencyId === agency),
    [reservations, agency],
  )
  const counts = useMemo(() => {
    const c: Partial<Record<ReservationStatus | 'all', number>> = { all: byAgency.length }
    for (const r of byAgency) c[r.status] = (c[r.status] ?? 0) + 1
    return c
  }, [byAgency])

  const hasOpenConds = (r: Reservation) => r.status !== 'cancelled' && openConditions(r, hotelById).length > 0
  const openCondCount = byAgency.filter(hasOpenConds).length
  const cancelReqCount = byAgency.filter(hasOpenCancelRequest).length
  const revisionCount = byAgency.filter(hasUnseenRevision).length
  const roomCount = byAgency.filter(hasOpenRoomChange).length
  const mineCount = byAgency.filter((r) => r.status !== 'cancelled' && canWork(r, profile)).length
  const unassignedCount = byAgency.filter(needsAssignee).length

  const rows = byAgency
    .filter((r) => month === 'all' || departureMonth(r) === month)
    .filter((r) => status === 'all' || r.status === status)
    .filter((r) => !onlyOpenConds || hasOpenConds(r))
    .filter((r) => !onlyCancelReq || hasOpenCancelRequest(r))
    .filter((r) => !onlyRevision || hasUnseenRevision(r))
    .filter((r) => !onlyRoom || hasOpenRoomChange(r))
    .filter((r) => !onlyMine || canWork(r, profile))
    .filter((r) => !onlyUnassigned || needsAssignee(r))
    .filter((r) => {
      const q = query.trim().toLowerCase()
      return !q || r.groupName.toLowerCase().includes(q) || r.id.toLowerCase().includes(q)
    })
    .sort((a, b) => {
      // Changes within 7 days of check-in come first, soonest first.
      const soonA = urgentChangeDays(a)
      const soonB = urgentChangeDays(b)
      if (soonA != null || soonB != null) {
        if (soonA == null) return 1
        if (soonB == null) return -1
        if (soonA !== soonB) return soonA - soonB
      }
      const urgency = (r: Reservation) => {
        const { level, days } = getDeadline(r)
        if (level === 'expired' || level === 'critical' || level === 'warn') return days ?? -1
        if (r.status === 'pending') return 10
        if (r.status === 'in_progress') return 20
        if (r.status === 'confirmed') return 30
        return 40
      }
      return urgency(a) - urgency(b) || a.checkIn.localeCompare(b.checkIn)
    })

  const agencyItems = [
    { value: 'all', label: t.allAgencies },
    ...agencies.map((a) => ({ value: a.id, label: lang === 'ko' ? a.nameKo : a.nameEs })),
  ]

  return (
    <section ref={sectionRef} className="scroll-mt-28 rounded-md border bg-card">
      {orderSheet.dialog}
      <DepartureCheckPanel reservations={byAgency} onOpen={setWorkspaceId} />
      <div className="flex flex-col gap-2 border-b p-3 lg:flex-row lg:flex-wrap lg:items-center">
        <label htmlFor="admin-search" className="sr-only">
          {t.searchPlaceholder}
        </label>
        <Input
          id="admin-search"
          type="search"
          placeholder={t.searchPlaceholder}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          className="lg:max-w-xs"
        />
        <Select items={agencyItems} value={agency} onValueChange={(v) => v && setAgency(v as string)}>
          <SelectTrigger className="w-full lg:w-44" aria-label={t.colAgency}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {agencyItems.map((item) => (
              <SelectItem key={item.value} value={item.value}>
                {item.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <MonthFilter reservations={byAgency} value={month} onChange={setMonth} />
        <StatusFilter value={status} onChange={setStatus} counts={counts} />
        <button
          type="button"
          aria-pressed={onlyMine}
          onClick={() => setOnlyMine((v) => !v)}
          className={cn(
            'flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-sm border px-3 text-xs font-semibold transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
            onlyMine ? 'border-primary bg-primary text-primary-foreground' : 'hover:bg-muted',
          )}
        >
          <UserRound className="size-3.5" aria-hidden="true" />
          {t.assigneeMine}
          <span className="font-mono text-[10px] tabular-nums">{mineCount}</span>
        </button>
        {(unassignedCount > 0 || onlyUnassigned) && (
          <button
            type="button"
            aria-pressed={onlyUnassigned}
            onClick={() => setOnlyUnassigned((v) => !v)}
            className={cn(
              'flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-sm border-2 border-warning px-3 text-xs font-bold transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
              onlyUnassigned ? 'bg-warning text-warning-foreground' : 'bg-warning/15 text-warning-foreground hover:bg-warning/25',
            )}
          >
            <UserRound className="size-3.5" aria-hidden="true" />
            {t.assigneeUnassigned}
            <span className="font-mono text-[10px] tabular-nums">{unassignedCount}</span>
          </button>
        )}
        {(cancelReqCount > 0 || onlyCancelReq) && (
          <button
            type="button"
            aria-pressed={onlyCancelReq}
            onClick={() => setOnlyCancelReq((v) => !v)}
            className={cn(
              'flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-sm border-2 px-3 text-xs font-bold transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
              onlyCancelReq
                ? 'border-destructive bg-destructive text-white'
                : 'animate-pulse border-destructive bg-destructive text-white motion-reduce:animate-none',
            )}
          >
            <BellRing className="size-3.5" aria-hidden="true" />
            {t.cancelRequested}
            <span className="rounded bg-white/20 px-1 font-mono text-[10px] tabular-nums">{cancelReqCount}</span>
          </button>
        )}
        {(roomCount > 0 || onlyRoom) && (
          <button
            type="button"
            aria-pressed={onlyRoom}
            onClick={() => setOnlyRoom((v) => !v)}
            className={cn(
              'flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-sm border-2 px-3 text-xs font-bold transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
              onlyRoom
                ? 'border-destructive bg-destructive text-white'
                : 'animate-pulse border-destructive bg-destructive text-white motion-reduce:animate-none',
            )}
          >
            <BedDouble className="size-3.5" aria-hidden="true" />
            {t.roomChangeBadge}
            <span className="rounded bg-white/25 px-1 font-mono text-[10px] tabular-nums">{roomCount}</span>
          </button>
        )}
        {(revisionCount > 0 || onlyRevision) && (
          <button
            type="button"
            aria-pressed={onlyRevision}
            onClick={() => setOnlyRevision((v) => !v)}
            className={cn(
              'flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-sm border-2 px-3 text-xs font-bold transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
              onlyRevision
                ? 'border-destructive bg-destructive text-white'
                : 'animate-pulse border-destructive bg-destructive text-white motion-reduce:animate-none',
            )}
          >
            <PencilLine className="size-3.5" aria-hidden="true" />
            {t.urgentRevision}
            <span className="rounded bg-white/25 px-1 font-mono text-[10px] tabular-nums">{revisionCount}</span>
          </button>
        )}
        {(openCondCount > 0 || onlyOpenConds) && (
          <button
            type="button"
            aria-pressed={onlyOpenConds}
            onClick={() => setOnlyOpenConds((v) => !v)}
            className={cn(
              'flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-sm border px-3 text-xs font-semibold transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none lg:ml-auto',
              onlyOpenConds
                ? 'border-destructive bg-destructive text-white'
                : 'border-destructive/50 text-destructive hover:bg-destructive/10',
            )}
          >
            {t.conditionsOpen}
            <span className="rounded bg-white/20 px-1 font-mono text-[10px] tabular-nums">{openCondCount}</span>
          </button>
        )}
        <div className={cn('flex shrink-0 gap-2', !(openCondCount > 0 || onlyOpenConds) && 'lg:ml-auto')}>
          <Button size="sm" onClick={() => setPaxOpen(true)}>
            <Users aria-hidden="true" />
            {t.paxTitle}
          </Button>
          {isManager && <TrashButton onClick={() => setTrashOpen(true)} />}
        </div>
      </div>

      {rows.length === 0 ? (
        <p className="px-4 py-12 text-center text-sm text-muted-foreground">{t.noResults}</p>
      ) : (
        <Table className="min-w-[1040px] [&_th]:whitespace-normal [&_th]:align-bottom [&_th]:leading-tight">
          <TableHeader>
            <TableRow className="bg-muted/50 hover:bg-muted/50">
              <TableHead className="pl-4">{t.colId}</TableHead>
              <TableHead>{t.colAgency}</TableHead>
              <TableHead>{t.colGroup}</TableHead>
              <TableHead>{t.colStay}</TableHead>
              <TableHead>{t.colHotel}</TableHead>
              <TableHead>{t.colRooms}</TableHead>
              <TableHead>{t.colStatus}</TableHead>
              <TableHead>{t.colLimit}</TableHead>
              <TableHead className="text-right">{t.colAmount}</TableHead>
              <TableHead className="pr-4 text-right">{t.colActions}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((r) => {
              const level = getDeadline(r).level
              return (
                <Fragment key={r.id}>
                <TableRow
                  className={cn(
                    (level === 'critical' || level === 'expired') && 'bg-destructive/[0.04]',
                    level === 'warn' && 'bg-warning/[0.07]',
                    (hasOpenCancelRequest(r) || hasUnseenRevision(r) || hasOpenRoomChange(r)) &&
                      'bg-destructive/[0.08] shadow-[inset_5px_0_0_var(--destructive)]',
                  )}
                >
                  <TableCell className="pl-4 font-mono text-xs font-medium">{r.id}</TableCell>
                  <TableCell className="text-xs">{agencyName(r.agencyId)}</TableCell>
                  <TableCell className="min-w-[220px] max-w-[260px] whitespace-normal">
                    <button
                      type="button"
                      onClick={() => setWorkspaceId(r.id)}
                      title={t.openWorkspace}
                      className="text-left text-sm font-medium underline-offset-4 hover:text-primary hover:underline focus-visible:rounded-sm focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                    >
                    {r.groupName}
                  </button>
                  <PaxBadge reservation={r} />
                  <DepartureBadge reservation={r} />
                  <DepartureCheckChip reservation={r} />
                  <SpecialRequestsSummary reservation={r} />
                  <TodoChip reservation={r} />
                  <AssigneeControl reservation={r} className="mt-1" />
                  <AgencyContactControl reservation={r} people={NO_PEOPLE} />
                  <StayOwnersLine reservation={r} />
                  <UrgentChangeChip reservation={r} className="mt-1" />
                  <SpecialDateChip reservation={r} />
                  <CancelRequestBadge reservation={r} onClick={() => setCancelReqId(r.id)} />
                  <RoomChangeBadge reservation={r} onClick={() => setRoomChangeId(r.id)} />
                  <RoomStatusChips reservation={r} />
                  <ConditionsBadge reservation={r} onClick={() => setWorkspaceId(r.id)} />
                  <ProofStatusChip reservation={r} onClick={() => setWorkspaceId(r.id)} />
                  {r.cancelledBy === 'agency' && (
                    <span className="mt-1 flex w-fit items-center gap-1 rounded-sm bg-muted px-2 py-0.5 text-[11px] font-medium text-muted-foreground">
                      <XCircle className="size-3" aria-hidden="true" />
                      {t.cancelledByAgency}
                      {r.cancelledAt && ` · ${formatShortDate(r.cancelledAt.slice(0, 10), lang)}`}
                      {r.cancelReason && ` · ${r.cancelReason}`}
                    </span>
                  )}
                  {unseenRevisions(r).length > 0 && (
                    <button
                      type="button"
                      onClick={() => setWorkspaceId(r.id)}
                      className="mt-1 flex w-fit animate-pulse items-center gap-1 rounded-sm bg-destructive px-2 py-0.5 text-[11px] font-bold text-white focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none motion-reduce:animate-none"
                    >
                      <PencilLine className="size-3" aria-hidden="true" />
                      {t.revisionBadge} {unseenRevisions(r).length}
                    </button>
                  )}
                    {r.status !== 'cancelled' && (
                      <div className="mt-1 flex items-center gap-1.5" aria-label={t.progress}>
                        <div className="h-1 w-16 overflow-hidden bg-muted">
                          <div
                            className={cn(
                              'h-full',
                              negotiationProgress(r).percent === 100 ? 'bg-success' : 'bg-primary',
                            )}
                            style={{ width: `${negotiationProgress(r).percent}%` }}
                          />
                        </div>
                        <span className="font-mono text-[10px] tabular-nums text-muted-foreground">
                          {negotiationProgress(r).done}/{negotiationProgress(r).total}
                        </span>
                      </div>
                    )}
                    <ProductLinkChip value={r.productUrl} />
                    <ScheduleButton
                      reservation={r}
                      open={scheduleId === r.id}
                      onToggle={() => setScheduleId((id) => (id === r.id ? null : r.id))}
                    />
                    {r.orderFile && (
                      <button
                        type="button"
                        onClick={() => orderSheet.show(r)}
                        title={r.orderFile.name}
                        className="mt-1 inline-flex w-fit items-center gap-1 rounded-sm border border-brand/40 bg-brand/5 px-1.5 py-0.5 text-left text-[11px] font-semibold text-brand hover:bg-brand/10"
                      >
                        <FileSpreadsheet className="size-3 shrink-0" aria-hidden="true" />
                        {t.orderFileBtn}
                        {r.orderSheet && <span className="font-mono font-normal">· {t.importSheet} {r.orderSheet}</span>}
                      </button>
                    )}
                    {r.roomingList && (
                      <button
                        type="button"
                        onClick={() => r.roomingList && download(r.roomingList)}
                        className="mt-0.5 inline-flex items-center gap-1 text-left text-[11px] text-brand hover:underline"
                      >
                        <FileSpreadsheet className="size-3 shrink-0" aria-hidden="true" />
                        {r.roomingList.name}
                      </button>
                    )}
                  </TableCell>
                  <TableCell>
                    <StayCell reservation={r} />
                  </TableCell>
                  <TableCell>
                    <HotelCell reservation={r} showRequests showBooked editTransport={canWork(r, profile)} />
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
                  <TableCell className="text-right font-mono text-xs tabular-nums">
                    {formatEUR(r.finalAmount, lang)}
                  </TableCell>
                  <TableCell className="pr-4">
                    {/* Stacked (main action above the icons) so the column stays narrow in both languages. */}
                    <div className="flex items-start justify-end gap-1">
                      {/* Only the assignee can act on a booking; others see the buttons but cannot use them. */}
                      <div
                        inert={!canHandle(r, profile)}
                        title={canHandle(r, profile) ? undefined : r.assignee ? t.assigneeOnly : t.assigneeFirst}
                        className={cn(
                          'flex max-w-[10rem] flex-wrap items-center justify-end gap-1 text-right leading-tight whitespace-normal',
                          !canHandle(r, profile) && r.status !== 'cancelled' && 'opacity-40',
                        )}
                      >
                      {r.status === 'pending' && (
                        <Button
                          size="xs"
                          onClick={() => {
                            updateReservation(r.id, { status: 'in_progress' })
                            toast.success(t.negotiationToast, { description: r.id })
                          }}
                        >
                          <Handshake aria-hidden="true" />
                          {t.startNegotiation}
                        </Button>
                      )}
                      {r.status === 'in_progress' &&
                        (hasOpenCancelRequest(r) ? (
                          <button
                            type="button"
                            onClick={() => setCancelReqId(r.id)}
                            className="rounded-md bg-destructive px-2 py-1 text-[11px] font-semibold text-white hover:bg-destructive/90"
                          >
                            {t.cancelHandle}
                          </button>
                        ) : hasOpenRoomChange(r) ? (
                          <button
                            type="button"
                            onClick={() => setRoomChangeId(r.id)}
                            className="rounded-md bg-destructive px-2 py-1 text-[11px] font-semibold text-white hover:bg-destructive/90"
                          >
                            {t.roomChangeHandle}
                          </button>
                        ) : hasPendingProposal(r) ? (
                          <button
                            type="button"
                            onClick={() => setWorkspaceId(r.id)}
                            title={t.proposalBlocksConfirm}
                            className="rounded-md bg-destructive px-2 py-1 text-[11px] font-semibold text-white hover:bg-destructive/90"
                          >
                            {t.revisionBadge}
                          </button>
                        ) : blockProgress(r).all && openRequestCount(r) > 0 ? (
                          <button
                            type="button"
                            onClick={() => setWorkspaceId(r.id)}
                            title={t.requestsOpenHint}
                            className="rounded-md bg-destructive/10 px-2 py-1 text-[11px] font-semibold text-destructive hover:bg-destructive/15"
                          >
                            {t.requestsOpen} {openRequestCount(r)}
                          </button>
                        ) : blockProgress(r).all && openConditions(r, hotelById).length > 0 ? (
                          <button
                            type="button"
                            onClick={() => setWorkspaceId(r.id)}
                            title={t.conditionsBlockHint}
                            className="rounded-md bg-destructive/10 px-2 py-1 text-[11px] font-semibold text-destructive hover:bg-destructive/15"
                          >
                            {t.conditionsOpen} {openConditions(r, hotelById).length}
                          </button>
                        ) : blockProgress(r).ready ? (
                          <Button size="xs" onClick={() => setConfirming(r)}>
                            <BadgeCheck aria-hidden="true" />
                            {t.finalComplete}
                          </Button>
                        ) : (
                          <span
                            className="rounded-md bg-muted px-2 py-1 font-mono text-[11px] whitespace-nowrap text-muted-foreground tabular-nums"
                            title={
                              !blockProgress(r).all
                                ? t.allBlocksHint
                                : blockProgress(r).proven < blockProgress(r).total
                                  ? t.evidenceBlocksHint
                                  : t.invoicesBlockHint
                            }
                          >
                            {blockProgress(r).all && blockProgress(r).proven === blockProgress(r).total
                              ? `${t.invoicesStatus} ${blockProgress(r).invoiced}/${blockProgress(r).total}`
                              : `${t.blocksStatus} ${blockProgress(r).secured}/${blockProgress(r).total}`}
                          </span>
                        ))}
                      {r.status === 'confirmed' && hasOpenCancelRequest(r) && (
                        <button
                          type="button"
                          onClick={() => setCancelReqId(r.id)}
                          className="rounded-md bg-destructive px-2 py-1 text-[11px] font-semibold text-white hover:bg-destructive/90"
                        >
                          {t.cancelHandle}
                        </button>
                      )}
                      {r.status === 'confirmed' && !r.paid && (
                        <Button
                          size="xs"
                          variant="outline"
                          className="border-success/40 text-success hover:bg-success/10 hover:text-success"
                      onClick={() => setPayingId(r.id)}
                    >
                          <CircleDollarSign aria-hidden="true" />
                          {t.depositStatus} {stayPayments(r).filter((p) => p.paid).length}/{stayPayments(r).length}
                        </Button>
                      )}
                      {r.status === 'confirmed' && (
                        <Button
                          size="icon-xs"
                          variant="ghost"
                          aria-label={t.editConfirmation}
                          title={t.editConfirmation}
                          onClick={() => setConfirming(r)}
                        >
                          <Pencil />
                        </Button>
                      )}
                      {r.status !== 'cancelled' && (
                        <Button
                          size="icon-xs"
                          variant="ghost"
                          aria-label={
                            emailNeedsAttention(r, hotelById) ? `${t.spanishEmail} · ${t.emailNeedsAttention}` : t.spanishEmail
                          }
                          title={emailNeedsAttention(r, hotelById) ? t.emailNeedsAttention : t.spanishEmail}
                          onClick={() => setEmailing(r)}
                          className="relative"
                        >
                          <Mail />
                          {emailNeedsAttention(r, hotelById) && (
                            <span
                              aria-hidden="true"
                              className="absolute top-0.5 right-0.5 size-1.5 rounded-full bg-destructive"
                            />
                          )}
                        </Button>
                      )}
                      {r.status !== 'cancelled' && !r.paid && (
                        <Button
                          size="icon-xs"
                          variant="ghost"
                          className="text-destructive hover:bg-destructive/10 hover:text-destructive"
                          aria-label={t.cancelBooking}
                          title={t.cancelBooking}
                          onClick={() => setCancelling(r)}
                        >
                          <XCircle />
                        </Button>
                      )}
                      </div>
                      {isManager && r.status !== 'confirmed' && (
                        <Button
                          size="icon-xs"
                          variant="ghost"
                          className="text-destructive hover:bg-destructive/10 hover:text-destructive"
                          aria-label={`${t.deleteReservation}: ${r.id}`}
                          title={t.deleteReservation}
                          onClick={() => setDeletingRes(r)}
                        >
                          <Trash2 />
                        </Button>
                      )}
                    </div>
                  </TableCell>
                </TableRow>
                {scheduleId === r.id && (
                  <TableRow className="hover:bg-transparent">
                    <TableCell colSpan={10} className="bg-muted/30 px-4 py-3 whitespace-normal">
                      <SchedulePanel reservation={r} />
                    </TableCell>
                  </TableRow>
                )}
                </Fragment>
              )
            })}
          </TableBody>
        </Table>
      )}

      {payingId && <PaymentStatusDialog reservationId={payingId} mode="admin" onClose={() => setPayingId(null)} />}
      {workspaceId && (
        <NegotiationWorkspace
          reservationId={workspaceId}
          onClose={() => setWorkspaceId(null)}
          onConfirm={(r) => {
            setWorkspaceId(null)
            setConfirming(r)
          }}
          onEmail={(r) => {
            setWorkspaceId(null)
            setEmailing(r)
          }}
        />
      )}
      {confirming && <ConfirmDialog reservation={confirming} onClose={() => setConfirming(null)} />}
      {emailing && <SpanishEmailDialog reservation={emailing} onClose={() => setEmailing(null)} />}
      {roomChangeId && <RoomChangeDialog reservationId={roomChangeId} onClose={() => setRoomChangeId(null)} />}
      <PaxUpdateDialog open={paxOpen} onOpenChange={setPaxOpen} />
      {cancelReqId && (
        <CancelRequestDialog
          reservationId={cancelReqId}
          onClose={() => setCancelReqId(null)}
          onOpenConfirmed={(target) => {
            setCancelReqId(null)
            setConfirming(target)
          }}
        />
      )}
      {deletingRes && (
        <TypedDeleteDialog
          title={t.deleteReservationTitle}
          warn={t.deleteReservationWarn}
          subject={`${deletingRes.id} · ${deletingRes.groupName} · ${agencyName(deletingRes.agencyId)}`}
          expected={deletingRes.id}
          typeLabel={t.deleteTypeId}
          onDelete={() => deleteReservation(deletingRes.id, deletingRes.id)}
          onClose={() => setDeletingRes(null)}
        />
      )}
      {trashOpen && <TrashDialog kind="reservation" onClose={() => setTrashOpen(false)} />}
      {cancelling && (
        <ConfirmAction
          title={t.cancelBookingTitle}
          description={`${cancelling.id} · ${cancelling.groupName} — ${t.cancelBookingDesc}`}
          confirmLabel={t.cancelBooking}
          destructive
          onCancel={() => setCancelling(null)}
          onConfirm={() => {
            updateReservation(cancelling.id, { status: 'cancelled' })
            toast(t.cancelledToast, { description: cancelling.id })
            setCancelling(null)
          }}
        />
      )}
    </section>
  )
}
