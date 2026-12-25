import type { Hotel } from '@/lib/types'

/**
 * Hotels whose groups are handled by a wholesaler (HOTUSA, LUSANOVA). We may not write to these
 * hotels directly: every request goes through the wholesaler's group desk.
 */
export const HOTEL_MANAGERS = ['HOTUSA', 'LUSANOVA'] as const
export type HotelManager = (typeof HOTEL_MANAGERS)[number]

export const isHotelManager = (v: unknown): v is HotelManager => HOTEL_MANAGERS.includes(v as HotelManager)

/**
 * Mail domains of the wholesalers and of the HOTUSA group's own chains (Eurostars, Exe): an address on one of
 * these means the hotel is handled by that wholesaler even when nobody set "관리 회사" on the hotel.
 */
export function managerOfEmail(email: string | null | undefined): HotelManager | undefined {
  const domain = email?.trim().toLowerCase().split('@')[1] ?? ''
  if (!domain) return undefined
  if (domain === 'lusanova.pt' || domain.endsWith('.lusanova.pt')) return 'LUSANOVA'
  if (/hotusa/.test(domain) || /^(eurostars|exe|hotelexe)[\w-]*\.(com|es|pt)$/.test(domain)) return 'HOTUSA'
  return undefined
}

/** The first wholesaler any of these addresses belongs to. */
export const managerOfEmails = (emails: readonly (string | null | undefined)[]): HotelManager | undefined =>
  emails.map(managerOfEmail).find(Boolean)

type ManagedPick = Pick<Hotel, 'managedBy'> & { contacts?: Hotel['contacts'] }

/** The wholesaler that handles this hotel, if any: the hotel's setting, else one of its contact addresses. */
export const hotelManager = (h: ManagedPick | null | undefined): HotelManager | undefined =>
  isHotelManager(h?.managedBy) ? h.managedBy : managerOfEmails((h?.contacts ?? []).map((c) => c.email))

/** No email may go straight to this hotel. */
export const directMailBlocked = (h: ManagedPick | null | undefined) => Boolean(hotelManager(h))

/** The hotel's contact addresses we may write to: none when a wholesaler handles it. */
export const hotelMailRecipients = (h: Pick<Hotel, 'managedBy' | 'contacts'> | null | undefined): string[] =>
  !h || directMailBlocked(h) ? [] : (h.contacts ?? []).map((c) => c.email?.trim() ?? '').filter(Boolean)

/** Stored as the receipt email's recipient when it was held back because a wholesaler handles the hotel. */
export const managedMailMark = (m: HotelManager) => `managed:${m}`
export const managedFromMark = (to: string | null | undefined): HotelManager | undefined => {
  const m = to?.startsWith('managed:') ? to.slice('managed:'.length) : undefined
  return isHotelManager(m) ? m : undefined
}
