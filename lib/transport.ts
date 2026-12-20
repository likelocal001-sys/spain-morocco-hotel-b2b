import { getStays } from './format'
import { cityFromCode } from './excel-order'
import type { City, Reservation, TransportMode } from './types'

/**
 * How the group gets from one stay to the next, shown as a small icon next to each city.
 * No guessing from distances or city pairs: a mode is shown only when something says so.
 *
 * Order of the sources:
 *  1. what operations set by hand (`legModes`), after reading the order or the product page;
 *  2. the order's SCHEDULE (수배서) for that day: an airport pair ("BCN/GRX"), or a train / ferry / flight
 *     word; a day with a route and none of those is a coach day;
 *  3. the agency's product page (상품 URL), read into `urlLegModes`;
 *  4. nothing says train, ferry or flight: coach (the usual tour day).
 */

export const TRANSPORT_MODES: TransportMode[] = ['bus', 'plane', 'train', 'ferry']

export type LegSource = 'manual' | 'order' | 'url' | 'default'

/** Mode named in the order's schedule text for a move between `from` and `to`, if any. */
export function modeFromScheduleText(route: string, from: City, to: City): TransportMode | undefined {
  const s = route.toUpperCase()
  if (/FERRY|페리|선박|배편|BARCO/.test(s)) return 'ferry'
  // Crossing the Strait written as a route: "GRX - TARIFA - TNG", "ALGECIRAS - TANGER".
  if (/TARIFA|ALGECIRAS|타리파|알헤시라스/.test(s) && /\bTNG\b|TANGER|TANGIER|탕헤르/.test(s)) return 'ferry'
  if (/\bAVE\b|RENFE|TRAIN|TREN|기차|열차|고속철|TGV|떼제베/.test(s)) return 'train'
  if (/국내선|항공|FLIGHT|VUELO/.test(s)) return 'plane'
  // Airport pair "BCN/GRX" (or "BCN / GRX") between the two cities of this move.
  // A stop may sit between the code and the slash: "GRX(CS)/BCN".
  for (const m of s.matchAll(/\b([A-Z]{3})(?:\([A-Z]+\))?\s*\/\s*([A-Z]{3})\b/g)) {
    const a = cityFromCode(m[1])
    const b = cityFromCode(m[2])
    if ((a === from && b === to) || (a === to && b === from)) return 'plane'
    // The day ends flying into the next stay from another city of the tour: "SVQ-RON-GRX(CS)/BCN".
    if (a && b === to && m.index + m[0].length >= s.trimEnd().replace(/\s*\([A-Z0-9]+\)$/, '').length) return 'plane'
  }
  return undefined
}

export interface Leg {
  stayId: string
  from: City
  to: City
  /** Day of the move (check-in of the stay reached). */
  date: string
  mode: TransportMode
  source: LegSource
  /** True when operations chose the mode by hand. */
  manual: boolean
}

/** Mode the order's schedule gives for the move into a stay, or undefined when the order has no line for that day. */
export function modeFromOrder(r: Reservation, from: City, to: City, date: string): TransportMode | undefined {
  const day = r.schedule?.find((d) => d.date === date)
  if (!day?.route.trim()) return undefined
  return modeFromScheduleText(day.route, from, to) ?? 'bus'
}

/** One leg for each stay reached from a different city (stay id → leg). Same-city stays have none. */
export function stayLegs(r: Reservation): Record<string, Leg> {
  const stays = getStays(r)
  const legs: Record<string, Leg> = {}
  for (let i = 1; i < stays.length; i++) {
    const prev = stays[i - 1]
    const stay = stays[i]
    if (prev.city === stay.city) continue
    const manual = r.legModes?.[stay.id]
    const order = manual ? undefined : modeFromOrder(r, prev.city, stay.city, stay.checkIn)
    const url = manual || order ? undefined : r.urlLegModes?.[stay.id]
    const mode = manual ?? order ?? url ?? 'bus'
    legs[stay.id] = {
      stayId: stay.id,
      from: prev.city,
      to: stay.city,
      date: stay.checkIn,
      mode,
      source: manual ? 'manual' : order ? 'order' : url ? 'url' : 'default',
      manual: Boolean(manual),
    }
  }
  return legs
}

/** Arrival and departure flights of the order: the first and last 항공 스케줄 lines. */
export function tripFlights(r: Reservation) {
  const flights = r.flights ?? []
  if (!flights.length) return { arrival: undefined, departure: undefined }
  return {
    arrival: flights[0],
    departure: flights.length > 1 ? flights[flights.length - 1] : undefined,
  }
}
