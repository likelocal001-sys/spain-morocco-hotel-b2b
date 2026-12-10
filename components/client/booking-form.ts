import { createStayDraft, type StayDraft } from '@/components/client/stay-editor'
import { NOTE_REQUIRED } from '@/lib/conditions'
import { DEFAULT_BLOCK } from '@/lib/pax-files'
import { addDays, getStays, nightsBetween } from '@/lib/format'
import { CITIES, type Dict } from '@/lib/i18n'
import { canonicalCity } from '@/lib/city-match'
import type { NewReservationInput } from '@/lib/store'
import type { AttachedFile, Reservation, RoomCounts, SpecialCondition, Stay } from '@/lib/types'

export function initialForm(reservation?: Reservation) {
  if (reservation) {
    return {
      groupName: reservation.groupName,
      stays: getStays(reservation).map<StayDraft>((s) => ({
        id: s.id,
        city: s.city,
        checkIn: s.checkIn,
        checkOut: s.checkOut,
        stars: String(s.stars),
        hotelId: s.hotelId ?? 'none',
        customCity: !(CITIES as string[]).includes(s.city),
        requestTags: s.requestTags ?? [],
        requestNote: s.requestNote ?? '',
        noteOpen: Boolean(s.requestNote?.trim()),
      })),
      rooms: { ...reservation.rooms } as RoomCounts,
      breakfast: reservation.breakfast,
      requests: reservation.requests ?? '',
      productUrl: reservation.productUrl ?? '',
      roomingList: reservation.roomingList as AttachedFile | undefined,
      specialConditions: (reservation.specialConditions ?? []) as SpecialCondition[],
    }
  }
  return {
    groupName: '',
    stays: [createStayDraft(addDays(new Date(), 30))] as StayDraft[],
    // Every new group starts with the standard block asked of the hotels.
    rooms: { ...DEFAULT_BLOCK } as RoomCounts,
    breakfast: true,
    requests: '',
    productUrl: '',
    roomingList: undefined as AttachedFile | undefined,
    specialConditions: [] as SpecialCondition[],
  }
}

export type BookingFormState = ReturnType<typeof initialForm>

export function formNights(form: BookingFormState) {
  return form.stays.reduce((sum, s) => sum + nightsBetween(s.checkIn, s.checkOut), 0)
}

export function formRooms(form: BookingFormState) {
  return form.rooms.single + form.rooms.twin + form.rooms.triple
}

/** Validates a booking form and turns it into the payload for a new or edited reservation. */
export function buildBookingInput(
  form: BookingFormState,
  t: Dict,
  citiesInUse: readonly string[] = [],
): { error: string } | { input: NewReservationInput } {
  if (!form.groupName.trim()) return { error: t.errGroup }
  if (!form.stays.length) return { error: t.errDates }
  if (form.stays.some((s) => !s.city.trim())) return { error: t.errCity }
  if (form.stays.some((s) => nightsBetween(s.checkIn, s.checkOut) <= 0)) return { error: t.errDates }
  if (form.stays.some((s, i) => i > 0 && s.checkIn < form.stays[i - 1].checkOut)) return { error: t.errStayOrder }
  if (formRooms(form) <= 0) return { error: t.errRooms }
  const nights = formNights(form)
  // Same city typed another way (accents, case, Korean/English name) is stored as the existing one.
  const cityOf = (raw: string) => canonicalCity(raw, citiesInUse)
  const itineraryCities = new Set(form.stays.map((s) => cityOf(s.city)))
  const specialConditions: SpecialCondition[] = form.specialConditions.map((c) => ({
    id: c.id,
    kind: c.kind,
    nights: c.nights,
    cities: [...new Set(c.cities.map(cityOf))].filter((city) => itineraryCities.has(city)),
    ...(c.note?.trim() ? { note: c.note.trim() } : {}),
  }))
  if (specialConditions.some((c) => NOTE_REQUIRED.includes(c.kind) && !c.note)) return { error: t.errConditionNote }
  if (specialConditions.some((c) => c.nights > nights)) return { error: t.errConditionNights }

  const stays: Stay[] = form.stays.map((s) => ({
    id: s.id,
    city: cityOf(s.city),
    checkIn: s.checkIn,
    checkOut: s.checkOut,
    stars: Number(s.stars),
    hotelId: s.hotelId === 'none' ? undefined : s.hotelId,
    requestTags: s.requestTags,
    ...(s.requestNote.trim() ? { requestNote: s.requestNote.trim() } : {}),
  }))
  const first = stays[0]
  return {
    input: {
      groupName: form.groupName.trim(),
      checkIn: first.checkIn,
      checkOut: stays[stays.length - 1].checkOut,
      city: first.city,
      hotelId: first.hotelId,
      preferredStars: first.stars,
      stays,
      rooms: form.rooms,
      breakfast: form.breakfast,
      roomingList: form.roomingList,
      requestTags: [...new Set(stays.flatMap((s) => s.requestTags ?? []))],
      requests: form.requests.trim(),
      productUrl: form.productUrl.trim() || undefined,
      specialConditions,
    },
  }
}
