'use client'

import { LinkedText, ProductUrlText } from '@/components/product-url'
import { useRef, useState } from 'react'
import { BadgeCheck, Check, FileCheck2, Receipt, ChevronDown, ChevronsDownUp, ChevronsUpDown, Lock, LockOpen, Mail, Phone } from 'lucide-react'
import { Textarea } from '@/components/ui/textarea'
import { toast } from 'sonner'
import { StatusBadge } from '@/components/reservation-cells'
import { StayRequestsBox } from '@/components/stay-request-tags'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectSeparator, SelectTrigger, SelectValue } from '@/components/ui/select'
import { useFavoriteHotels } from './favorite-hotels'
import {
  blockProgress,
  formatDate,
  formatShortDate,
  getStays,
  isBlockSecured,
  negotiationProgress,
  NEGOTIATION_STEP_COUNT,
  nightsBetween,
  requiredDone,
  totalRooms,
} from '@/lib/format'
import {
  EVIDENCE_GROUP_HINTS,
  EVIDENCE_STEP_HINTS,
  GROUP_CHECK_LABELS,
  GROUP_CHECKS,
  NEGOTIATION_STEP_LABELS,
  NEGOTIATION_STEPS,
  OPTIONAL_STEPS,
  cityLabel,
} from '@/lib/i18n'
import { cityCurrency, currencyLabel, formatMoney, type Currency } from '@/lib/currency'
import { Money, useMoneyText } from '@/components/money'
import { HotelMapButton, HotelMapEmbed, RouteLink } from '@/components/hotel-map'
import { hasLocation } from '@/lib/maps'
import { stayRooms, stayRoomsHeld } from '@/lib/stay-rooms'
import { formatRooms } from '@/lib/room-change'
import { useApp } from '@/lib/store'
import { cn } from '@/lib/utils'
import { CheckItem } from './check-item'
import type {
  CheckRecord,
  GroupCheck,
  NegotiationStep,
  Reservation,
  RoomCounts,
  RoomType,
  Stay,
  StayNegotiation,
} from '@/lib/types'
import { RevisionPanel } from './revision-panel'
import { hasPendingProposal } from '@/lib/proposal'
import { openRequestCount, unsentRequestCount } from '@/lib/request-replies'
import { RequestReplies } from './request-replies'
import { SpecialConditionsPanel } from './special-conditions-panel'
import { gradeNeed, openConditions, securingBreaks } from '@/lib/conditions'
import { AssigneeControl, HandleGuard } from './assignee'
import { canHandle, canHandleStay, canWork } from '@/lib/assignee'
import { HotelTermsPanel } from './hotel-terms'
import { byHotelName, gapLabels, hotelComplete, hotelInfoGaps, priceGaps, stayPriceGaps } from '@/lib/hotel-terms'
import { ClientProofPanel } from '@/components/client-proof'
import { assignHotelPatch, MIN_PLAUSIBLE_RATE, runNightsToFollow } from '@/lib/inquiries'
import { banFor, banLabel } from '@/lib/hotel-bans'
import { EvidenceLinks } from '@/components/evidence-links'
import { DraftTextarea } from '@/components/draft-field'
import { approvalState, confirmDeadline, daysToConfirm, internalCheck, invoiceVersions, recordFiles } from '@/lib/hotel-approval'
import { InvoiceVersionLinks } from '@/components/invoice-versions'
import { uploadAttachment, validateAttachment } from '@/lib/attachments'
import { splitFiles, MAX_CAPTURES } from '@/components/evidence-links'
import { InternalCheck } from './internal-check'
import { HotelCancelMail } from './hotel-cancel-mail'
import { listedCity, OtherCityPicker } from './other-city-hotels'
import { StayQuoteDialog } from './stay-quote-dialog'
import { InvoiceRequestButton } from './invoice-request-button'
import { InvoiceCheckDialog } from './invoice-check-dialog'
import { WorkspaceInfo } from './workspace-info'
import { billTerms, stayBill } from '@/lib/stay-bill'
import { ContactEmail, ManagedBadge } from '@/components/managed-hotel'
import { StayQuotesPanel } from './stay-quotes'
import { chooseQuotePatch, STAY_QUOTES_ENABLED, type StayQuote } from '@/lib/stay-quotes'
import { staffRef } from '@/lib/assignee'


const ROOM_TYPES: { key: RoomType; label: string }[] = [
  { key: 'single', label: 'Single' },
  { key: 'twin', label: 'Twin' },
  { key: 'triple', label: 'Triple' },
]

interface Props {
  reservationId: string
  onClose: () => void
  onConfirm: (r: Reservation) => void
  onEmail: (r: Reservation) => void
}

function toggle<T>(list: T[], item: T, on: boolean) {
  return on ? (list.includes(item) ? list : [...list, item]) : list.filter((x) => x !== item)
}

/** Sets or clears one item's record in a check log. */
function withRecord<K extends string>(
  log: Partial<Record<K, CheckRecord>> | undefined,
  key: K,
  record: CheckRecord | undefined,
) {
  const next: Partial<Record<K, CheckRecord>> = { ...log }
  if (record) next[key] = record
  else delete next[key]
  return next
}

export function NegotiationWorkspace({ reservationId, onClose, onConfirm, onEmail }: Props) {
  const { t, lang, profile, reservations, agencyName, updateReservation, hotelById, releaseBlock } = useApp()
  const r = reservations.find((x) => x.id === reservationId)
  // Moving a stay whose block the agency was asked to confirm: the block is released with a reason first.
  const [switching, setSwitching] = useState<{ stayId: string; hotelId?: string; quote?: StayQuote } | null>(null)
  const [switchReason, setSwitchReason] = useState('')
  const [switchBusy, setSwitchBusy] = useState(false)
  const [openIds, setOpenIds] = useState<Set<string>>(() =>
    r ? new Set(getStays(r).filter((s) => !isBlockSecured(r, s.id)).map((s) => s.id)) : new Set(),
  )
  if (!r) return null

  const stays = getStays(r)
  const allHotelsAssigned = stays.every((s) => Boolean(s.hotelId))
  const progress = negotiationProgress(r)
  const blocks = blockProgress(r)
  const openRequests = openRequestCount(r)
  const unsentRequests = unsentRequestCount(r)
  const openConds = openConditions(r, hotelById).length
  // Per-city request notes with a web address, listed at the top where every team member can open them.
  const linkNotes = stays
    .filter((s) => /https?:\/\//i.test(s.requestNote ?? ''))
    .map((s) => ({ key: s.id, label: cityLabel(s.city, lang), text: (s.requestNote ?? '').trim() }))

  function toggleStay(stayId: string) {
    setOpenIds((prev) => {
      const next = new Set(prev)
      if (next.has(stayId)) next.delete(stayId)
      else next.add(stayId)
      return next
    })
  }
  const rooms = totalRooms(r.rooms)
  const nights = stays.reduce((sum, s) => sum + nightsBetween(s.checkIn, s.checkOut), 0)

  function save(patch: Partial<Reservation>, startsWork = false) {
    if (!r) return
    updateReservation(r.id, startsWork && r.status === 'pending' ? { ...patch, status: 'in_progress' } : patch)
  }

  function patchStay(stayId: string, changes: Partial<StayNegotiation>, startsWork = false) {
    if (!r) return
    const current = r.negotiation?.[stayId] ?? { steps: [] }
    save({ negotiation: { ...r.negotiation, [stayId]: { ...current, ...changes } } }, startsWork)
  }

  /** The agency was asked to confirm this stay's hotel (block secured with its quote). */
  const askedAgency = (stayId: string) => {
    const n = r?.negotiation?.[stayId]
    return Boolean(n?.steps.includes('optionHeld') && n.quote)
  }

  /** Moves the stay to a hotel (from the list or a chosen quote); step 4 and after start again for it. */
  function applyHotel(base: Reservation, stayId: string, hotelId: string | undefined, quote?: StayQuote) {
    const secured = base.negotiation?.[stayId]?.steps.includes('optionHeld')
    // A group sleeps its nights in a row in one city in the same hotel: the next (and previous) nights without a
    // hotel, or still with this night's old hotel, move with it. A hotel with fewer nights is changed per night.
    const previous = getStays(base).find((s) => s.id === stayId)?.hotelId
    const nightIds = hotelId ? [stayId, ...runNightsToFollow(base, stayId, previous)] : [stayId]
    let next = base
    for (const id of nightIds) {
      const patch = quote ? chooseQuotePatch(next, id, quote, hotelById, staffRef(profile)) : assignHotelPatch(next, id, hotelId, hotelById)
      next = { ...next, ...patch }
    }
    const patch = { stays: next.stays, hotelId: next.hotelId, negotiation: next.negotiation }
    if (quote) {
      updateReservation(base.id, base.status === 'pending' ? { ...patch, status: 'in_progress' } : patch)
      toast.success(t.cq.chooseDone(hotelById(quote.hotelId)?.nameEs ?? ''))
    } else save(patch, Boolean(hotelId))
    if (nightIds.length > 1) {
      const others = getStays(base).filter((s) => nightIds.slice(1).includes(s.id))
      toast.info(t.runFollowed(others.map((s) => formatShortDate(s.checkIn, lang)).join(', '), hotelById(hotelId)?.nameEs ?? ''), { duration: 10000 })
    }
    if (secured) toast.info(t.switchRedoBlock, { duration: 10000 })
  }

  function assignHotel(stayId: string, hotelId: string | undefined) {
    if (!r) return
    const target = hotelById(hotelId)
    const ban = banFor(target, r.groupName)
    // The agency does not allow this hotel: lifted only in the hotel record.
    if (target && ban) return void toast.error(t.banBlocked(r.groupName, target.nameEs, banLabel(ban, t.banExceptWord)))
    const current = getStays(r).find((s) => s.id === stayId)?.hotelId
    if (hotelId !== current && askedAgency(stayId)) return void setSwitching({ stayId, hotelId })
    applyHotel(r, stayId, hotelId)
  }

  /** A quote chosen from the comparison: that hotel, the prices it gave for this group, steps 1 and 2. */
  function chooseQuote(stayId: string, quote: StayQuote) {
    if (!r) return
    const target = hotelById(quote.hotelId)
    if (!target) return
    const ban = banFor(target, r.groupName)
    if (ban) return void toast.error(t.banBlocked(r.groupName, target.nameEs, banLabel(ban, t.banExceptWord)))
    if (askedAgency(stayId)) return void setSwitching({ stayId, hotelId: quote.hotelId, quote })
    applyHotel(r, stayId, quote.hotelId, quote)
  }

  // The hotel being left, and its nights that move with the change: the cancellation email is about these.
  const switchFrom = switching ? getStays(r).find((s) => s.id === switching.stayId) : undefined
  const switchInternal = switchFrom ? internalCheck(switchFrom) : false
  const switchStays = (() => {
    if (!switching || !switchFrom) return []
    const ids = switching.hotelId ? [switching.stayId, ...runNightsToFollow(r, switching.stayId, switchFrom.hotelId)] : [switching.stayId]
    return getStays(r).filter((s) => ids.includes(s.id) && s.hotelId === switchFrom.hotelId)
  })()

  async function confirmSwitch() {
    if (!r || !switching) return
    setSwitchBusy(true)
    const ok = await releaseBlock(r.id, switching.stayId, switchReason.trim())
    setSwitchBusy(false)
    if (!ok) return
    // The release took step 4 off on the server; the move is computed from the booking as it is now.
    const n = r.negotiation?.[switching.stayId] ?? { steps: [] }
    const checks = { ...n.checks }
    delete checks.optionHeld
    const released = { ...r, negotiation: { ...r.negotiation, [switching.stayId]: { ...n, steps: n.steps.filter((x) => x !== 'optionHeld'), checks } } }
    applyHotel(released, switching.stayId, switching.hotelId, switching.quote)
    setSwitching(null)
    setSwitchReason('')
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-4xl">
        <DialogHeader>
          <div className="flex flex-wrap items-center gap-2 pr-6">
            <DialogTitle className="text-lg">{r.groupName}</DialogTitle>
            <StatusBadge status={r.status} />
          </div>
          <DialogDescription className="flex flex-wrap gap-x-3 gap-y-1 font-mono text-xs">
            <span>{r.id}</span>
            <span>{agencyName(r.agencyId)}</span>
            <span>
              {formatShortDate(r.checkIn, lang)} – {formatShortDate(r.checkOut, lang)} · {nights}
              {t.nightsUnit}
            </span>
            <span>
              {rooms} rooms (S{r.rooms.single} / T{r.rooms.twin} / Tr{r.rooms.triple})
            </span>
          </DialogDescription>
          {canHandle(r, profile) && <AssigneeControl reservation={r} />}
        </DialogHeader>
        <WorkspaceInfo reservation={r} />
        {/* Read-only information, outside the assignee lock: its links open for everyone who sees the booking. */}
        {r.productUrl?.trim() && (
          <p className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 rounded-lg border px-3 py-2 text-sm">
            <span className="text-xs font-semibold text-muted-foreground">{t.productUrl}</span>
            <ProductUrlText value={r.productUrl} />
          </p>
        )}

        {r.requests.trim() && (
          <div className="flex flex-col gap-1 rounded-lg border border-warning/60 bg-warning/10 px-3 py-2.5">
            <span className="text-xs font-semibold text-warning-foreground">{t.agencyFreeRequests}</span>
            <p className="text-sm whitespace-pre-wrap">
              <LinkedText value={r.requests} />
            </p>
          </div>
        )}
        {linkNotes.length > 0 && (
          <div className="flex flex-col gap-1 rounded-lg border px-3 py-2 text-sm">
            <span className="text-xs font-semibold text-muted-foreground">{t.agencyLinks}</span>
            <ul className="flex flex-col gap-0.5">
              {linkNotes.map((n) => (
                <li key={n.key} className="text-xs">
                  <span className="mr-1.5 font-medium">{n.label}</span>
                  <LinkedText value={n.text} />
                </li>
              ))}
            </ul>
          </div>
        )}
        {/* Readable by the whole team: the group part locks for all but the assignee, each stay for all but its owner. */}
        <HandleGuard reservation={r} allow={canWork(r, profile)} lock={false}>
        {/* Readable and copyable by everyone on the booking; only its assignee approves or marks it seen. */}
        <RevisionPanel reservation={r} canAct={canHandle(r, profile)} />
        <div inert={!canHandle(r, profile)} className="contents">

        {!canHandle(r, profile) && (
          <p className="rounded-md bg-muted px-3 py-2 text-xs text-muted-foreground">
            {t.cityOwnerScope(r.assignee?.name ?? t.assigneeNone)}
          </p>
        )}

        <SpecialConditionsPanel reservation={r} onSave={(patch) => save(patch, true)} />


        <div className="flex flex-col gap-1.5">
          <div className="flex items-center justify-between text-xs">
            <span className="font-medium">{t.progress}</span>
            <span className="font-mono tabular-nums text-muted-foreground">
              {progress.done}/{progress.total} {t.stepsDone} · {progress.percent}%
            </span>
          </div>
          <div
            className="h-2 overflow-hidden bg-muted"
            role="progressbar"
            aria-label={t.progress}
            aria-valuenow={progress.percent}
            aria-valuemin={0}
            aria-valuemax={100}
          >
            <div
              className={cn('h-full transition-all', progress.percent === 100 ? 'bg-success' : 'bg-primary')}
              style={{ width: `${progress.percent}%` }}
            />
          </div>
        </div>

        <section className="flex flex-col gap-2">
          <h3 className="text-sm font-semibold">{t.groupChecklist}</h3>
          {!allHotelsAssigned && (
            <p className="text-[11px] font-medium text-warning-foreground">{t.assignAllHotelsFirst}</p>
          )}
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
            {GROUP_CHECKS.map((check) => {
              const checked = r.groupChecks?.includes(check) ?? false
              return (
                <CheckItem
                  key={check}
                  label={GROUP_CHECK_LABELS[check][lang]}
                  checked={checked}
                  record={r.groupCheckLog?.[check]}
                  evidenceHint={EVIDENCE_GROUP_HINTS[check]?.[lang]}
                  disabled={!allHotelsAssigned || (check === 'requestsShared' && unsentRequests > 0)}
                  disabledHint={allHotelsAssigned && check === 'requestsShared' ? t.requestsUnsentGroup : undefined}
                  onChange={(on, record) =>
                    save(
                      {
                        groupChecks: toggle<GroupCheck>(r.groupChecks ?? [], check, on),
                        groupCheckLog: withRecord(r.groupCheckLog, check, on ? record : undefined),
                      },
                      true,
                    )
                  }
                />
              )
            })}
          </div>
        </section>

        </div>

        <section className="flex flex-col gap-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="flex items-center gap-2 text-sm font-semibold">
              {t.stayNegotiation}
              <span
                className={cn(
                  'rounded-sm px-2 py-0.5 font-mono text-[11px] font-normal tabular-nums',
                  blocks.all ? 'bg-success/15 text-success' : 'bg-muted text-muted-foreground',
                )}
              >
                {t.blocksStatus} {blocks.secured}/{blocks.total}
              </span>
            </h3>
            <div className="flex gap-1">
              <Button variant="ghost" size="xs" onClick={() => setOpenIds(new Set(stays.map((s) => s.id)))}>
                <ChevronsUpDown aria-hidden="true" />
                {t.expandAll}
              </Button>
              <Button variant="ghost" size="xs" onClick={() => setOpenIds(new Set())}>
                <ChevronsDownUp aria-hidden="true" />
                {t.collapseAll}
              </Button>
            </div>
          </div>
          <ol className="flex flex-col gap-3">
            {stays.map((stay, index) => (
              <StayCard
                key={stay.id}
                index={index}
                stay={stay}
                open={openIds.has(stay.id)}
                onToggle={() => toggleStay(stay.id)}
                reservation={r}
                rooms={stayRooms(r, stay)}
                negotiation={r.negotiation?.[stay.id] ?? { steps: [] }}
                onPatch={(changes, startsWork) => patchStay(stay.id, changes, startsWork)}
                onAssignHotel={(hotelId) => assignHotel(stay.id, hotelId)}
                onChooseQuote={(quote) => chooseQuote(stay.id, quote)}
                locked={!canHandleStay(r, stay, profile)}
                prevHotelId={stays[index - 1]?.hotelId}
                nextHotelId={stays[index + 1]?.hotelId}
              />
            ))}
          </ol>
        </section>

        <div className="flex flex-col-reverse gap-2 border-t pt-4 sm:flex-row sm:justify-end">
          <Button variant="outline" onClick={onClose}>
            {t.close}
          </Button>
          {r.status !== 'cancelled' && (
            <Button variant="outline" onClick={() => onEmail(r)}>
              <Mail aria-hidden="true" />
              {t.spanishEmail}
            </Button>
          )}
          {(r.status === 'pending' || r.status === 'in_progress') &&
            canHandle(r, profile) &&
            (hasPendingProposal(r) ? (
              <p className="flex items-center justify-center rounded-md bg-destructive/10 px-3 py-2 text-xs font-medium text-destructive sm:order-first sm:mr-auto">
                {t.proposalBlocksConfirm}
              </p>
            ) : blocks.all && openRequests > 0 ? (
              <p className="flex items-center justify-center rounded-md bg-destructive/10 px-3 py-2 text-xs font-medium text-destructive sm:order-first sm:mr-auto">
                {t.requestsOpenHint} ({t.requestsOpen} {openRequests})
              </p>
            ) : blocks.all && openConds > 0 ? (
              <p className="flex items-center justify-center rounded-md bg-destructive/10 px-3 py-2 text-xs font-medium text-destructive sm:order-first sm:mr-auto">
                {t.conditionsBlockHint} ({t.conditionsOpen} {openConds})
              </p>
            ) : blocks.ready ? (
              <Button onClick={() => onConfirm(r)}>
                <BadgeCheck aria-hidden="true" />
                {t.finalComplete}
              </Button>
            ) : (
              <p className="flex items-center justify-center rounded-md bg-muted px-3 py-2 text-xs text-muted-foreground sm:order-first sm:mr-auto">
                {!blocks.all
                  ? `${t.allBlocksHint} (${blocks.secured}/${blocks.total})`
                  : blocks.proven < blocks.total
                    ? t.evidenceBlocksHint
                    : `${t.invoicesBlockHint} (${blocks.invoiced}/${blocks.total})`}
              </p>
            ))}
        </div>
      </HandleGuard>
      {switching && (
        <Dialog open onOpenChange={(o) => !o && !switchBusy && setSwitching(null)}>
          <DialogContent className="sm:max-w-md">
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2 text-destructive">
                <LockOpen className="size-5" aria-hidden="true" />
                {t.switchTitle}
              </DialogTitle>
              <DialogDescription>
                {hotelById(getStays(r).find((s) => s.id === switching.stayId)?.hotelId)?.nameEs ?? '—'} → {hotelById(switching.hotelId)?.nameEs ?? t.hotelNone}
              </DialogDescription>
            </DialogHeader>
            <p role="alert" className="rounded-md border border-destructive/50 bg-destructive/10 px-2.5 py-1.5 text-xs font-medium text-destructive text-pretty">
              {switchInternal ? t.internalSwitchWarn : t.switchWarn}
            </p>
            <Label htmlFor="switch-reason" className="text-xs">
              {switchInternal ? t.internalReleaseReason : t.releaseReason}
            </Label>
            <Textarea
              id="switch-reason"
              value={switchReason}
              placeholder={t.switchReasonPlaceholder}
              onChange={(e) => setSwitchReason(e.target.value)}
              className="min-h-20 text-sm"
            />
            <HotelCancelMail reservation={r} hotel={hotelById(switchFrom?.hotelId)} stays={switchStays} />
            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={() => setSwitching(null)} disabled={switchBusy}>
                {t.cancel}
              </Button>
              <Button variant="destructive" disabled={switchReason.trim().length < 3 || switchBusy} onClick={() => void confirmSwitch()}>
                {t.switchConfirm}
              </Button>
            </div>
          </DialogContent>
        </Dialog>
      )}
      </DialogContent>
    </Dialog>
  )
}

function StayCard({
  reservation,
  index,
  stay,
  open,
  onToggle,
  rooms,
  negotiation,
  onPatch,
  onAssignHotel,
  onChooseQuote,
  locked,
  prevHotelId,
  nextHotelId,
}: {
  index: number
  stay: Stay
  open: boolean
  onToggle: () => void
  rooms: RoomCounts
  negotiation: StayNegotiation
  reservation: Reservation
  onPatch: (changes: Partial<StayNegotiation>, startsWork?: boolean) => void
  onAssignHotel: (hotelId: string | undefined) => void
  onChooseQuote: (quote: StayQuote) => void
  /** Someone else's city: shown read-only. */
  locked?: boolean
  prevHotelId?: string
  nextHotelId?: string
}) {
  const { t, lang, hotels, hotelById, releaseBlock } = useApp()
  const [releasing, setReleasing] = useState(false)
  const [releaseReason, setReleaseReason] = useState('')
  const [releaseBusy, setReleaseBusy] = useState(false)
  const nights = nightsBetween(stay.checkIn, stay.checkOut)
  const hotel = hotelById(stay.hotelId)
  const favorites = useFavoriteHotels()
  // The city's most used hotels (⭐) come first, then the others, each alphabetical.
  // Hotels of the stay's city, or of another city the group sleeps in (the itinerary city stays as it is).
  const [chosenCity, setChosenCity] = useState<string | null>(null)
  const hotelCity = listedCity(stay.city, chosenCity, hotel)
  const cityHotels = hotels.filter((h) => h.city === hotelCity).sort(byHotelName)
  const favoriteHotels = cityHotels.filter((h) => favorites.has(h.id))
  const otherHotels = cityHotels.filter((h) => !favorites.has(h.id))
  const hotelItems = [
    { value: 'none', label: t.hotelNone },
    ...[...favoriteHotels, ...otherHotels, ...(hotel && hotel.city !== hotelCity ? [hotel] : [])].map((h) => ({
      value: h.id,
      label: `${banFor(h, reservation.groupName) ? '⛔ ' : ''}${favorites.has(h.id) ? '⭐ ' : ''}${h.nameEs} · ${h.stars}★${h.parador ? ' · Parador' : ''}${priceGaps(h).length ? ` · ${t.priceGapsOption}` : hotelInfoGaps(h).length ? ` · ${t.hotelIncompleteOption}` : ''}${(() => {
        const ban = banFor(h, reservation.groupName)
        return ban ? ` · ${t.banBadge(banLabel(ban, t.banExceptWord))}` : ''
      })()}`,
    })),
  ]
  const done = requiredDone(negotiation)
  const approval = approvalState(reservation, stay, hotel)
  const confirmDays = daysToConfirm(reservation, stay.id)
  const rateFor = (type: RoomType) => negotiation.rates?.[type] ?? negotiation.rate
  const cur = cityCurrency(stay.city)
  const heldRooms = stayRoomsHeld(reservation, stay)
  const perNight = ROOM_TYPES.reduce((sum, { key }) => sum + (rateFor(key) ?? 0) * rooms[key], 0)
  // As the hotel will invoice it: free rooms (FOC) off, VAT added when the rates have none.
  const bill =
    perNight > 0
      ? stayBill(
          Object.fromEntries(ROOM_TYPES.map(({ key }) => [key, rateFor(key)])),
          rooms,
          nights,
          billTerms(hotel, negotiation, stay.city),
        )
      : undefined
  const estimate = bill?.total ?? (perNight > 0 ? perNight * nights : undefined)
  /** A per-room price this low is almost always the room count typed into the price box. */
  const suspiciousRate = (type: RoomType) => {
    const rate = rateFor(type)
    return rate != null && rate > 0 && rate < MIN_PLAUSIBLE_RATE
  }
  const anySuspicious = ROOM_TYPES.some(({ key }) => rooms[key] > 0 && suspiciousRate(key))
  const fieldId = `neg-${stay.id}`
  const secured = negotiation.steps.includes('optionHeld')
  // A 5★ / Parador condition this hotel would leave impossible: its block may not be secured.
  const breaks = hotel && !secured ? securingBreaks(reservation, hotelById, { [stay.id]: hotel.id }) : []
  const condText = breaks.length ? t.condBreaks(breaks.map((c) => gradeNeed(c, t, lang)).join(', ')) : ''
  // Price terms the hotel's sheet lacks are taken from this booking's quote, and step 4 asks for the rest from
  // the hotel's conditions email (rates, VAT, FOC, city tax): a hotel without them on file can still be blocked.
  const missingPrice = hotel && !secured ? stayPriceGaps(hotel, negotiation) : []
  const priceText = missingPrice.length ? t.priceGapsNote(missingPrice.map((g) => gapLabels(t)[g]).join(', ')) : ''
  const breaksText = condText
  const [quoting, setQuoting] = useState(false)
  // Step 5: the invoice just attached (or the one there), waiting for its total to be checked.
  const [invoicing, setInvoicing] = useState<CheckRecord | null>(null)
  // A new invoice from the hotel (a final proforma after the deposit one): the current one becomes an earlier one.
  const [invoicingNew, setInvoicingNew] = useState(false)
  const [blocking, setBlocking] = useState<Partial<StayNegotiation> | null>(null)
  const hotelRates = hotel?.rates ?? {}
  const isDefault = (type: RoomType) => hotelRates[type] != null && rateFor(type) === hotelRates[type]


  return (
    <li
      className={cn(
        'flex flex-col rounded-md border',
        secured ? 'border-success/40 bg-success/5' : 'bg-card',
      )}
    >
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        aria-controls={`${fieldId}-body`}
        className="flex flex-wrap items-center justify-between gap-2 rounded-md p-4 text-left transition-colors hover:bg-muted/40 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
      >
        <span className="flex min-w-0 flex-wrap items-center gap-2">
          <span
            className={cn(
              'flex size-6 shrink-0 items-center justify-center rounded-full font-mono text-xs',
              secured ? 'bg-success text-white' : 'bg-primary text-primary-foreground',
            )}
          >
            {secured ? <Check className="size-3.5" aria-hidden="true" /> : index + 1}
          </span>
          <span className="text-sm font-semibold">{cityLabel(stay.city, lang)}</span>
          <span className="font-mono text-xs text-muted-foreground">
            {formatShortDate(stay.checkIn, lang)} – {formatShortDate(stay.checkOut, lang)} · {nights}
            {t.nightsUnit} · {stay.stars}★
          </span>
          <span className="truncate text-xs font-medium">{hotel ? hotel.nameEs : t.hotelNone}</span>
          <ManagedBadge hotel={hotel} />
          {stay.owner && (
            <span
              className={cn(
                'rounded-sm px-1.5 py-0.5 text-[11px] font-semibold',
                locked ? 'bg-secondary text-secondary-foreground' : 'bg-primary text-primary-foreground',
              )}
            >
              {t.assignee} {stay.owner.name}
            </span>
          )}
        </span>
        <span className="flex items-center gap-2">
          <span
            className={cn(
              'rounded-sm px-2 py-0.5 text-[11px] font-medium',
              secured ? 'bg-success/15 text-success' : 'bg-warning/15 text-warning-foreground',
            )}
          >
            {secured ? t.blockSecured : t.blockPending}
          </span>
          <span className="font-mono text-[11px] text-muted-foreground tabular-nums">
            {done}/{NEGOTIATION_STEP_COUNT}
          </span>
          <ChevronDown
            className={cn('size-4 text-muted-foreground transition-transform', open && 'rotate-180')}
            aria-hidden="true"
          />
        </span>
      </button>

      {/* The agency's requests are read-only: outside the locked part so their links can be opened. */}
      {open && (
        <div className="px-4 pb-3">
          <StayRequestsBox tags={stay.requestTags ?? []} note={stay.requestNote} />
        </div>
      )}
      {/* The manager's check of a Moroccan hotel: the manager's own step, outside the city owner's lock. */}
      {open && internalCheck(stay) && ['internal', 'approved', 'rejected'].includes(approval) && (
        <div className="px-4 pb-3">
          <InternalCheck reservation={reservation} stay={stay} approval={approval} />
        </div>
      )}
      {open && (
      <div id={`${fieldId}-body`} inert={locked} className={cn('flex flex-col gap-3 px-4 pb-4', locked && 'opacity-60')}>
      {locked && (
        <p className="flex items-center gap-1.5 text-xs font-semibold text-muted-foreground">
          <Lock className="size-3.5" aria-hidden="true" />
          {t.cityOwnerOnly(stay.owner?.name ?? reservation.assignee?.name ?? t.assigneeNone)}
        </p>
      )}
      <RequestReplies reservation={reservation} stay={stay} negotiation={negotiation} onPatch={onPatch} disabled={!hotel} />

      {STAY_QUOTES_ENABLED && (
        <StayQuotesPanel reservation={reservation} stay={stay} rooms={rooms} nights={nights} secured={secured} onChoose={onChooseQuote} />
      )}

      <div className="grid gap-4 md:grid-cols-[1fr_1.1fr]">
        <div className="flex flex-col gap-3">
          <div className="flex flex-col gap-1">
            <Label htmlFor={`${fieldId}-hotel`} className="text-xs">
              {t.negotiationHotel}
            </Label>
            <OtherCityPicker id={`${fieldId}-hotel-city`} stayCity={stay.city} value={hotelCity} onChange={setChosenCity} />
            <Select
              items={hotelItems}
              value={stay.hotelId ?? 'none'}
              onValueChange={(v) => v && onAssignHotel(v === 'none' ? undefined : (v as string))}
            >
              <SelectTrigger id={`${fieldId}-hotel`} className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="none">{hotelItems[0].label}</SelectItem>
                {[
                  { key: 'fav', label: t.favoriteHotels(favoriteHotels.length), list: favoriteHotels },
                  { key: 'other', label: t.otherHotels(otherHotels.length), list: otherHotels },
                ]
                  .filter((g) => g.list.length > 0)
                  .map((g) => (
                    <SelectGroup key={g.key}>
                      <SelectSeparator />
                      {favoriteHotels.length > 0 && <SelectLabel className="font-semibold text-foreground">{g.label}</SelectLabel>}
                      {g.list.map((h) => (
                        <SelectItem key={h.id} value={h.id}>
                          {hotelItems.find((i) => i.value === h.id)?.label}
                        </SelectItem>
                      ))}
                    </SelectGroup>
                  ))}
              </SelectContent>
            </Select>
            {hotel && banFor(hotel, reservation.groupName) && (
              <p role="alert" className="rounded-md border border-destructive bg-destructive/10 px-2.5 py-1.5 text-[11px] font-semibold text-destructive text-pretty">
                ⛔ {t.banAssigned(banLabel(banFor(hotel, reservation.groupName)!, t.banExceptWord))}
              </p>
            )}
            {hotel && !hotelComplete(hotel) && (
              <p role="alert" className="rounded-md border border-destructive bg-destructive/10 px-2.5 py-1.5 text-[11px] font-semibold text-destructive text-pretty">
                {t.stayHotelIncomplete}
              </p>
            )}
            {hotel && (
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 pt-0.5">
                {hasLocation(hotel) ? (
                  <HotelMapButton hotel={hotel} />
                ) : (
                  <span className="text-[11px] text-muted-foreground">{t.noLocation}</span>
                )}
                <RouteLink from={hotelById(prevHotelId)} to={hotel} label={t.routeFromPrev} />
                <RouteLink from={hotel} to={hotelById(nextHotelId)} label={t.routeToNext} />
              </div>
            )}
            {hotel && hasLocation(hotel) && <HotelMapEmbed hotel={hotel} className="mt-1 h-40" />}
          </div>

          <div className="flex flex-col gap-1.5 rounded-lg bg-muted/50 p-2.5">
            <span className="text-xs font-medium">{t.contacts}</span>
            {hotel?.contacts.length ? (
              <ul className="flex flex-col gap-1.5">
                {hotel.contacts.map((c) => (
                  <li key={c.id} className="flex flex-col gap-0.5 text-xs">
                    <span className="font-medium">{c.name}</span>
                    <span className="flex flex-wrap gap-x-3 gap-y-0.5 text-muted-foreground">
                      {c.email && (
                        <ContactEmail hotel={hotel} email={c.email} className="inline-flex items-center gap-1 hover:text-primary" />
                      )}
                      {c.phone && (
                        <a href={`tel:${c.phone}`} className="inline-flex items-center gap-1 hover:text-primary">
                          <Phone className="size-3" aria-hidden="true" />
                          {c.phone}
                        </a>
                      )}
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <span className="text-xs text-muted-foreground">{t.noContacts}</span>
            )}
          </div>

          {hotel && <HotelTermsPanel hotel={hotel} stay={stay} rooms={rooms} breakfast={reservation.breakfast} terms={negotiation.release} />}

          {hotel ? (
          <section aria-label={t.ratesByType} className="flex flex-col gap-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium">{currencyLabel(t.ratesByType, cur)}</span>
              {!locked && (
                <Button type="button" variant={negotiation.quote ? 'outline' : 'default'} size="sm" className="h-7 px-2 text-xs" onClick={() => setQuoting(true)}>
                  <Receipt aria-hidden="true" />
                  {negotiation.quote ? t.sq.edit : t.sq.open}
                </Button>
              )}
            </div>
            {!negotiation.quote && (
              <p className="rounded-md bg-warning/15 px-2.5 py-1.5 text-[11px] text-warning-foreground text-pretty">
                {t.sq.none} {t.noQuoteYet}
              </p>
            )}
            {approval === 'pending' && (
              <p className="rounded-md bg-warning/15 px-2.5 py-1.5 text-[11px] font-semibold text-warning-foreground">
                {t.confirmPending}
                {confirmDays !== undefined && ` · ${t.confirmBy(formatDate(confirmDeadline(reservation, stay.id)!.date, lang), confirmDays, confirmDeadline(reservation, stay.id)!.auto)}`}
              </p>
            )}
            {approval === 'approved' && (
              <p className="rounded-md bg-success/10 px-2.5 py-1.5 text-[11px] font-semibold text-success">
                ✓{' '}
                {reservation.hotelApprovals?.[stay.id]?.internal
                  ? t.internalApprovedBy(reservation.hotelApprovals[stay.id].byName ?? '')
                  : reservation.hotelApprovals?.[stay.id]?.auto
                    ? t.autoApproved
                    : t.approved}
              </p>
            )}
            {approval === 'rejected' && (
              <p role="alert" className="rounded-md bg-destructive/10 px-2.5 py-1.5 text-[11px] font-semibold text-destructive text-pretty">
                {(reservation.hotelRejections?.[stay.id]?.internal ? t.rejectedInternal : t.rejectedFind)(reservation.hotelRejections?.[stay.id]?.note ?? '')}
              </p>
            )}
            {/* The hotel has not taken the agency's latest rooms yet: the amounts already use them. */}
            {heldRooms && (
              <p role="status" className="rounded-md border border-warning/60 bg-warning/10 px-2.5 py-1.5 text-[11px] font-semibold text-pretty">
                {t.sq.pendingRooms(formatRooms(heldRooms), formatRooms(rooms))}
              </p>
            )}
            <div className="grid grid-cols-3 gap-2">
              {ROOM_TYPES.map(({ key, label }) => {
                const count = rooms[key]
                const rate = rateFor(key)
                return (
                  <div key={key} className={cn('flex flex-col gap-0.5 rounded-md border px-2 py-1.5', count === 0 && 'opacity-50')}>
                    <span className="flex justify-between text-[11px]">
                      {label}
                      <span className="font-mono text-muted-foreground">
                        {count}
                        {t.roomsSuffix}
                      </span>
                    </span>
                    <span className={cn('font-mono text-sm', suspiciousRate(key) && 'font-semibold text-destructive')}>{rate != null ? <Money amount={rate} currency={cur} lang={lang} /> : '—'}</span>
                    {negotiation.ratesSource === 'candidate' && rate != null ? (
                      <span className="text-[10px] font-medium text-primary">{t.cq.fromCandidate}</span>
                    ) : hotelRates[key] != null && rate != null && (
                      <span className={cn('text-[10px]', isDefault(key) ? 'text-muted-foreground' : 'font-medium text-primary')}>
                        {isDefault(key) ? t.rateDefault : `${t.rateEdited} · ${formatMoney(hotelRates[key]!, cur, lang)}`}
                      </span>
                    )}
                    {suspiciousRate(key) && (
                      <span role="alert" className="text-[10px] font-semibold text-destructive">
                        {currencyLabel(t.rateTooLow, cur)}
                      </span>
                    )}
                  </div>
                )
              })}
            </div>
            {negotiation.quote && (
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px]">
                <span className="font-semibold">{t.sq.depositShort(negotiation.deposit ?? 0)}</span>
                <EvidenceLinks files={recordFiles(negotiation.quote)} label={t.sq.viewMail} icon={FileCheck2} />
                {negotiation.quote.mailUrl && (
                  <a href={negotiation.quote.mailUrl} target="_blank" rel="noopener noreferrer" className="font-medium text-primary hover:underline">
                    {t.rtOpenMail}
                  </a>
                )}
                <span className="text-muted-foreground">{t.sq.by(negotiation.quote.at.slice(0, 10), negotiation.quote.byName)}</span>
              </div>
            )}
            <div className="flex items-center justify-between rounded-md bg-muted/50 px-2.5 py-1.5 text-xs">
              <span className="font-medium">{t.estimate}</span>
              <span className="font-mono tabular-nums">
                {anySuspicious ? (
                  <span className="font-sans font-semibold text-destructive">{t.estimateNeedsRates}</span>
                ) : estimate ? (
                  <>
                    <span className="text-muted-foreground">
                      {formatMoney(perNight, cur, lang)} × {nights}
                      {t.nightsUnit}
                      {bill?.foc && ` − ${(bill.foc.place ? t.sq.focBedLine(bill.foc.rooms) : t.sq.focLine(bill.foc.rooms, t.rtRoom[bill.foc.type]))} ${formatMoney(bill.foc.amount, cur, lang)}`}
                      {bill?.vatAdded && ` + ${t.sq.vatLine(bill.vatAdded.percent)} ${formatMoney(bill.vatAdded.amount, cur, lang)}`} ={' '}
                    </span>
                    <Money amount={estimate} currency={cur} lang={lang} className="font-semibold" />
                  </>
                ) : (
                  '—'
                )}
              </span>
            </div>
            {blocking && (
              <StayQuoteDialog
                reservation={reservation}
                stay={stay}
                hotel={hotel}
                notice={t.sq.blockNotice}
                blockFiles={recordFiles(blocking.checks?.optionHeld)}
                saveLabel={t.sq.saveBlock}
                onSave={(patch) => {
                  onPatch({ ...blocking, ...patch }, true)
                  toast.success(t.sq.saved)
                }}
                onClose={() => setBlocking(null)}
              />
            )}
            {quoting && (
              <StayQuoteDialog
                reservation={reservation}
                stay={stay}
                hotel={hotel}
                onSave={(patch) => {
                  onPatch(patch)
                  toast.success(t.sq.saved)
                }}
                onClose={() => setQuoting(false)}
              />
            )}
          </section>
          ) : (
            <p className="rounded-md bg-muted/50 px-2.5 py-1.5 text-[11px] text-muted-foreground">{t.ratesAfterHotel}</p>
          )}
        </div>

        <div className="flex flex-col gap-3">
          {breaksText && (
            <p role="alert" className="rounded-md border border-destructive/50 bg-destructive/10 px-2.5 py-1.5 text-xs font-medium text-destructive">
              {breaksText}
            </p>
          )}
          {priceText && (
            <p role="note" className="rounded-md border border-warning/60 bg-warning/10 px-2.5 py-1.5 text-xs font-medium">
              {priceText}
            </p>
          )}
          {hotel && negotiation.quote && !secured && (
            // The quote alone does not reach the agency: until the block is ticked it reads "(negotiating)".
            <p role="status" className="rounded-md border border-warning/60 bg-warning/15 px-2.5 py-1.5 text-xs font-medium text-warning-foreground">
              {t.quoteNotBlocked}
            </p>
          )}
          <fieldset className="flex flex-col gap-1.5">
            <legend className="sr-only">{t.stayNegotiation}</legend>
            {NEGOTIATION_STEPS.map((step, i) => {
              const checked = negotiation.steps.includes(step)
              return (
                <CheckItem
                  key={step}
                  index={i + 1}
                  label={`${NEGOTIATION_STEP_LABELS[step][lang]}${OPTIONAL_STEPS.includes(step) ? ` (${t.optional})` : ''}`}
                  checked={checked}
                  record={negotiation.checks?.[step]}
                  evidenceHint={EVIDENCE_STEP_HINTS[step]?.[lang]}
                  multiple={step !== 'invoiceReceived'}
                  // The agency was asked to confirm this hotel: releasing needs a reason it will read.
                  onUncheck={step === 'optionHeld' && hotel && negotiation.quote ? () => setReleasing(true) : undefined}
                  disabled={
                    // Quote requests go out to many hotels before one is chosen; every later step is that hotel's.
                    (!hotel && step !== 'quoteRequested') ||
                    (step === 'invoiceReceived' && !checked && approval !== 'approved') ||
                    (step === 'optionHeld' && !checked && Boolean(breaksText))
                  }
                  disabledHint={!hotel ? (i === 1 ? t.selectHotelFirst : undefined) : step === 'invoiceReceived' ? (internalCheck(stay) ? t.confirmFirstInternal : t.confirmFirst) : undefined}
                  onChange={(on, record) => {
                    const patch = {
                      steps: toggle<NegotiationStep>(negotiation.steps, step, on),
                      checks: withRecord(negotiation.checks, step, on ? record : undefined),
                    }
                    // Securing the block asks the agency to confirm: without this booking's quote (rates, deposit,
                    // the hotel's email) it has nothing to decide on, so both are saved together.
                    if (step === 'optionHeld' && on && breaksText) return void toast.error(breaksText, { duration: 12000 })
                    // Step 4 always goes through the quote: the email just attached is what the agency sees.
                    if (step === 'optionHeld' && on) setBlocking(patch)
                    // The invoice counts only once its total is checked against the system.
                    else if (step === 'invoiceReceived' && on && record) setInvoicing(record)
                    else onPatch(patch, true)
                  }}
                />
              )
            })}
          </fieldset>

          {hotel && negotiation.steps.includes('invoiceReceived') && negotiation.checks?.invoiceReceived && (
            <InvoiceCheckLine
              record={negotiation.checks.invoiceReceived}
              versions={invoiceVersions(negotiation)}
              city={stay.city}
              currency={cur}
              onEdit={() => setInvoicing(negotiation.checks!.invoiceReceived!)}
              onNew={(record) => {
                setInvoicingNew(true)
                setInvoicing(record)
              }}
            />
          )}
          {invoicing && hotel && (
            <InvoiceCheckDialog
              reservation={reservation}
              stay={stay}
              hotel={hotel}
              initial={invoicing.invoice}
              files={recordFiles(invoicing)}
              onClose={() => {
                setInvoicing(null)
                setInvoicingNew(false)
              }}
              onSave={(invoice) => {
                const previous = negotiation.steps.includes('invoiceReceived') ? negotiation.checks?.invoiceReceived : undefined
                onPatch(
                  {
                    steps: toggle<NegotiationStep>(negotiation.steps, 'invoiceReceived', true),
                    checks: withRecord(negotiation.checks, 'invoiceReceived', { ...invoicing, invoice }),
                    ...(invoicingNew && previous ? { invoiceHistory: [...(negotiation.invoiceHistory ?? []), previous] } : {}),
                  },
                  true,
                )
                setInvoicing(null)
                setInvoicingNew(false)
                toast.success(t.ic.saved)
              }}
            />
          )}

          {/* Once the hotel is confirmed, its invoice is asked for: without the city tax, to the agency's details. */}
          {hotel && approval === 'approved' && !negotiation.steps.includes('invoiceReceived') && (
            <InvoiceRequestButton reservation={reservation} stay={stay} hotel={hotel} />
          )}

          {releasing && hotel && (
            <Dialog open onOpenChange={(o) => !o && setReleasing(false)}>
              <DialogContent className="sm:max-w-md">
                <DialogHeader>
                  <DialogTitle className="flex items-center gap-2 text-destructive">
                    <LockOpen className="size-5" aria-hidden="true" />
                    {t.releaseTitle}
                  </DialogTitle>
                  <DialogDescription>{internalCheck(stay) ? t.internalReleaseDesc(hotel.nameEs) : t.releaseDesc(hotel.nameEs)}</DialogDescription>
                </DialogHeader>
                {negotiation.confirmBy && (
                  <p role="alert" className="rounded-md border border-destructive/50 bg-destructive/10 px-2.5 py-1.5 text-xs font-semibold text-destructive">
                    {t.releaseWarnDue(formatDate(negotiation.confirmBy, lang))}
                  </p>
                )}
                <Label htmlFor={`${fieldId}-release`} className="text-xs">
                  {internalCheck(stay) ? t.internalReleaseReason : t.releaseReason}
                </Label>
                <Textarea
                  id={`${fieldId}-release`}
                  value={releaseReason}
                  placeholder={t.releaseReasonPlaceholder}
                  onChange={(e) => setReleaseReason(e.target.value)}
                  className="min-h-20 text-sm"
                />
                <HotelCancelMail reservation={reservation} hotel={hotel} stays={[stay]} />
                <div className="flex justify-end gap-2">
                  <Button variant="outline" onClick={() => setReleasing(false)}>
                    {t.cancel}
                  </Button>
                  <Button
                    variant="destructive"
                    disabled={releaseReason.trim().length < 3 || releaseBusy}
                    onClick={async () => {
                      setReleaseBusy(true)
                      const ok = await releaseBlock(reservation.id, stay.id, releaseReason.trim())
                      setReleaseBusy(false)
                      if (!ok) return
                      toast.success(internalCheck(stay) ? t.internalReleaseDone : t.releaseDone, { duration: 8000 })
                      setReleasing(false)
                      setReleaseReason('')
                    }}
                  >
                    {t.releaseConfirm}
                  </Button>
                </div>
              </DialogContent>
            </Dialog>
          )}

          {/* Moroccan hotels are not shown to the agency: nothing of them is shared. */}
          {hotel && !internalCheck(stay) && (
            <ClientProofPanel reservation={reservation} stayId={stay.id} negotiation={negotiation} />
          )}

          <div className="flex flex-col gap-1">
            <Label htmlFor={`${fieldId}-memo`} className="text-xs">
              {t.memo}
            </Label>
            <DraftTextarea
              id={`${fieldId}-memo`}
              value={negotiation.note ?? ''}
              placeholder={t.memoPlaceholder}
              onCommit={(note) => onPatch({ note })}
              className="min-h-20 text-xs"
            />
          </div>
        </div>
      </div>
      </div>
      )}
    </li>
  )
}

/** Under step 5: the invoice's total against the system's, or a warning that it was never checked. */
function InvoiceCheckLine({
  record,
  versions,
  city,
  currency,
  onEdit,
  onNew,
}: {
  record: CheckRecord
  versions: CheckRecord[]
  city: string
  currency: Currency
  onEdit: () => void
  /** The hotel sent another invoice: uploaded, it is checked like the first. */
  onNew: (record: CheckRecord) => void
}) {
  const { t, lang, profile } = useApp()
  const money = useMoneyText()
  const fileRef = useRef<HTMLInputElement>(null)
  const [uploading, setUploading] = useState(false)
  const check = record.invoice
  async function upload(files: File[]) {
    if (!files.length) return
    const bad = files.map((f) => validateAttachment(f, 'evidence')).find(Boolean)
    if (bad) return void toast.error(bad === 'type' ? t.evidenceFileError : t.errFileSize)
    setUploading(true)
    try {
      const saved = await Promise.all(files.slice(0, MAX_CAPTURES).map((f) => uploadAttachment(f, 'evidence')))
      const by = staffRef(profile)
      onNew({ at: new Date().toISOString(), byId: by.id, byName: by.name, ...splitFiles(saved) })
    } catch {
      toast.error(t.uploadFailed)
    } finally {
      setUploading(false)
    }
  }
  return (
    <div className="flex flex-col gap-1.5">
      <div
        className={cn(
          'flex flex-wrap items-center gap-x-2 gap-y-1 rounded-md border px-2.5 py-1.5 text-[11px]',
          !check || check.mismatch ? 'border-destructive/50 bg-destructive/10' : 'border-success/40 bg-success/10',
        )}
      >
        {check ? (
          <span className="font-mono font-medium">
            {t.ic.shown(money(check.total, currency, lang), check.expected != null ? money(check.expected, currency, lang) : '—')}
          </span>
        ) : (
          <span className="font-medium text-destructive">{t.ic.title}</span>
        )}
        {check?.mismatch && <span className="font-medium text-destructive">{t.ic.accepted(check.mismatch.byName, check.mismatch.reason)}</span>}
        {check?.note && <span className="basis-full whitespace-pre-wrap text-muted-foreground">{t.ic.noteShown(check.note)}</span>}
        <Button type="button" variant="outline" size="xs" onClick={onEdit}>
          {t.ic.edit}
        </Button>
      </div>
      <div className="flex flex-wrap items-center gap-2 text-[11px]">
        <InvoiceVersionLinks versions={versions} city={city} />
        <Button type="button" variant="outline" size="xs" disabled={uploading} onClick={() => fileRef.current?.click()}>
          <Receipt aria-hidden="true" />
          {uploading ? t.uploading : t.invoiceAddNew}
        </Button>
        <input
          ref={fileRef}
          type="file"
          accept=".pdf,.png,.jpg,.jpeg,.webp,.doc,.docx,.xlsx"
          multiple
          className="sr-only"
          tabIndex={-1}
          aria-hidden="true"
          onChange={(e) => {
            const picked = [...(e.target.files ?? [])]
            e.target.value = ''
            void upload(picked)
          }}
        />
      </div>
      <p className="text-[10px] text-muted-foreground">{t.invoiceAddedHint}</p>
    </div>
  )
}
