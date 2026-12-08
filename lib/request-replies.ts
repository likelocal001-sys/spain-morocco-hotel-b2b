import { getStays } from './format'
import { REQUEST_TAG_LABELS } from './i18n'
import type { Lang, Reservation, RequestFollowUp, RequestReply, Stay } from './types'

export interface RequestItem {
  /** A request tag, 'note' (the stay's free-text request) or 'general' (the booking-wide requests). */
  key: string
  label: string
  /**
   * Fingerprint of the request as it now stands: hotel + request, plus every "ask for something else" the
   * agency sent. Marks and answers recorded for another fingerprint no longer count.
   * Built the same way in the database (public.request_current_sig).
   */
  sig: string
  /** The agency's latest "ask the hotel for this instead", when the request is on a new round. */
  retryNote?: string
}

/** Follows the agency's answers from the base fingerprint: each "retry" to the current one opens a new round. */
function currentRound(base: string, followUps: RequestFollowUp[] | undefined) {
  let sig = base
  let retryNote: string | undefined
  for (const f of followUps ?? []) {
    if (f.forSig === sig && f.status === 'retry') {
      sig = `${sig}|retry:${f.at}`
      retryNote = f.note
    }
  }
  return { sig, retryNote }
}

/** Every request the hotel of this stay has to answer. */
export function stayRequestItems(r: Reservation, stay: Stay, lang: Lang, labels: { note: string; general: string }): RequestItem[] {
  const hotel = stay.hotelId ?? ''
  const base: { key: string; label: string; sig: string }[] = (stay.requestTags ?? []).map((tag) => ({
    key: tag,
    label: REQUEST_TAG_LABELS[tag]?.[lang] ?? tag,
    sig: `${hotel}|${tag}`,
  }))
  const note = stay.requestNote?.trim()
  if (note) base.push({ key: 'note', label: `${labels.note}: ${note}`, sig: `${hotel}|${note}` })
  const general = r.requests?.trim()
  if (general) base.push({ key: 'general', label: `${labels.general}: ${general}`, sig: `${hotel}|${general}` })
  return base.map((item) => ({ ...item, ...currentRound(item.sig, r.requestFollowUps?.[stay.id]?.[item.key]) }))
}

/** The hotel's answer to a request, if it still matches the request as it now stands. */
export function replyFor(r: Reservation, stay: Stay, item: RequestItem): RequestReply | undefined {
  const reply = r.negotiation?.[stay.id]?.requestReplies?.[item.key]
  return reply && reply.sig === item.sig ? reply : undefined
}

/** Staff ticked that this request, as it now stands, was asked of this stay's hotel. */
export function sentFor(r: Reservation, stay: Stay, item: RequestItem) {
  const sent = r.negotiation?.[stay.id]?.requestSent?.[item.key]
  return sent && sent.sig === item.sig ? sent : undefined
}

/** Accepted, or declined / offered otherwise with the hotel's answer written down. */
export function isAnswered(reply?: RequestReply) {
  return Boolean(reply && (reply.status === 'accepted' || reply.note?.trim()))
}

/** The agency's "go ahead as the hotel answered" for this round of the request. */
export function agencyOkFor(r: Reservation, stay: Stay, item: RequestItem) {
  return r.requestFollowUps?.[stay.id]?.[item.key]?.find((f) => f.forSig === item.sig && f.status === 'ok')
}

/** The hotel did not simply accept: the agency has to answer (go ahead, or ask for something else). */
export function needsAgency(r: Reservation, stay: Stay, item: RequestItem) {
  const reply = replyFor(r, stay, item)
  return Boolean(reply && reply.status !== 'accepted' && isAnswered(reply) && !agencyOkFor(r, stay, item))
}

/** Asked of the hotel, answered by it, and — unless it accepted — answered by the agency. */
export function requestDone(r: Reservation, stay: Stay, item: RequestItem) {
  const reply = replyFor(r, stay, item)
  return (
    Boolean(sentFor(r, stay, item)) &&
    isAnswered(reply) &&
    (reply!.status === 'accepted' || Boolean(agencyOkFor(r, stay, item)))
  )
}

const NO_LABELS = { note: '', general: '' }

/** Requests across the booking not yet asked of the hotel, answered, or (when refused) answered by the agency. */
export function openRequestCount(r: Reservation) {
  return getStays(r).reduce(
    (sum, stay) => sum + stayRequestItems(r, stay, 'ko', NO_LABELS).filter((item) => !requestDone(r, stay, item)).length,
    0,
  )
}

/** Requests across the booking that nobody has marked as asked of the hotel yet. */
export function unsentRequestCount(r: Reservation) {
  return getStays(r).reduce(
    (sum, stay) => sum + stayRequestItems(r, stay, 'ko', NO_LABELS).filter((item) => !sentFor(r, stay, item)).length,
    0,
  )
}

export type OutcomeState = 'needsAgency' | 'agencyOk' | 'retryWaiting'

export interface RequestOutcome {
  stay: Stay
  item: RequestItem
  reply?: RequestReply
  state: OutcomeState
}

/**
 * What the agency sees about its requests the hotel did not simply accept: the hotel's answer waiting for
 * its decision, the ones it accepted as answered, and the ones it asked the hotel again about.
 */
export function requestOutcomes(r: Reservation, lang: Lang, labels: { note: string; general: string }): RequestOutcome[] {
  return getStays(r).flatMap((stay) =>
    stayRequestItems(r, stay, lang, labels).flatMap((item): RequestOutcome[] => {
      const reply = replyFor(r, stay, item)
      if (reply && reply.status !== 'accepted' && isAnswered(reply)) {
        return [{ stay, item, reply, state: agencyOkFor(r, stay, item) ? 'agencyOk' : 'needsAgency' }]
      }
      if (item.retryNote && !isAnswered(reply)) return [{ stay, item, state: 'retryWaiting' }]
      return []
    }),
  )
}

/** Requests waiting for the agency's decision. */
export const agencyDecisionCount = (r: Reservation) =>
  requestOutcomes(r, 'ko', NO_LABELS).filter((o) => o.state === 'needsAgency').length
