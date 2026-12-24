'use client'

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { toast } from 'sonner'
import useSWR from 'swr'
import { getStays, nightsBetween, snapshotOf, totalRooms } from './format'
import { dictionaries, type Dict } from './i18n'
import { DEFAULT_LANG, readSavedLang, saveLang } from './lang'
import { editableView, needsApproval, pendingProposal, pickProposal, sameRooms } from './proposal'
import { buildRoomUpdate } from './room-change'
import type { AppNotification } from './notifications'
import { createClient } from './supabase/client'
import { guardedFetch } from './preview-guard'
import type { Agency, AgencyBillingFields, AttachedFile, CommissionSettlement, Hotel, Lang, Reservation, Revision, Role } from './types'

export const settlementKey = (agencyId: string, month: string) => `${agencyId}:${month}`

export type NewReservationInput = Omit<
  Reservation,
  | 'id'
  | 'status'
  | 'paid'
  | 'createdAt'
  | 'agencyId'
  | 'revisions'
  | 'negotiation'
  | 'groupChecks'
  | 'conditionChecks'
  | 'assignee'
  | 'assigneeHistory'
>

export interface Profile {
  id: string
  email: string
  fullName: string | null
  company: string | null
  role: Role
  agencyId: string | null
  /** An agency member chosen by an admin as finance (재경): hotel invoices, payments and credit. */
  finance?: boolean
  /** The agency's booking team (예약팀): told about every booking; other members only about their own groups. */
  bookingTeam?: boolean
}

interface AppContextValue {
  lang: Lang
  setLang: (lang: Lang) => void
  role: Role
  profile: Profile
  signOut: () => Promise<void>
  t: Dict
  currentAgencyId: string
  agencies: Agency[]
  agencyName: (id: string) => string
  reservations: Reservation[]
  hotels: Hotel[]
  loading: boolean
  hotelById: (id?: string) => Hotel | undefined
  feeRateFor: (reservation: Reservation) => number
  feeFor: (reservation: Reservation) => number
  addReservation: (input: NewReservationInput) => Promise<Reservation | null>
  updateReservation: (id: string, patch: Partial<Reservation>) => void
  /**
   * Agency edit of a booking. `direct` (e.g. the order sheet's schedule and file) is saved at once in the
   * same write, whatever path the edit takes.
   */
  editReservation: (id: string, input: NewReservationInput, direct?: Partial<Reservation>) => boolean
  acknowledgeRevisions: (id: string) => void
  saveHotel: (hotel: Hotel) => void
  setHotelFeeRate: (hotelId: string, rate: number) => void
  settlements: Record<string, CommissionSettlement>
  commissionFor: (agencyId: string, month: string) => number
  reportCommissionPaid: (agencyId: string, month: string, reported: boolean) => void
  confirmCommissionReceived: (agencyId: string, month: string) => void
  members: Profile[]
  updateMember: (id: string, patch: { agencyId?: string | null; role?: Role; finance?: boolean; bookingTeam?: boolean }) => Promise<boolean>
  deleteMember: (id: string) => Promise<boolean>
  /** Admin only. Returns null on success or an error code ('notCancelled' | 'inUse:<ids>' | 'confirm' | 'failed'). */
  deleteReservation: (id: string, confirm: string) => Promise<string | null>
  deleteHotel: (id: string, confirm: string) => Promise<string | null>
  restoreDeleted: (recordId: number) => Promise<boolean>
  createAgency: (nameKo: string, nameEs: string) => Promise<Agency | null>
  /** Agency: answer a shared hotel confirmation email ('issue' needs a note). */
  ackHotelProof: (reservationId: string, stayId: string, status: 'ok' | 'issue', note?: string) => Promise<boolean>
  /** Agency: approve booked hotels (name, category and rates) of a reservation. */
  approveHotels: (reservationId: string, stayIds: string[]) => Promise<boolean>
  rejectHotel: (reservationId: string, stayId: string, note: string) => Promise<boolean>
  /** A message in the hotel chat (agency or operations); the other side is notified. */
  postHotelTalk: (reservationId: string, stayId: string | undefined, text: string, files?: AttachedFile[]) => Promise<boolean>
  /** Operations: release a rejected hotel's block so the agency sees "(negotiating)" while a new one is found. */
  reopenRejectedHotel: (reservationId: string, stayId: string, text?: string) => Promise<boolean>
  /** The manager's check of a Moroccan hotel: confirm it (ok) or turn it down with a reason. */
  checkInternalHotel: (reservationId: string, stayId: string, ok: boolean, note?: string) => Promise<boolean>
  /** Operations: release a block the agency was asked to confirm, with a reason (chat + agency notified). */
  releaseBlock: (reservationId: string, stayId: string, reason: string) => Promise<boolean>
  /** The agency's person in charge of the group (a member of that agency), or null to clear it. */
  setAgencyContact: (reservationId: string, memberId: string | null) => Promise<boolean>
  answerRequest: (
    reservationId: string,
    stayId: string,
    key: string,
    forSig: string,
    status: 'ok' | 'retry',
    note?: string,
  ) => Promise<boolean>
  /** Agency: send its billing details for operations to check. */
  submitAgencyBilling: (fields: AgencyBillingFields) => Promise<boolean>
  /** Operations: accept the agency's details or send them back with a reason. */
  reviewAgencyBilling: (agencyId: string, approve: boolean, note?: string) => Promise<boolean>
  notifications: AppNotification[]
  /** Marks the given notifications read (all when omitted). */
  markNotificationsRead: (ids?: number[]) => void
  /** Undo a mistaken "확인": these notifications are unread (and show in the popups) again. */
  markNotificationsUnread: (ids: number[]) => void
}

export interface DeletedRecord {
  id: number
  kind: 'reservation' | 'hotel'
  recordId: string
  label: string | null
  deletedAt: string
  deletedByEmail: string | null
}

export async function fetchDeletedRecords(kind: DeletedRecord['kind']): Promise<DeletedRecord[]> {
  const { data, error } = await createClient()
    .from('deleted_records')
    .select('id, kind, record_id, label, deleted_at, deleted_by_email')
    .eq('kind', kind)
    .is('restored_at', null)
    .order('deleted_at', { ascending: false })
    .limit(100)
  if (error) throw error
  return data.map((d) => ({
    id: d.id,
    kind: d.kind,
    recordId: d.record_id,
    label: d.label,
    deletedAt: d.deleted_at,
    deletedByEmail: d.deleted_by_email,
  }))
}

function deleteErrorCode(message: string) {
  if (message.includes('cancel the reservation')) return 'notCancelled'
  const inUse = message.match(/hotel in use: (.+)/)
  if (inUse) return `inUse:${inUse[1]}`
  if (message.includes('confirmation')) return 'confirm'
  return 'failed'
}

export const DEFAULT_FEE_RATE = 3
export const FEE_RATES = [2, 2.5, 3, 3.5, 4, 4.5, 5]

const AppContext = createContext<AppContextValue | null>(null)

const supabase = () => createClient()

interface AgencyRow {
  id: string
  name_ko: string
  name_es: string
  billing?: Agency['billing'] | null
  billing_pending?: Agency['billingPending'] | null
  billing_log?: Agency['billingLog'] | null
  finance_email?: string | null
}

const agencyFromRow = (a: AgencyRow): Agency => ({
  id: a.id,
  nameKo: a.name_ko,
  nameEs: a.name_es,
  billing: a.billing ?? undefined,
  billingPending: a.billing_pending ?? undefined,
  billingLog: a.billing_log ?? [],
  financeEmail: a.finance_email ?? undefined,
})

async function fetchAgencies(): Promise<Agency[]> {
  const { data, error } = await supabase()
    .from('agencies')
    .select('id, name_ko, name_es, billing, billing_pending, billing_log, finance_email')
    .order('name_ko')
  if (error) throw error
  return data.map(agencyFromRow)
}

async function fetchHotels(): Promise<Hotel[]> {
  // visible_hotels() returns everything to operations; to an agency it leaves out our internal notes,
  // the bank-change history and the commission of hotels the agency has not booked.
  const { data, error } = await supabase().rpc('visible_hotels')
  if (error) throw error
  return (data as { id: string; data: Hotel; version: number }[]).map((row) => ({ ...row.data, id: row.id, rowVersion: row.version }))
}

async function fetchReservations(): Promise<Reservation[]> {
  // visible_reservations() returns everything to operations; to an agency it leaves out what Moroccan hotels cost.
  const { data, error } = await supabase().rpc('visible_reservations')
  if (error) throw error
  return (data as { id: string; agency_id: string; status: Reservation['status']; data: Reservation; version: number }[])
    .map((row) => ({
      ...(row.data as Reservation),
      id: row.id,
      agencyId: row.agency_id,
      status: row.status,
      rowVersion: row.version,
    }))
    .sort((a, b) => (b.createdAt ?? '').localeCompare(a.createdAt ?? '') || b.id.localeCompare(a.id))
}

async function fetchSettlements(): Promise<Record<string, CommissionSettlement>> {
  const { data, error } = await supabase()
    .from('commission_settlements')
    .select('agency_id, month, reported_at, received_at, received_amount, receipt_no')
  if (error) throw error
  return Object.fromEntries(
    data.map((s) => [
      settlementKey(s.agency_id, s.month),
      {
        agencyId: s.agency_id,
        month: s.month,
        reportedAt: s.reported_at ?? undefined,
        receivedAt: s.received_at ?? undefined,
        receivedAmount: s.received_amount == null ? undefined : Number(s.received_amount),
        receiptNo: s.receipt_no ?? undefined,
      },
    ]),
  )
}

async function fetchMembers(): Promise<Profile[]> {
  const { data, error } = await supabase()
    .from('profiles')
    .select('id, email, full_name, company, role, agency_id, finance, booking_team')
    .order('created_at', { ascending: false })
  if (error) throw error
  return data.map((p) => ({
    id: p.id,
    email: p.email,
    fullName: p.full_name,
    company: p.company,
    role: p.role,
    agencyId: p.agency_id,
    finance: Boolean(p.finance),
    bookingTeam: Boolean(p.booking_team),
  }))
}

async function fetchNotifications(): Promise<AppNotification[]> {
  const { data, error } = await supabase()
    .from('notifications')
    .select('id, reservation_id, kind, detail, created_at, read_at')
    .order('created_at', { ascending: false })
    .limit(50)
  if (error) throw error
  return data.map((n) => ({
    id: n.id,
    reservationId: n.reservation_id,
    kind: n.kind,
    detail: n.detail ?? {},
    createdAt: n.created_at,
    readAt: n.read_at,
  }))
}

/** Asks the app server to email out new notifications (it does nothing when email is not set up). */
let emailTimer: ReturnType<typeof setTimeout> | undefined
export function requestNotificationEmails() {
  if (typeof window === 'undefined') return
  clearTimeout(emailTimer)
  emailTimer = setTimeout(() => {
    guardedFetch('/api/notifications/email', { method: 'POST' }).catch(() => {})
  }, 1500)
}

/** Thrown inside a save when somebody else saved the same record first. */
class EditConflict extends Error {}

/**
 * Saves one row only if it still has the version this screen loaded. Saves of the same row run one after
 * another, each on top of the version the previous one produced; after a failed save the ones queued
 * behind it are dropped (they were built on the change that did not go through).
 * Resolves to the new version, or null when nothing was saved.
 */
function versionedSaver(table: 'reservations' | 'hotels') {
  const chains = new Map<string, Promise<number | null>>()
  /**
   * Runs `task` after the saves of this row already queued on this screen. It gets the version to build on
   * (null when unknown, or when the save before it failed: `afterFailure`) and resolves to the new version.
   */
  const enqueue = (
    id: string,
    baseVersion: number | undefined,
    task: (base: number | null, afterFailure: boolean) => Promise<number | null>,
  ) => {
    const previous = chains.get(id)
    const run = (previous ?? Promise.resolve(baseVersion ?? null)).then((base) => task(base, Boolean(previous) && base === null))
    const settled = run.catch(() => null)
    chains.set(id, settled)
    settled.then(() => {
      if (chains.get(id) === settled) chains.delete(id)
    })
    return run
  }
  const save = (id: string, baseVersion: number | undefined, data: object, extra: Record<string, unknown> = {}) =>
    enqueue(id, baseVersion, async (base, afterFailure) => {
      if (base === null) {
        // Nothing to compare against (first save after an older screen version) or the save before failed.
        if (afterFailure) return null
        const { data: rows, error } = await supabase().from(table).update({ data, ...extra }).eq('id', id).select('version')
        if (error) throw error
        return rows?.[0]?.version ?? null
      }
      const { data: rows, error } = await supabase()
        .from(table)
        .update({ data, ...extra })
        .eq('id', id)
        .eq('version', base)
        .select('version')
      if (error) throw error
      if (!rows?.length) throw new EditConflict()
      return rows[0].version as number
    })
  return Object.assign(save, {
    enqueue,
    /** A save of this row is still on its way: what the screen shows is newer than the database. */
    pending: (id: string) => chains.has(id),
  })
}

const saveReservationRow = versionedSaver('reservations')
const saveHotelRow = versionedSaver('hotels')

function withoutVersion<T extends { rowVersion?: number }>(record: T): Omit<T, 'rowVersion'> {
  const { rowVersion: _, ...rest } = record
  return rest
}

const EMPTY_NOTIFICATIONS: AppNotification[] = []
const EMPTY_RESERVATIONS: Reservation[] = []
const EMPTY_HOTELS: Hotel[] = []
export const URGENT_TOAST_ID = 'urgent-requests'

const EMPTY_AGENCIES: Agency[] = []
const EMPTY_MEMBERS: Profile[] = []
const EMPTY_SETTLEMENTS: Record<string, CommissionSettlement> = {}

export function AppProvider({ profile, children }: { profile: Profile; children: React.ReactNode }) {
  const [lang, setLangState] = useState<Lang>(DEFAULT_LANG)
  const t = dictionaries[lang]
  // Each person keeps the language they chose on this browser.
  useEffect(() => {
    const saved = readSavedLang()
    if (saved) setLangState(saved)
  }, [])
  const setLang = useCallback((next: Lang) => {
    // Open pop-ups were written in the old language: close them. The urgent-request pop-up
    // stays and is rewritten in the new language by its owner (same id).
    toast.getToasts().forEach((open) => {
      if (open.id !== URGENT_TOAST_ID) toast.dismiss(open.id)
    })
    setLangState(next)
    saveLang(next)
  }, [])
  const role = profile.role
  const isAdmin = role === 'admin'

  // A refresh that started before one of this screen's saves finished brings the row as it was: keep the
  // newer copy on screen (and its version), or the next save would be refused as someone else's edit.
  const localReservations = useRef<Reservation[]>(EMPTY_RESERVATIONS)
  const fetchFreshReservations = useCallback(async () => {
    const rows = await fetchReservations()
    const local = new Map(localReservations.current.map((r) => [r.id, r]))
    return rows.map((row) => {
      const mine = local.get(row.id)
      if (!mine) return row
      return saveReservationRow.pending(row.id) || (mine.rowVersion ?? -1) > (row.rowVersion ?? -1) ? mine : row
    })
  }, [])
  const { data: agencies = EMPTY_AGENCIES, mutate: mutateAgencies } = useSWR('agencies', fetchAgencies)
  const { data: hotels = EMPTY_HOTELS, mutate: mutateHotels, isLoading: hotelsLoading } = useSWR('hotels', fetchHotels)
  const {
    data: reservations = EMPTY_RESERVATIONS,
    mutate: mutateReservations,
    isLoading: reservationsLoading,
  } = useSWR('reservations', fetchFreshReservations, {
    // Operations poll so cancel requests and agency edits show up without a reload; agencies so a hotel
    // waiting for their confirmation pops up (components/client/approval-popup.tsx).
    refreshInterval: role ? (role === 'client' ? 60_000 : 30_000) : 0,
    // Also while the tab is behind another window: the popups and Windows notifications depend on it.
    refreshWhenHidden: true,
  })
  const { data: settlements = EMPTY_SETTLEMENTS, mutate: mutateSettlements } = useSWR('settlements', fetchSettlements)
  const { data: members = EMPTY_MEMBERS, mutate: mutateMembers } = useSWR(isAdmin ? 'members' : null, fetchMembers)
  const { data: notifications = EMPTY_NOTIFICATIONS, mutate: mutateNotifications } = useSWR(
    'notifications',
    fetchNotifications,
    { refreshInterval: 30_000, refreshWhenHidden: true },
  )

  const reservationsRef = useRef(reservations)
  reservationsRef.current = reservations
  localReservations.current = reservations
  const tRef = useRef(t)
  tRef.current = t

  useEffect(() => {
    document.documentElement.lang = lang
  }, [lang])

  const failed = useCallback((error: unknown) => {
    const t = tRef.current
    if (error instanceof EditConflict) {
      toast.error(t.editConflict, { description: t.editConflictDesc, duration: 12000 })
      return
    }
    console.error('[v0] Supabase write failed:', error)
    const message = (error as { message?: string } | null)?.message ?? ''
    const blocked = message.match(/confirm_blocked:(.*)/)
    if (blocked) {
      // The database refused a final confirmation: say exactly why.
      const label: Record<string, string> = {
        not_assignee: t.cbNotAssignee,
        no_hotel: t.cbNoHotel,
        hotel_incomplete: t.cbHotelIncomplete,
        no_block_proof: t.cbNoBlockProof,
        no_invoice: t.cbNoInvoice,
        agency_not_checked: t.cbAgencyNotChecked,
        hotel_not_confirmed: t.cbHotelNotConfirmed,
        pending_change: t.cbPendingChange,
        open_room_change: t.cbOpenRoomChange,
        open_cancel_request: t.cbOpenCancel,
        open_request: t.cbOpenRequest,
      }
      const reasons = [
        ...new Set(
          blocked[1].split('|').map((code) => {
            const [key, detail] = code.split(':')
            return key === 'hotel_incomplete' && detail ? `${label[key]}: ${detail}` : label[key] ?? key
          }),
        ),
      ]
      toast.error(t.confirmBlockedServer, { description: reasons.join(' · '), duration: 12000 })
      return
    }
    if (message.includes('talk_files_invalid')) {
      toast.error(t.talkFilesInvalid)
      return
    }
    if (message.includes('agency_contact_not_member')) {
      toast.error(t.agencyContactNotMember)
      return
    }
    if (message.includes('block_release_needs_reason')) {
      toast.error(t.blockReleaseNeedsReason, { duration: 12000 })
      return
    }
    if (message.includes('hotel not booked yet')) {
      // The agency answered a hotel whose block operations had just released.
      toast.error(t.unblockedMeanwhile, { duration: 12000 })
      return
    }
    if (message.includes('special_condition:')) {
      // The database refused to secure a hotel that leaves a 5★ / Parador condition impossible.
      toast.error(t.condServerRefused, { duration: 12000 })
      return
    }
    if (message.includes('hotel_price_terms_required')) {
      toast.error(t.priceTermsServerRefused, { duration: 12000 })
      return
    }
    if (message.includes('invoice_total_required') || message.includes('invoice_mismatch_admin')) {
      toast.error(t.invoiceServerRefused, { duration: 12000 })
      return
    }
    if (message.includes('release_terms_required')) {
      toast.error(t.releaseTermsRequired, { duration: 12000 })
      return
    }
    const rule = message.match(/room_rule:(\w+)/)
    if (rule) {
      // The database refused a room change that breaks the block rule.
      toast.error(rule[1] === 'status_twins' ? t.ruleStatusTwins : t.ruleReduceTooEarlyShort, { duration: 12000 })
      return
    }
    toast.error(t.saveFailed)
  }, [])

  const signOut = useCallback(async () => {
    await supabase().auth.signOut()
    window.location.href = '/auth/login'
  }, [])

  const agencyName = useCallback(
    (id: string) => {
      const agency = agencies.find((a) => a.id === id)
      if (!agency) return id
      return lang === 'ko' ? agency.nameKo : agency.nameEs
    },
    [agencies, lang],
  )

  const hotelById = useCallback((id?: string) => hotels.find((h) => h.id === id), [hotels])

  const feeRateFor = useCallback(
    (reservation: Reservation) => hotelById(reservation.hotelId)?.feeRate ?? DEFAULT_FEE_RATE,
    [hotelById],
  )

  const feeFor = useCallback(
    (reservation: Reservation) =>
      getStays(reservation).reduce(
        (sum, stay) =>
          sum +
          totalRooms(reservation.rooms) *
            nightsBetween(stay.checkIn, stay.checkOut) *
            (hotelById(stay.hotelId)?.feeRate ?? DEFAULT_FEE_RATE),
        0,
      ),
    [hotelById],
  )

  const persistReservation = useCallback(
    (id: string, transform: (current: Reservation) => Reservation) => {
      const current = reservationsRef.current.find((r) => r.id === id)
      if (!current) return false
      const next = transform(current)
      const updated = reservationsRef.current.map((r) => (r.id === id ? next : r))
      reservationsRef.current = updated
      mutateReservations(updated, { revalidate: false })
      saveReservationRow(id, current.rowVersion, withoutVersion(next)).then(
        (version) => {
          if (version === null) return
          // Keep the new version on whatever this row looks like now (more edits may have been made meanwhile).
          const synced = reservationsRef.current.map((r) => (r.id === id ? { ...r, rowVersion: version } : r))
          reservationsRef.current = synced
          mutateReservations(synced, { revalidate: false })
          requestNotificationEmails()
        },
        (error) => {
          failed(error)
          // Reload once the failed save has left the queue, so the database copy replaces this screen's.
          setTimeout(() => {
            localReservations.current = localReservations.current.filter((r) => r.id !== id)
            mutateReservations()
          }, 0)
        },
      )
      return true
    },
    [mutateReservations, failed],
  )

  const addReservation = useCallback(
    async (input: NewReservationInput) => {
      const { data, error } = await supabase().rpc('create_reservation', { payload: input })
      if (error || !data) {
        failed(error)
        return null
      }
      const created = { ...(data as Reservation), rowVersion: 0 }
      const updated = [created, ...reservationsRef.current]
      reservationsRef.current = updated
      mutateReservations(updated, { revalidate: false })
      requestNotificationEmails()
      return created
    },
    [mutateReservations, failed],
  )

  const ackHotelProof = useCallback(
    async (reservationId: string, stayId: string, status: 'ok' | 'issue', note?: string) => {
      const { data, error } = await supabase().rpc('ack_hotel_proof', {
        p_reservation: reservationId,
        p_stay: stayId,
        p_status: status,
        p_note: note ?? null,
      })
      if (error || !data) {
        failed(error)
        return false
      }
      const saved = data as Reservation
      const updated = reservationsRef.current.map((r) => (r.id === reservationId ? { ...r, ...saved } : r))
      reservationsRef.current = updated
      mutateReservations(updated, { revalidate: false })
      requestNotificationEmails()
      return true
    },
    [mutateReservations, failed],
  )

  const approveHotels = useCallback(
    async (reservationId: string, stayIds: string[]) => {
      const { data, error } = await supabase().rpc('approve_hotels', { p_reservation: reservationId, p_stays: stayIds })
      if (error || !data) {
        failed(error)
        return false
      }
      const saved = data as Reservation
      const updated = reservationsRef.current.map((r) => (r.id === reservationId ? { ...r, ...saved } : r))
      reservationsRef.current = updated
      mutateReservations(updated, { revalidate: false })
      requestNotificationEmails()
      return true
    },
    [mutateReservations, failed],
  )

  const rejectHotel = useCallback(
    async (reservationId: string, stayId: string, note: string) => {
      const { data, error } = await supabase().rpc('reject_hotel', { p_reservation: reservationId, p_stay: stayId, p_note: note })
      if (error || !data) {
        failed(error)
        return false
      }
      const saved = data as Reservation
      const updated = reservationsRef.current.map((r) => (r.id === reservationId ? { ...r, ...saved } : r))
      reservationsRef.current = updated
      mutateReservations(updated, { revalidate: false })
      requestNotificationEmails()
      return true
    },
    [mutateReservations, failed],
  )

  const savedFromRpc = useCallback(
    (reservationId: string, data: unknown) => {
      const saved = data as Reservation
      const updated = reservationsRef.current.map((r) => (r.id === reservationId ? { ...r, ...saved } : r))
      reservationsRef.current = updated
      mutateReservations(updated, { revalidate: false })
      requestNotificationEmails()
    },
    [mutateReservations],
  )

  const postHotelTalk = useCallback(
    async (reservationId: string, stayId: string | undefined, text: string, files: AttachedFile[] = []) => {
      const { data, error } = await supabase().rpc('post_hotel_talk', {
        p_reservation: reservationId,
        p_stay: stayId ?? null,
        p_text: text,
        p_files: files.map((f) => ({ name: f.name, size: f.size, path: f.path })),
      })
      if (error || !data) {
        failed(error)
        return false
      }
      savedFromRpc(reservationId, data)
      return true
    },
    [savedFromRpc, failed],
  )

  const reopenRejectedHotel = useCallback(
    async (reservationId: string, stayId: string, text?: string) => {
      const { data, error } = await supabase().rpc('reopen_rejected_hotel', { p_reservation: reservationId, p_stay: stayId, p_text: text ?? null })
      if (error || !data) {
        failed(error)
        return false
      }
      savedFromRpc(reservationId, data)
      return true
    },
    [savedFromRpc, failed],
  )

  const checkInternalHotel = useCallback(
    async (reservationId: string, stayId: string, ok: boolean, note?: string) => {
      // After this screen's own saves of the booking, so the check is of what the database holds.
      await saveReservationRow.enqueue(reservationId, undefined, async (base) => base).catch(() => null)
      const { data, error } = await supabase().rpc('check_internal_hotel', {
        p_reservation: reservationId,
        p_stay: stayId,
        p_ok: ok,
        p_note: note ?? null,
      })
      if (error || !data) {
        failed(error)
        return false
      }
      savedFromRpc(reservationId, data)
      return true
    },
    [savedFromRpc, failed],
  )

  const releaseBlock = useCallback(
    async (reservationId: string, stayId: string, reason: string) => {
      // After this screen's own saves of the booking, so none of them lands on top of the release.
      await saveReservationRow.enqueue(reservationId, undefined, async (base) => base).catch(() => null)
      const { data, error } = await supabase().rpc('release_block', { p_reservation: reservationId, p_stay: stayId, p_reason: reason })
      if (error || !data) {
        failed(error)
        return false
      }
      savedFromRpc(reservationId, data)
      return true
    },
    [savedFromRpc, failed],
  )

  const setAgencyContact = useCallback(
    async (reservationId: string, memberId: string | null) => {
      await saveReservationRow.enqueue(reservationId, undefined, async (base) => base).catch(() => null)
      const { data, error } = await supabase().rpc('set_agency_contact', { p_reservation: reservationId, p_member: memberId })
      if (error || !data) {
        failed(error)
        return false
      }
      savedFromRpc(reservationId, data)
      return true
    },
    [savedFromRpc, failed],
  )

  const answerRequest = useCallback(
    async (reservationId: string, stayId: string, key: string, forSig: string, status: 'ok' | 'retry', note?: string) => {
      const { data, error } = await supabase().rpc('answer_request', {
        p_reservation: reservationId,
        p_stay: stayId,
        p_key: key,
        p_for_sig: forSig,
        p_status: status,
        p_note: note ?? null,
      })
      if (error || !data) {
        failed(error)
        return false
      }
      const saved = data as Reservation
      const updated = reservationsRef.current.map((r) => (r.id === reservationId ? { ...r, ...saved } : r))
      reservationsRef.current = updated
      mutateReservations(updated, { revalidate: false })
      requestNotificationEmails()
      return true
    },
    [mutateReservations, failed],
  )

  const updateReservation = useCallback(
    (id: string, patch: Partial<Reservation>) => {
      persistReservation(id, (current) => ({ ...current, ...patch }))
    },
    [persistReservation],
  )

  const editReservation = useCallback(
    (id: string, input: NewReservationInput, direct?: Partial<Reservation>) => {
      const current = reservationsRef.current.find((r) => r.id === id)
      if (!current) return false
      const before = snapshotOf(current)
      const after = snapshotOf({ ...current, ...input })
      const at = new Date().toISOString()
      const newId = () => Math.random().toString(36).slice(2, 10)
      // The product link is internal (never sent to hotels): saved as is, no revision or approval.
      const urlChanged = (input.productUrl ?? '') !== (current.productUrl ?? '')
      const withUrl = (r: Reservation): Reservation => ({ ...(urlChanged ? { ...r, productUrl: input.productUrl } : r), ...direct })
      const savesDirect = urlChanged || Boolean(direct && Object.keys(direct).length)
      if (!needsApproval(current)) {
        if (JSON.stringify(before) === JSON.stringify(after)) return savesDirect && persistReservation(id, withUrl)
        // Nobody has contacted the hotels yet: apply at once, operations are notified.
        const revision: Revision = { id: newId(), at, before, after, seen: false }
        return persistReservation(id, (r) => ({ ...r, ...input, ...direct, revisions: [...(r.revisions ?? []), revision] }))
      }
      // Already with the hotels: room counts go through the room-change flow, everything else is a
      // request that only takes effect once operations have it confirmed by the hotels.
      if (JSON.stringify(snapshotOf(editableView(current))) === JSON.stringify(after)) return savesDirect && persistReservation(id, withUrl)
      return persistReservation(id, (r) => {
        let next: Reservation = withUrl(r)
        const target = r.roomChange?.status === 'open' ? r.roomChange.to : r.rooms
        if (!sameRooms(target, input.rooms)) {
          next = { ...next, ...buildRoomUpdate(next, { rooms: input.rooms, source: 'manual' }, 'agency') }
        }
        const proposal = pickProposal(input)
        const requested = { ...r, ...proposal }
        const pending = pendingProposal(r)
        const others = (r.revisions ?? []).filter((rev) => rev.status !== 'pending')
        const wantsChange = JSON.stringify(snapshotOf(requested)) !== JSON.stringify(snapshotOf(r))
        const unchanged = pending && JSON.stringify(pending.proposal) === JSON.stringify(proposal)
        // Same request again keeps the hotel confirmations already collected; a new one starts over.
        const revisions = !wantsChange
          ? others
          : unchanged
            ? r.revisions!
            : [...others, { id: newId(), at, before: snapshotOf(r), after: snapshotOf(requested), seen: false, status: 'pending' as const, proposal }]
        return { ...next, revisions }
      })
    },
    [persistReservation],
  )

  const acknowledgeRevisions = useCallback(
    (id: string) => {
      const current = reservationsRef.current.find((r) => r.id === id)
      if (!current) return
      // Shown at once; pending requests stay open until they are approved or rejected.
      const show = (r: Reservation) => ({
        ...r,
        revisions: r.revisions?.map((rev) => (rev.status === 'pending' ? rev : { ...rev, seen: true })),
      })
      const updated = reservationsRef.current.map((r) => (r.id === id ? show(r) : r))
      reservationsRef.current = updated
      mutateReservations(updated, { revalidate: false })
      // Saved by the database itself (mark_revisions_seen), after this screen's other saves of the row: no copy
      // of the whole booking is sent, so an edit made meanwhile elsewhere cannot make it fail.
      saveReservationRow
        .enqueue(id, current.rowVersion, async () => {
          const { data, error } = await supabase().rpc('mark_revisions_seen', { p_reservation: id })
          if (error) throw error
          return (data as { version: number }).version
        })
        .then(
          (version) => {
            if (version === null) return
            const synced = reservationsRef.current.map((r) => (r.id === id ? { ...show(r), rowVersion: version } : r))
            reservationsRef.current = synced
            mutateReservations(synced, { revalidate: false })
          },
          (error) => {
            failed(error)
            setTimeout(() => mutateReservations(), 0)
          },
        )
    },
    [mutateReservations, failed],
  )

  const hotelsRef = useRef(hotels)
  hotelsRef.current = hotels

  const saveHotel = useCallback(
    (hotel: Hotel) => {
      const existing = hotelsRef.current.find((h) => h.id === hotel.id)
      const next = { ...hotel, rowVersion: existing?.rowVersion }
      const updated = existing
        ? hotelsRef.current.map((h) => (h.id === hotel.id ? next : h))
        : [next, ...hotelsRef.current]
      hotelsRef.current = updated
      mutateHotels(updated, { revalidate: false })
      const data = withoutVersion(hotel)
      const saved = existing
        ? saveHotelRow(hotel.id, existing.rowVersion, data, { updated_at: new Date().toISOString() })
        : supabase()
            .from('hotels')
            .insert({ id: hotel.id, data, updated_at: new Date().toISOString() })
            .select('version')
            .then(({ data: rows, error }) => {
              if (error) throw error
              return (rows?.[0]?.version as number | undefined) ?? 0
            })
      saved.then(
        (version) => {
          if (version === null) return
          const synced = hotelsRef.current.map((h) => (h.id === hotel.id ? { ...h, rowVersion: version } : h))
          hotelsRef.current = synced
          mutateHotels(synced, { revalidate: false })
        },
        (error) => {
          failed(error)
          mutateHotels()
        },
      )
    },
    [mutateHotels, failed],
  )

  const setHotelFeeRate = useCallback(
    (hotelId: string, rate: number) => {
      const hotel = hotelsRef.current.find((h) => h.id === hotelId)
      if (hotel) saveHotel({ ...hotel, feeRate: rate })
    },
    [saveHotel],
  )

  const replaceAgency = useCallback(
    (row: AgencyRow) => {
      const next = agencyFromRow(row)
      mutateAgencies((prev = []) => prev.map((a) => (a.id === next.id ? next : a)), { revalidate: false })
    },
    [mutateAgencies],
  )

  const submitAgencyBilling = useCallback(
    async (fields: AgencyBillingFields) => {
      const { data, error } = await supabase().rpc('submit_agency_billing', { p: fields })
      if (error || !data) {
        failed(error)
        return false
      }
      replaceAgency(data as AgencyRow)
      requestNotificationEmails()
      return true
    },
    [replaceAgency, failed],
  )

  const reviewAgencyBilling = useCallback(
    async (agencyId: string, approve: boolean, note?: string) => {
      const { data, error } = await supabase().rpc('review_agency_billing', {
        p_agency: agencyId,
        p_approve: approve,
        p_note: note ?? null,
      })
      if (error || !data) {
        failed(error)
        return false
      }
      replaceAgency(data as AgencyRow)
      requestNotificationEmails()
      return true
    },
    [replaceAgency, failed],
  )

  const markNotificationsRead = useCallback(
    (ids?: number[]) => {
      const now = new Date().toISOString()
      mutateNotifications(
        (prev = []) => prev.map((n) => (!n.readAt && (!ids || ids.includes(n.id)) ? { ...n, readAt: now } : n)),
        { revalidate: false },
      )
      supabase()
        .rpc('mark_notifications_read', { p_ids: ids ?? null })
        .then(({ error }) => {
          if (error) {
            failed(error)
            mutateNotifications()
          }
        })
    },
    [mutateNotifications, failed],
  )

  const markNotificationsUnread = useCallback(
    (ids: number[]) => {
      if (!ids.length) return
      mutateNotifications((prev = []) => prev.map((n) => (ids.includes(n.id) ? { ...n, readAt: null } : n)), { revalidate: false })
      supabase()
        .rpc('mark_notifications_unread', { p_ids: ids })
        .then(({ error }) => {
          if (error) failed(error)
          mutateNotifications()
        })
    },
    [mutateNotifications, failed],
  )

  // New notifications for others may be waiting to be emailed (e.g. right after sign-in).
  // The D-30 출확 alarms are created here too: whoever opens the app first each day makes them (once per group).
  useEffect(() => {
    // Likewise the reminders the day before a hotel must be confirmed by the agency.
    // And the agency's confirmation schedule (D-40 / D-32 / D-30); the server sends the request emails it queues.
    Promise.all([
      supabase().rpc('notify_departure_checks'),
      supabase().rpc('notify_hotel_confirm_due'),
      supabase().rpc('run_confirm_schedule'),
    ]).then((results) => {
      if (results.some(({ data }) => typeof data === 'number' && data > 0)) mutateNotifications()
      requestNotificationEmails()
      guardedFetch('/api/cron/hotel-confirm', { method: 'POST' }).catch(() => {})
    })
  }, [mutateNotifications])

  const commissionFor = useCallback(
    (agencyId: string, month: string) =>
      reservations
        .filter((r) => r.agencyId === agencyId && r.status === 'confirmed' && r.checkIn.slice(0, 7) === month)
        .reduce((sum, r) => sum + feeFor(r), 0),
    [reservations, feeFor],
  )

  const reportCommissionPaid = useCallback(
    (agencyId: string, month: string, reported: boolean) => {
      const key = settlementKey(agencyId, month)
      mutateSettlements(
        (prev = {}) => ({
          ...prev,
          [key]: { ...prev[key], agencyId, month, reportedAt: reported ? new Date().toISOString() : undefined },
        }),
        { revalidate: false },
      )
      supabase()
        .rpc('report_commission', { p_month: month, p_reported: reported })
        .then(({ error }) => {
          if (error) failed(error)
          mutateSettlements()
        })
    },
    [mutateSettlements, failed],
  )

  const confirmCommissionReceived = useCallback(
    (agencyId: string, month: string) => {
      supabase()
        .rpc('confirm_commission', { p_agency: agencyId, p_month: month, p_amount: commissionFor(agencyId, month) })
        .then(({ error }) => {
          if (error) failed(error)
          mutateSettlements()
        })
    },
    [commissionFor, mutateSettlements, failed],
  )

  const updateMember = useCallback(
    async (id: string, patch: { agencyId?: string | null; role?: Role; finance?: boolean; bookingTeam?: boolean }) => {
      const row: Record<string, unknown> = {}
      if (patch.finance !== undefined) row.finance = patch.finance
      if (patch.bookingTeam !== undefined) row.booking_team = patch.bookingTeam
      if (patch.agencyId !== undefined) row.agency_id = patch.agencyId
      if (patch.role !== undefined) row.role = patch.role
      const { error } = await supabase().from('profiles').update(row).eq('id', id)
      if (error) {
        failed(error)
        return false
      }
      mutateMembers()
      return true
    },
    [mutateMembers, failed],
  )

  const deleteMember = useCallback(
    async (id: string) => {
      const { error } = await supabase().rpc('delete_member', { p_id: id })
      if (error) {
        failed(error)
        return false
      }
      mutateMembers()
      return true
    },
    [mutateMembers, failed],
  )

  const deleteReservation = useCallback(
    async (id: string, confirm: string) => {
      const { error } = await supabase().rpc('delete_reservation', { p_id: id, p_confirm: confirm })
      if (error) return deleteErrorCode(error.message)
      mutateReservations((prev = []) => prev.filter((r) => r.id !== id), { revalidate: false })
      return null
    },
    [mutateReservations],
  )

  const deleteHotel = useCallback(
    async (id: string, confirm: string) => {
      const { error } = await supabase().rpc('delete_hotel', { p_id: id, p_confirm: confirm })
      if (error) return deleteErrorCode(error.message)
      mutateHotels((prev = []) => prev.filter((h) => h.id !== id), { revalidate: false })
      return null
    },
    [mutateHotels],
  )

  const restoreDeleted = useCallback(
    async (recordId: number) => {
      const { error } = await supabase().rpc('restore_deleted', { p_id: recordId })
      if (error) {
        failed(error)
        return false
      }
      mutateReservations()
      mutateHotels()
      return true
    },
    [mutateReservations, mutateHotels, failed],
  )

  const createAgency = useCallback(
    async (nameKo: string, nameEs: string) => {
      const base = nameEs
        .toLowerCase()
        .normalize('NFD')
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '')
      const id = `${base || 'agency'}-${Math.random().toString(36).slice(2, 6)}`
      const { error } = await supabase().from('agencies').insert({ id, name_ko: nameKo, name_es: nameEs })
      if (error) {
        failed(error)
        return null
      }
      const agency = { id, nameKo, nameEs }
      mutateAgencies((prev = []) => [...prev, agency], { revalidate: false })
      return agency
    },
    [mutateAgencies, failed],
  )

  const value = useMemo<AppContextValue>(
    () => ({
      lang,
      setLang,
      role,
      profile,
      signOut,
      t,
      currentAgencyId: profile.agencyId ?? '',
      agencies,
      agencyName,
      reservations,
      hotels,
      loading: hotelsLoading || reservationsLoading,
      hotelById,
      feeRateFor,
      feeFor,
      addReservation,
      updateReservation,
      editReservation,
      acknowledgeRevisions,
      saveHotel,
      setHotelFeeRate,
      settlements,
      commissionFor,
      reportCommissionPaid,
      confirmCommissionReceived,
      members,
      updateMember,
      deleteMember,
      deleteReservation,
      deleteHotel,
      restoreDeleted,
      createAgency,
      ackHotelProof,
      approveHotels,
      rejectHotel,
      postHotelTalk,
      reopenRejectedHotel,
      checkInternalHotel,
      releaseBlock,
      setAgencyContact,
      answerRequest,
      submitAgencyBilling,
      reviewAgencyBilling,
      notifications,
      markNotificationsRead,
      markNotificationsUnread,
    }),
    [
      lang,
      role,
      profile,
      signOut,
      t,
      agencies,
      agencyName,
      reservations,
      hotels,
      hotelsLoading,
      reservationsLoading,
      hotelById,
      feeRateFor,
      feeFor,
      addReservation,
      updateReservation,
      editReservation,
      acknowledgeRevisions,
      saveHotel,
      setHotelFeeRate,
      settlements,
      commissionFor,
      reportCommissionPaid,
      confirmCommissionReceived,
      members,
      updateMember,
      deleteMember,
      deleteReservation,
      deleteHotel,
      restoreDeleted,
      createAgency,
      ackHotelProof,
      approveHotels,
      rejectHotel,
      postHotelTalk,
      reopenRejectedHotel,
      checkInternalHotel,
      releaseBlock,
      setAgencyContact,
      answerRequest,
      submitAgencyBilling,
      reviewAgencyBilling,
      notifications,
      markNotificationsRead,
      markNotificationsUnread,
    ],
  )

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>
}

export function useApp() {
  const ctx = useContext(AppContext)
  if (!ctx) throw new Error('useApp must be used within AppProvider')
  return ctx
}

/** The pop-up shown when something is tried during the staff preview (one at a time). */
export function showPreviewBlocked(message: string) {
  toast.info(message, { id: 'preview-blocked' })
}

/**
 * Manager's "view as" preview: everything below sees the app exactly as `staff` would, read
 * only. Saves are turned into a notice here, and the request guard stops any direct write.
 */
export function ViewAsProvider({ staff, children }: { staff: Profile; children: React.ReactNode }) {
  const parent = useApp()
  const message = parent.t.previewBlocked
  const value = useMemo<AppContextValue>(() => {
    const no = <T,>(result: T) => () => {
      showPreviewBlocked(message)
      return result
    }
    const later = <T,>(result: T) => () => {
      showPreviewBlocked(message)
      return Promise.resolve(result)
    }
    return {
      ...parent,
      role: 'staff',
      profile: { ...staff, role: 'staff' },
      currentAgencyId: '',
      // Staff do not load the member list.
      members: EMPTY_MEMBERS,
      addReservation: later(null),
      updateReservation: no(undefined),
      editReservation: no(false),
      acknowledgeRevisions: no(undefined),
      saveHotel: no(undefined),
      setHotelFeeRate: no(undefined),
      reportCommissionPaid: no(undefined),
      confirmCommissionReceived: no(undefined),
      updateMember: later(false),
      deleteMember: later(false),
      deleteReservation: later('failed'),
      deleteHotel: later('failed'),
      restoreDeleted: later(false),
      createAgency: later(null),
      ackHotelProof: later(false),
      approveHotels: later(false),
      rejectHotel: later(false),
      postHotelTalk: later(false),
      reopenRejectedHotel: later(false),
      checkInternalHotel: later(false),
      releaseBlock: later(false),
      setAgencyContact: later(false),
      answerRequest: later(false),
      submitAgencyBilling: later(false),
      reviewAgencyBilling: later(false),
      markNotificationsRead: () => {},
      markNotificationsUnread: () => {},
    }
  }, [parent, staff, message])
  return <AppContext.Provider value={value}>{children}</AppContext.Provider>
}
