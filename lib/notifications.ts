import type { Dict } from './i18n'

/** A notification written by the database (see supabase/migrations/20261207_notifications.sql). */
export interface AppNotification {
  id: number
  reservationId: string | null
  kind: string
  detail: { group?: string; checkIn?: string; stay?: string; city?: string; note?: string; amount?: number; hotel?: string; currency?: string }
  createdAt: string
  readAt: string | null
}

type TitleKey = {
  [K in keyof Dict]: Dict[K] extends string ? (K extends `n${string}` ? K : never) : never
}[keyof Dict]

const TITLES: Record<string, TitleKey> = {
  new_reservation: 'nNewReservation',
  confirmed: 'nConfirmed',
  cancelled: 'nCancelled',
  cancelled_by_agency: 'nCancelledByAgency',
  cancel_requested: 'nCancelRequested',
  cancel_rejected: 'nCancelRejected',
  room_change_requested: 'nRoomChangeRequested',
  room_change_done: 'nRoomChangeDone',
  change_requested: 'nChangeRequested',
  agency_edited: 'nAgencyEdited',
  change_approved: 'nChangeApproved',
  change_rejected: 'nChangeRejected',
  proof_shared: 'nProofShared',
  proof_ok: 'nProofOk',
  proof_issue: 'nProofIssue',
  voucher_ready: 'nVoucherReady',
  invoice_shared: 'nInvoiceShared',
  request_declined: 'nRequestDeclined',
  request_retry: 'nRequestRetry',
  request_ok: 'nRequestOk',
  assigned: 'nAssigned',
  agency_billing_submitted: 'nBillingSubmitted',
  agency_billing_approved: 'nBillingApproved',
  agency_billing_rejected: 'nBillingRejected',
  departure_check_due: 'nDepartureCheckDue',
  departure_check_asked: 'nDepartureCheckAsked',
  departure_confirmed: 'nDepartureConfirmed',
  hotel_confirm_requested: 'nHotelConfirmRequested',
  hotel_check_requested: 'nHotelCheckRequested',
  hotel_penalty: 'nHotelPenalty',
  hotel_confirmed: 'nHotelConfirmed',
  hotel_rejected: 'nHotelRejected',
  hotel_talk: 'nHotelTalk',
  ledger_charge: 'nLedgerCharge',
  ledger_confirmed: 'nLedgerConfirmed',
  ledger_disputed: 'nLedgerDisputed',
  ledger_payment: 'nLedgerPayment',
  hotel_reopened: 'nHotelReopened',
  hotel_unblocked: 'nHotelUnblocked',
  hotel_confirm_due: 'nHotelConfirmDue',
  hotel_block_due: 'nHotelBlockDue',
  hotel_confirm_mail_blocked: 'nHotelConfirmMailBlocked',
  hotel_confirm_mail_sent: 'nHotelConfirmMailSent',
  hotel_auto_confirmed: 'nHotelAutoConfirmed',
  hotel_auto_confirm_blocked: 'nHotelAutoConfirmBlocked',
}

/** Kinds that ask the reader to act (shown highlighted). */
export const ACTION_KINDS = new Set([
  'new_reservation',
  'cancel_requested',
  'room_change_requested',
  'change_requested',
  'proof_shared',
  'proof_issue',
  'request_declined',
  'request_retry',
  'assigned',
  'agency_billing_submitted',
  'agency_billing_rejected',
  'departure_check_due',
  'departure_check_asked',
  'hotel_confirm_requested',
  'hotel_check_requested',
  'hotel_penalty',
  'hotel_rejected',
  'hotel_talk',
  'hotel_unblocked',
  'ledger_charge',
  'ledger_disputed',
  'hotel_confirm_due',
  'hotel_block_due',
  'hotel_confirm_mail_blocked',
  'hotel_auto_confirm_blocked',
])

export function notificationTitle(kind: string, t: Dict) {
  const key = TITLES[kind]
  return key ? (t[key] as string) : kind
}

/** "SPM-2611-108 · Group name · Madrid · 2027-01-10"; emails leave out our code (bookings travel by group name). */
export function notificationSubject(
  n: Pick<AppNotification, 'reservationId' | 'detail'>,
  city?: string,
  { withCode = true }: { withCode?: boolean } = {},
) {
  return [withCode && n.reservationId, n.detail.group, city ?? n.detail.city, n.detail.checkIn].filter(Boolean).join(' · ')
}
