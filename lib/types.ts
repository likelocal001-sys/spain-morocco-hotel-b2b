export type Lang = 'ko' | 'es'
export type Role = 'client' | 'staff' | 'admin'
export type ReservationStatus = 'pending' | 'in_progress' | 'confirmed' | 'cancelled'
export type KnownCity =
  | 'Madrid'
  | 'Barcelona'
  | 'Sevilla'
  | 'Granada'
  | 'Valencia'
  | 'Toledo'
  | 'Malaga'
  | 'Zaragoza'
  | 'Lisboa'
  | 'Fatima'
  | 'Porto'
  | 'Lleida'
  | 'Cordoba'
  | 'Ronda'
  | 'Segovia'
  | 'Salamanca'
  | 'Bilbao'
  | 'San Sebastian'
  | 'Santiago de Compostela'
  | 'Andorra'
  | 'Faro'
  | 'Coimbra'
  | 'Nice'
  | 'Avignon'
  | 'Marseille'
  | 'Montpellier'
  | 'Nimes'
  | 'Arles'
  | 'Carcassonne'
  | 'Toulouse'
  | 'Lourdes'
  | 'Paris'
  | 'Tanger'
  | 'Casablanca'
  | 'Rabat'
  | 'Fes'
  | 'Marrakech'
  | 'Chefchaouen'
  | 'Meknes'
  | 'Ouarzazate'
export type City = KnownCity | (string & {})
/**
 * Hotel work on a stay. `termsAgreed` is no longer shown (the hotel's yes sets the rates) but old
 * bookings may still carry it; `counterOffer` is optional; `invoiceReceived` needs the hotel's invoice.
 */
export type NegotiationStep = 'quoteRequested' | 'quoteReceived' | 'counterOffer' | 'termsAgreed' | 'optionHeld' | 'invoiceReceived'
export type GroupCheck = 'roomingChecked' | 'requestsShared' | 'paymentInformed' | 'voucherSent'

/** Who ticked a checklist item and when, plus the proof file for items that require one. */
export interface CheckRecord {
  at: string
  byId: string
  byName: string
  /** The email capture (the first file when the email took several screenshots). */
  evidence?: AttachedFile
  /** More captures of the same email, in order. */
  extra?: AttachedFile[]
  /** Step 5: the invoice's total as typed, checked against what the system expects. */
  invoice?: InvoiceCheck
}

export interface InvoiceCheck {
  /** The invoice's total (VAT included), in the stay's currency. */
  total: number
  /** What the system expected when it was checked (rates, free rooms, VAT). */
  expected?: number
  /** The totals differed: only the manager may accept it, with the reason. */
  mismatch?: { reason: string; byId: string; byName: string }
  /** Operations' memo on this invoice (why the amount changed, what the hotel corrected): finance reads it too. */
  note?: string
  /** The total was filled by the AI and the staff member confirmed it against the original. */
  ai?: { via: string; checkedById: string; checkedByName: string }
}

/** What a hotel answered to one request of a stay. */
export interface RequestReply {
  status: 'accepted' | 'declined' | 'alternative'
  /** The hotel's answer; required when it declined or offered something else. */
  note?: string
  /** Fingerprint of the request and hotel when answered: a changed request or hotel needs a new answer. */
  sig: string
  at: string
  byId: string
  byName: string
}

/**
 * The agency's answer to a request the hotel declined or met with an alternative, stamped by the server
 * (answer_request): go ahead as the hotel answered, or ask the hotel for something else.
 */
export interface RequestFollowUp {
  status: 'ok' | 'retry'
  /** What to ask the hotel instead (required for 'retry'). */
  note?: string
  /** The request's fingerprint the hotel answered; a 'retry' turns it into a new request. */
  forSig: string
  at: string
  byId: string
  byName: string
}

/** The hotel's confirmation email as operations show it to the agency. */
export interface ClientProof {
  /** Share the internal block-confirmation capture as it is. */
  shareOriginal?: boolean
  /** A separate capture for the agency (commission and internal notes hidden). Wins over the original. */
  file?: AttachedFile
  sharedAt?: string
  sharedBy?: string
}

/** The agency's answer to a shared confirmation email, stamped by the server (ack_hotel_proof). */
export interface ProofAck {
  status: 'ok' | 'issue'
  note?: string
  /** The file that was checked: a newer shared file needs a new answer. */
  path: string
  at: string
  byId: string
  byName: string
}

/** One payment of a deposit: % of the stay's total, to pay by `due`. */
export interface DepositPart {
  percent: number
  due: string
}

/** A hotel's release date and cancellation terms, as its email states them. */
export interface ReleaseTerms {
  /** Rooms can be reduced or cancelled without penalty up to this many days before arrival. */
  days: number
  /** The hotel's own wording, pasted whole. */
  policy: string
  /** The penalties after the release date, step by step, as the system reads them. */
  stages?: PenaltyStage[]
  at: string
  byName: string
}

/** What the hotel charges for rooms cancelled or reduced within `daysBefore` days of arrival. */
export interface PenaltyStage {
  daysBefore: number
  kind: 'percent' | 'nights' | 'amount'
  value: number
}

/** A hotel's release for arrivals between two dates (seasons, holidays): the longest one that applies wins. */
export interface ReleaseSeason {
  from: string
  to: string
  days: number
  label?: string
}

export interface StayNegotiation {
  steps: NegotiationStep[]
  /** The agency's copy of a Moroccan stay (public.agency_view): only the steps, no costs. */
  hidden?: boolean
  checks?: Partial<Record<NegotiationStep, CheckRecord>>
  /**
   * Step 5's earlier invoices from this hotel, oldest first (the deposit proforma, then each final proforma that
   * replaced it); the current one is checks.invoiceReceived. Shown as invoice 1, 2, 3… to operations and finance.
   */
  invoiceHistory?: CheckRecord[]
  clientProof?: ClientProof
  /** Request key (a request tag, 'note' or 'general') → the hotel's answer. */
  requestReplies?: Record<string, RequestReply>
  /** Request key → staff ticked that this request was asked of the hotel (sig: request + hotel at the time). */
  requestSent?: Record<string, CheckRecord & { sig: string }>
  rate?: number
  rates?: Partial<Record<RoomType, number>>
  /** 'candidate': the rates are the ones the hotel gave for this group, chosen from the candidate list (lib/stay-quotes.ts). */
  ratesSource?: 'candidate'
  /** The quote's rates include VAT (true) or have it added (false), as the hotel's email says. */
  vatIncluded?: boolean
  /** Meals in this quote's rates, as the hotel's email says: room only, breakfast, half board. */
  board?: 'ro' | 'bb' | 'hb'
  /** This booking's free-room rule from the hotel's email (it can differ by season or request); else the hotel's. */
  foc?: FocRule
  /** This booking's email gives no free rooms, whatever the hotel's usual rule. */
  focNone?: boolean
  /** This booking's city tax from the hotel's email; else the hotel's. */
  cityTax?: CityTax
  /** Deposit the hotel asks for this booking, % of the total (0 = none). */
  deposit?: number
  /**
   * How the hotel wants the deposit paid, from its email: one or more payments (e.g. 30% by 01.10, 20% by 01.20),
   * in date order. Their % add up to `deposit`.
   */
  depositSchedule?: DepositPart[]
  /** The agency must confirm the hotel by this date (the hotel's block expires then). */
  confirmBy?: string
  /** Release and cancellation terms as written in this booking's hotel email (typed with every email). */
  release?: ReleaseTerms
  /**
   * Who entered this booking's quoted rates and deposit. `evidence` is the hotel's email as the agency sees it
   * (commission and signatures hidden): the agency reads the other terms there.
   */
  quote?: CheckRecord & { mailUrl?: string }
  note?: string
  amount?: number
  paymentLimit?: string
  paid?: boolean
  paidAt?: string
  emailSentAt?: string
  emailSignature?: string
}

export type RoomType = 'single' | 'twin' | 'triple'
export type RequestTag =
  | 'lateCheckout'
  | 'earlyCheckin'
  | 'adjacentRooms'
  | 'sameFloor'
  | 'busParking'
  | 'earlyBreakfast'
  | 'dinnerIncluded'

export interface AttachedFile {
  name: string
  size: number
  url?: string
  path?: string
  }

export type RoomCounts = Record<RoomType, number>

export interface Stay {
  id: string
  city: City
  checkIn: string
  checkOut: string
  stars: number
  hotelId?: string
  requestTags?: RequestTag[]
  requestNote?: string
  /** The owner of this stay's city, who handles its hotel. Filled in by the server. */
  owner?: StaffRef
}

/** Must-keep requests that apply to some nights of the trip, not to a particular stay. */
export type SpecialConditionKind = 'fiveStar' | 'parador' | 'specificHotel' | 'other'

export interface SpecialCondition {
  id: string
  kind: SpecialConditionKind
  /** How many nights of the trip the condition covers. */
  nights: number
  /** Cities where it may be fulfilled. Empty means any city on the itinerary. */
  cities: string[]
  /** Hotel name for `specificHotel`, the request itself for `other`, optional detail otherwise. */
  note?: string
}

/** Operations team's handling of one special condition. */
export interface ConditionCheck {
  /** Fingerprint of the condition when it was handled; a client edit invalidates the check. */
  sig: string
  /** Stays the team assigned to fulfil the condition. */
  stayIds: string[]
  verifiedAt?: string
  verifiedBy?: string
  /** Hotel per stay at verification time; changing a hotel afterwards undoes the verification. */
  verifiedHotels?: Record<string, string>
}

export type RoomSource = 'status' | 'rooming' | 'manual'

export interface RoomChange {
  status: 'open'
  requestedAt: string
  requestedBy: 'agency' | 'ops'
  source: RoomSource
  fileName?: string
  from: RoomCounts
  to: RoomCounts
  pax?: number
  tc?: number
  /** Hotel group key (hotel id) → when operations confirmed the hotel updated the rooms. */
  hotelUpdated?: Record<string, string>
  /** Hotel group key → who confirmed it, with the hotel's email screenshot. */
  hotelEvidence?: Record<string, CheckRecord>
}

/** What a hotel answered to a room change, with the release terms of that email. */
export interface RoomWorkReply {
  result: 'accepted' | 'declined'
  record: CheckRecord
  release: ReleaseTerms
  note?: string
  penalty?: { amount: number; reason: string }
}

export interface RoomWorkHotel {
  /** The change email sent to the hotel (screenshot of the sent email). */
  requested?: CheckRecord
  reply?: RoomWorkReply
}

/** Per hotel group key; `changeAt` ties it to the room change it was done for (a new change starts over). */
export interface RoomWork {
  changeAt: string
  hotels: Record<string, RoomWorkHotel>
}

export interface HotelPenalty {
  id: string
  at: string
  byName: string
  hotelId: string
  hotelName: string
  city: string
  stayIds: string[]
  amount: number
  currency: 'EUR' | 'MAD'
  reason: string
}

export interface RoomVersion {
  at: string
  /** 'dismissed': the manager closed the change to `rooms` without applying it, with the reason in `note`. */
  source: RoomSource | 'applied' | 'dismissed'
  rooms: RoomCounts
  pax?: number
  tc?: number
  fileName?: string
  note?: string
  byName?: string
}

/** Agency asked to cancel a booking that is already with the hotels; operations handle it. */
export interface CancelRequest {
  status: 'open' | 'rejected'
  requestedAt: string
  reason?: string
  /** Hotel group key (hotel id) → when operations sent the cancellation email. */
  hotelNotified?: Record<string, string>
  /** Hotel group key → the booking the block was handed to instead of cancelling. */
  transferred?: Record<string, { reservationId: string; stayId: string; at: string }>
  rejectedAt?: string
  rejectReason?: string
}

/** An operations team member, as stored on a booking (staff cannot look up each other's profiles). */
export interface AgencyContact {
  id: string
  name: string
  at?: string
  byName?: string
}

export interface AgencyContactChange {
  at: string
  from?: string
  to?: string
  byName?: string
}

export interface StaffRef {
  id: string
  name: string
}

export interface AssigneeChange {
  at: string
  from?: StaffRef
  /** Missing when the booking was released (e.g. its assignee's account was deleted). */
  to?: StaffRef
  by: StaffRef
  reason?: string
}

export type TransportMode = 'bus' | 'plane' | 'train' | 'ferry'

export interface ScheduleDay {
  day: number
  date?: string
  /** Route text as written, e.g. "VLC - GRX CS(알함브라 궁전)". */
  route: string
  /** Flight times on that day, e.g. "11:05 / 19:00". */
  time?: string
  /** Parts the agency marked in red (sights to book). */
  marks?: string[]
}

export interface OrderFlight {
  date?: string
  /** e.g. "ICN / BCN". */
  route: string
  flight?: string
  /** e.g. "11:05 / 19:00" (departure / arrival). */
  time?: string
}

export interface Reservation {
  id: string
  agencyId: string
  groupName: string
  checkIn: string
  checkOut: string
  city: City
  hotelId?: string
  preferredStars?: number
  stays?: Stay[]
  rooms: RoomCounts
  breakfast: boolean
  roomingList?: AttachedFile
  /** The agency's order Excel (수배서) the booking was imported from, and the sheet of this group. */
  orderFile?: AttachedFile
  orderSheet?: string
  /** SCHEDULE table of the order sheet, day by day, as the agency wrote it. */
  schedule?: ScheduleDay[]
  /** 항공 스케줄 lines of the order sheet (arrival and departure flights). */
  flights?: OrderFlight[]
  /** Operations' choice of how the group reaches each stay (stay id → mode), over the automatic guess. */
  legModes?: Record<string, TransportMode>
  /** Mode of each move read from the agency's product page (stay id → mode), used when the order says nothing. */
  urlLegModes?: Record<string, TransportMode>
  /**
   * 출확: the agency's status sheet marks the departure as confirmed. The head count is final, so the
   * hotels can be paid a deposit and the twins follow the rule (guests / 2 + 2) even more than 32 days out.
   */
  departureConfirmed?: DepartureConfirmed
  /** Operations asked the agency whether the departure is confirmed (D-30 check). Written by operations only. */
  departureCheck?: { askedAt?: string }
  requestTags: RequestTag[]
  requests: string
  /** The tour's product page (title line of the order file). Internal reference: never sent to hotels. */
  productUrl?: string
  status: ReservationStatus
  paymentLimit?: string
  finalAmount?: number
  voucherFile?: AttachedFile
  paid: boolean
  createdAt: string
  negotiation?: Record<string, StayNegotiation>
  groupChecks?: GroupCheck[]
  groupCheckLog?: Partial<Record<GroupCheck, CheckRecord>>
  revisions?: Revision[]
  /** Set when the cancellation came from the agency (directly or through a cancel request). */
  cancelledAt?: string
  cancelledBy?: 'agency'
  /** Why the agency cancelled it itself (a group entered by mistake…). */
  cancelReason?: string
  cancelRequest?: CancelRequest
  /** Latest head count from the agency (status sheet or rooming list). */
  pax?: number
  /** Tour conductors. */
  tc?: number
  /** When and from which file the head count last came, and what it was before. */
  paxUpdate?: PaxUpdate
  /** Room change waiting for the hotels to be updated. `rooms` keeps what the hotels hold until it is applied. */
  roomChange?: RoomChange
  /** Operations' work on the open room change, per hotel (never shown to the agency). */
  roomWork?: RoomWork
  /** Penalties hotels charged (room reductions, cancellations). Moroccan hotels' are for the manager only. */
  penalties?: HotelPenalty[]
  /** The final rooming list was applied at every hotel: the rooms are final. */
  roomsFinal?: { at: string; fileName?: string }
  roomHistory?: RoomVersion[]
  specialConditions?: SpecialCondition[]
  conditionChecks?: Record<string, ConditionCheck>
  /** The one team member responsible for completing this booking. */
  assignee?: StaffRef
  assigneeHistory?: AssigneeChange[]
  /** Stay id → the agency's latest answer to the shared hotel confirmation (written by the server only). */
  proofAcks?: Record<string, ProofAck>
  proofAckLog?: (ProofAck & { stayId: string })[]
  /** Stay id → the agency approved this booked hotel at these rates (written by the server only). */
  hotelApprovals?: Record<string, HotelApproval>
  /** Stay id → the agency turned this hotel down, with its reason (written by the server only). */
  hotelRejections?: Record<string, HotelRejection>
  /** The agency and operations talking about the hotels: messages, confirmations, rejections with their reason
   * and reopened stays, oldest first (written by the server only, never edited). */
  hotelTalk?: HotelTalkEntry[]
  /** The agency's own person in charge of this group (고객사 담당). Written only by set_agency_contact(). */
  agencyContact?: AgencyContact
  agencyContactHistory?: AgencyContactChange[]
  /** The D-32 confirmation request emailed to the agency (written by the server only). */
  confirmMail?: ConfirmMail
  /** Hotels the server confirmed at D-30 because the agency had not answered (written by the server only). */
  autoConfirmed?: { at: string; stays: string[] }
  /** Stay id → request key → the agency's answers, oldest first (server-stamped). */
  requestFollowUps?: Record<string, Record<string, RequestFollowUp[]>>
  /** Row version from the database (concurrent-edit check); never stored inside the data. */
  rowVersion?: number
}

export interface BookingSnapshot {
  groupName: string
  stays: Stay[]
  rooms: RoomCounts
  breakfast: boolean
  roomingList?: AttachedFile
  requests: string
  specialConditions?: SpecialCondition[]
}

/** Booking fields an agency can ask to change. */
export type ProposedBooking = Pick<
  Reservation,
  | 'groupName'
  | 'checkIn'
  | 'checkOut'
  | 'city'
  | 'hotelId'
  | 'preferredStars'
  | 'stays'
  | 'breakfast'
  | 'roomingList'
  | 'requestTags'
  | 'requests'
  | 'specialConditions'
>

export interface Revision {
  id: string
  at: string
  before: BookingSnapshot
  after: BookingSnapshot
  seen: boolean
  /**
   * Set on an agency edit of a booking already with the hotels: it is only applied once operations
   * approve it. Absent means the edit was applied at once (a booking nobody had started on yet).
   */
  status?: 'pending' | 'approved' | 'rejected'
  proposal?: ProposedBooking
  /** Hotel group key (hotel id) → the hotel's confirmation of the change, with evidence. */
  hotelConfirmed?: Record<string, CheckRecord>
  decidedAt?: string
  decidedBy?: string
  rejectReason?: string
}

export interface HotelContact {
  id: string
  name: string
  email: string
  phone: string
}

export interface HotelBank {
  bankName: string
  holder: string
  iban: string
  bic: string
}

/** Where the hotel is, taken from a Google Maps link pasted by the operations team. */
export interface HotelLocation {
  mapsUrl: string
  /** The place name as Google Maps shows it. */
  placeName?: string
  lat?: number
  lng?: number
}

export interface Hotel {
  id: string
  /** Row version from the database (concurrent-edit check); never stored inside the data. */
  rowVersion?: number
  nameEs: string
  location?: HotelLocation
  /** Street address shown on the voucher. */
  address?: string
  /** Front-desk phone shown on the voucher (not the sales contact). */
  phone?: string
  city: City
  stars: number
  contacts: HotelContact[]
  /** When the one-off Like Local notice was sent to this hotel, and by whom. */
  notice?: { sentAt: string; sentBy: string }
  feeRate: number
  rates?: Partial<Record<RoomType, number>>
  busParking: boolean
  /** Parador de Turismo — tracked separately because agencies ask for parador nights. */
  parador?: boolean
  notes: string
  bank?: HotelBank
  paymentDaysBefore?: number
  /** Every change of bank details, with the phone check that it really came from the hotel. */
  bankHistory?: BankChange[]
  /** Season the default rates are valid for (ISO dates). */
  ratesValidFrom?: string
  ratesValidTo?: string
  /** true = rates include breakfast (BB), false = room only (RO). */
  ratesIncludeBreakfast?: boolean
  /** Half board (HB): breakfast and dinner in the rate (ratesIncludeBreakfast is true too). */
  ratesIncludeDinner?: boolean
  /** true = rates include VAT (IVA 10 % in Spain, TVA 20 % in Morocco), false = VAT is added. */
  ratesIncludeVat?: boolean
  /** The hotel's email the rates were taken from (screenshot or PDF), and its Outlook link. */
  ratesEvidence?: AttachedFile
  ratesMailUrl?: string
  /** Who last changed the rates or their terms, and when. */
  ratesUpdatedAt?: string
  ratesUpdatedBy?: string
  /** Agencies (by group-name brand, e.g. TON, KCT) that do not allow this hotel. */
  bans?: HotelBan[]
  /** Bans set and lifted, for the record. */
  banHistory?: HotelBanChange[]
  /** Breakfast per person per night when it is not included. */
  breakfastPrice?: number
  /** Rooms can be released without penalty up to this many days before arrival (outside any season below). */
  releaseDays?: number
  /** Releases that differ by arrival date (high season, holidays…). */
  releaseSeasons?: ReleaseSeason[]
  /** The hotel's terms as written (release, cancellation, deposit), pasted whole. */
  cancellationPolicy?: string
  /** The hotel's terms sheet (PDF or capture). */
  termsEvidence?: AttachedFile
  /** Deposit asked to confirm the group, in % of the stay. */
  depositPercent?: number
  cityTax?: CityTax
  foc?: FocRule
  /** The hotel gives no free rooms (chosen, so an empty FOC is never a guess). */
  focNone?: boolean
  busAccess?: BusAccess
  busNote?: string
  /** Meal service hours ("07:00"). */
  breakfastFrom?: string
  breakfastTo?: string
  dinnerFrom?: string
  dinnerTo?: string
  /** Dinner supplement, € per person. */
  dinnerPrice?: number
  dinnerMenu?: DinnerMenu
  /** Wholesaler that handles the hotel's groups (see lib/hotel-managed.ts): no direct emails to the hotel. */
  managedBy?: 'HOTUSA' | 'LUSANOVA'
  /** Imported values nobody has checked yet (the city or the stars were guessed); cleared when saved in the form. */
  unverified?: ('city' | 'stars')[]
}

export type DinnerMenu = 'buffet' | 'course'

export type BusAccess = 'yes' | 'paid' | 'reserve' | 'no'

export interface CityTax {
  /** € per person per night. */
  amount: number
  /** Nights charged at most (e.g. Barcelona charges up to 7). */
  maxNights?: number
  /** Already part of the rate (otherwise guests pay it at the hotel). */
  included?: boolean
}

/** e.g. 1 free room for every 20 rooms (or 20 guests) of the group. */
export interface FocRule {
  every: number
  free: number
  /** What `every` counts: the group's rooms (default) or its guests ("1 cada 20 personas"). */
  basis?: 'rooms' | 'persons'
  /** The room given free (the guide's or driver's): a single unless the hotel says otherwise. */
  roomType?: RoomType
  /** One bed in a twin is free, not a whole room ("1 free cada 25 pax en DBL"): half the twin's price. */
  place?: boolean
  note?: string
}

export interface BankChange {
  at: string
  byId: string
  byName: string
  before?: HotelBank
  after?: HotelBank
  /** The person who saved it called the hotel on a known number to confirm the new account. */
  phoneVerified: boolean
  note?: string
}

export interface CommissionSettlement {
  agencyId: string
  month: string
  reportedAt?: string
  receivedAt?: string
  receivedAmount?: number
  receiptNo?: string
}

export interface AgencyBillingFields {
  /** Legal company name as registered (Latin letters), the name hotels invoice. */
  legalName: string
  /** Korean business registration number, digits only. */
  taxId: string
  /** Registered address (Latin letters). */
  address: string
  phone: string
  /** Where hotels send invoices and payment details. */
  billingEmail: string
}

/** Details checked by operations: the ones used in emails to hotels. */
export interface AgencyBilling extends AgencyBillingFields {
  submittedAt?: string
  submittedBy?: string
  verifiedAt?: string
  verifiedBy?: string
}

/** Details the agency sent, waiting for operations (or sent back with a reason). */
export interface AgencyBillingPending extends AgencyBillingFields {
  at: string
  byId: string
  byName?: string
  rejected?: { at: string; byName?: string; note?: string }
}

export interface AgencyBillingLogEntry {
  action: 'submitted' | 'approved' | 'rejected'
  at: string
  byName?: string
  note?: string
  data?: AgencyBillingFields
}

export interface Agency {
  id: string
  nameKo: string
  nameEs: string
  billing?: AgencyBilling
  billingPending?: AgencyBillingPending
  billingLog?: AgencyBillingLogEntry[]
  /** The finance team's mailbox: final proformas go there (else the billing email). */
  financeEmail?: string
}

export interface ConfirmMail {
  queuedAt: string
  /** The date the hotels are confirmed automatically if the agency has not answered. */
  autoOn?: string
  sentAt?: string
  from?: string
  fromName?: string
  to?: string[]
}

export interface DepartureConfirmed {
  at: string
  /** `auto`: confirmed by the server at D-30. */
  by: 'agency' | 'ops' | 'auto'
  /** The status sheet (file name, or the pasted-range label) that marked it. */
  fileName?: string
}

export interface PaxUpdate {
  at: string
  source: 'status' | 'rooming'
  fileName?: string
  /** Head count before this file (absent the first time). */
  prev?: number
}

/** A brand of groups (first word of the group name) that must not be placed in a hotel. */
export interface HotelBan {
  brand: string
  /** Product codes of that brand still allowed (last word of the group name, e.g. TW in "TON 0305 02 TW"). */
  except?: string[]
  at?: string
  by?: string
  note?: string
}

export interface HotelBanChange {
  at: string
  by: string
  brand: string
  action: 'ban' | 'lift' | 'edit'
  except?: string[]
}

/** The agency turned down a booked hotel (written by the server only, reject_hotel). */
export interface HotelRejection {
  hotelId: string
  quotePath?: string
  note: string
  /** Turned down by the manager (a Moroccan hotel), not by the agency. */
  internal?: boolean
  at: string
  byId?: string
  byName?: string
}

export interface HotelApproval {
  hotelId: string
  single?: number
  twin?: number
  /** The deposit % and the hotel's email the agency approved. */
  deposit?: number
  quotePath?: string
  /** Confirmed by the server at D-30: the agency had not answered. */
  auto?: boolean
  /** A Moroccan hotel confirmed by the manager (see internalCheck), not by the agency. */
  internal?: boolean
  /** The agency's copy (public.agency_view): the hotel's costs are left out. */
  hidden?: boolean
  at: string
  byId?: string
  byName?: string
}

/** One line of the hotel chat (supabase/migrations/20270104_hotel_talk.sql). */
export interface HotelTalkEntry {
  id: string
  /** The stay it is about; none for the booking as a whole. */
  stay?: string
  hotelId?: string
  kind: 'message' | 'approve' | 'reject' | 'reopen' | 'unblock'
  side: 'agency' | 'ops'
  text?: string
  /** Images and files sent with a message (uploaded to talk/ by the sender). */
  files?: AttachedFile[]
  at: string
  byId?: string
  byName?: string
}
