import { getStays } from './format'
import { REQUEST_TAG_LABELS } from './i18n'
import type { Lang, Reservation, RequestReply, Stay } from './types'

export interface RequestItem {
  /** A request tag, 'note' (the stay's free-text request) or 'general' (the booking-wide requests). */
  key: string
  label: string
  sig: string
}

/** Every request the hotel of this stay has to answer. */
export function stayRequestItems(r: Reservation, stay: Stay, lang: Lang, labels: { note: string; general: string }): RequestItem[] {
  const hotel = stay.hotelId ?? ''
  const items: RequestItem[] = (stay.requestTags ?? []).map((tag) => ({
    key: tag,
    label: REQUEST_TAG_LABELS[tag]?.[lang] ?? tag,
    sig: `${hotel}|${tag}`,
  }))
  const note = stay.requestNote?.trim()
  if (note) items.push({ key: 'note', label: `${labels.note}: ${note}`, sig: `${hotel}|${note}` })
  const general = r.requests?.trim()
  if (general) items.push({ key: 'general', label: `${labels.general}: ${general}`, sig: `${hotel}|${general}` })
  return items
}

/** The hotel's answer to a request, if it still matches the request as it now stands. */
export function replyFor(r: Reservation, stay: Stay, item: RequestItem): RequestReply | undefined {
  const reply = r.negotiation?.[stay.id]?.requestReplies?.[item.key]
  return reply && reply.sig === item.sig ? reply : undefined
}

/** Accepted, or declined / offered otherwise with the hotel's answer written down. */
export function isAnswered(reply?: RequestReply) {
  return Boolean(reply && (reply.status === 'accepted' || reply.note?.trim()))
}

const NO_LABELS = { note: '', general: '' }

/** Requests across the booking still waiting for the hotel's answer. */
export function openRequestCount(r: Reservation) {
  return getStays(r).reduce(
    (sum, stay) => sum + stayRequestItems(r, stay, 'ko', NO_LABELS).filter((item) => !isAnswered(replyFor(r, stay, item))).length,
    0,
  )
}

/** Requests a hotel declined or answered with an alternative: the agency has to know. */
export function requestOutcomes(r: Reservation, lang: Lang, labels: { note: string; general: string }) {
  return getStays(r).flatMap((stay) =>
    stayRequestItems(r, stay, lang, labels).flatMap((item) => {
      const reply = replyFor(r, stay, item)
      return reply && reply.status !== 'accepted' && isAnswered(reply) ? [{ stay, item, reply }] : []
    }),
  )
}
