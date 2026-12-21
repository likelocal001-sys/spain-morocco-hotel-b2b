import type { Hotel } from '@/lib/types'

/**
 * Hotels whose groups are handled by a wholesaler (HOTUSA, LUSANOVA). We may not write to these
 * hotels directly: every request goes through the wholesaler's group desk.
 */
export const HOTEL_MANAGERS = ['HOTUSA', 'LUSANOVA'] as const
export type HotelManager = (typeof HOTEL_MANAGERS)[number]

export const isHotelManager = (v: unknown): v is HotelManager => HOTEL_MANAGERS.includes(v as HotelManager)

/** The wholesaler that handles this hotel, if any. */
export const hotelManager = (h: Pick<Hotel, 'managedBy'> | null | undefined): HotelManager | undefined =>
  isHotelManager(h?.managedBy) ? h.managedBy : undefined

/** No email may go straight to this hotel. */
export const directMailBlocked = (h: Pick<Hotel, 'managedBy'> | null | undefined) => Boolean(hotelManager(h))

/** The hotel's contact addresses we may write to: none when a wholesaler handles it. */
export const hotelMailRecipients = (h: Pick<Hotel, 'managedBy' | 'contacts'> | null | undefined): string[] =>
  !h || directMailBlocked(h) ? [] : (h.contacts ?? []).map((c) => c.email?.trim() ?? '').filter(Boolean)

/** Stored as the receipt email's recipient when it was held back because a wholesaler handles the hotel. */
export const managedMailMark = (m: HotelManager) => `managed:${m}`
export const managedFromMark = (to: string | null | undefined): HotelManager | undefined => {
  const m = to?.startsWith('managed:') ? to.slice('managed:'.length) : undefined
  return isHotelManager(m) ? m : undefined
}
