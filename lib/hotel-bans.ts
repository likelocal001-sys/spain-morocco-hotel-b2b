// Hotels an agency does not allow. Groups are told apart by their name: the first word is the brand
// ("TON 0305 02 TW" → TON, "KCT 0319 LM" → KCT) and the last word the product code (TW). A hotel banned for
// TON may still be allowed for some codes ("TON TW" in the agency's list).
import type { Hotel, HotelBan, HotelBanChange } from './types'

/** The brands we work with, offered first in the hotel form. */
export const BAN_BRANDS = ['TON', 'KCT'] as const

/** Brand of a group name: its first word, letters only, upper case. */
export function groupBrand(name: string): string {
  return name.trim().match(/^([A-Za-z]{2,})\b/)?.[1].toUpperCase() ?? ''
}

/** Product code of a group name: its last word when it is letters only (not the brand itself). */
export function groupCode(name: string): string {
  const words = name.trim().split(/\s+/)
  if (words.length < 2) return ''
  const last = words[words.length - 1]
  return /^[A-Za-z]{1,6}$/.test(last) ? last.toUpperCase() : ''
}

/** "TW, ky  KTW" → ['TW', 'KY', 'KTW'] (an optional brand prefix such as "TON TW" is dropped). */
export function parseCodes(text: string, brand: string): string[] {
  const out: string[] = []
  for (const raw of text.toUpperCase().split(/[,;/\n]+/)) {
    const words = raw.trim().split(/\s+/).filter(Boolean)
    const code = words.length > 1 && words[0] === brand ? words[words.length - 1] : words.join('')
    if (code && /^[A-Z]{1,6}$/.test(code) && !out.includes(code)) out.push(code)
  }
  return out
}

/** The ban that keeps this group out of this hotel, if any. */
export function banFor(hotel: Pick<Hotel, 'bans'> | undefined, groupName: string): HotelBan | undefined {
  if (!hotel?.bans?.length) return undefined
  const brand = groupBrand(groupName)
  if (!brand) return undefined
  const code = groupCode(groupName)
  return hotel.bans.find((b) => b.brand === brand && !(code && b.except?.includes(code)))
}

export const isBanned = (hotel: Pick<Hotel, 'bans'> | undefined, groupName: string) => Boolean(banFor(hotel, groupName))

/** "TON" or "TON (TW 제외)". */
export function banLabel(ban: HotelBan, exceptWord: string) {
  return ban.except?.length ? `${ban.brand} (${ban.except.join(', ')} ${exceptWord})` : ban.brand
}

/** What changed between the saved bans and the form, for the history. */
export function banChanges(before: HotelBan[] = [], after: HotelBan[] = [], at: string, by: string): HotelBanChange[] {
  const out: HotelBanChange[] = []
  const key = (b?: HotelBan) => (b?.except ?? []).slice().sort().join(',')
  for (const b of after) {
    const old = before.find((x) => x.brand === b.brand)
    if (!old) out.push({ at, by, brand: b.brand, action: 'ban', except: b.except })
    else if (key(old) !== key(b)) out.push({ at, by, brand: b.brand, action: 'edit', except: b.except })
  }
  for (const b of before) if (!after.some((x) => x.brand === b.brand)) out.push({ at, by, brand: b.brand, action: 'lift' })
  return out
}
