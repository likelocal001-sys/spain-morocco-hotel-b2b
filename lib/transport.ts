import { getStays } from './format'
import { cityFromCode } from './excel-order'
import type { City, Reservation, TransportMode } from './types'

/**
 * How the group gets from one stay to the next, shown as a small icon next to each city.
 *
 * Order of the rules:
 *  1. what operations set by hand (`legModes`);
 *  2. into or out of Tanger: ferry (Tarifa / Algeciras crossing);
 *  3. the order's SCHEDULE for that day: an airport pair ("BCN/GRX"), or a train / ferry / flight word;
 *  4. Madrid ↔ Barcelona moved in one day: train (AVE);
 *  5. Spain/Portugal/France ↔ Morocco not through Tanger: ferry when the crossing is by road, plane when far;
 *  6. a long hop (straight line ≥ 650 km, e.g. Barcelona → Granada): domestic flight;
 *  7. otherwise: bus.
 */

export const TRANSPORT_MODES: TransportMode[] = ['bus', 'plane', 'train', 'ferry']

/** Rough city centres (lat, lon), enough to tell a bus day from a flight. */
const COORDS: Record<string, [number, number]> = {
  Madrid: [40.42, -3.7],
  Barcelona: [41.39, 2.17],
  Sevilla: [37.39, -5.99],
  Granada: [37.18, -3.6],
  Valencia: [39.47, -0.38],
  Toledo: [39.86, -4.03],
  Malaga: [36.72, -4.42],
  Zaragoza: [41.65, -0.89],
  Lisboa: [38.72, -9.14],
  Fatima: [39.63, -8.67],
  Porto: [41.15, -8.61],
  Lleida: [41.62, 0.62],
  Cordoba: [37.88, -4.78],
  Ronda: [36.74, -5.17],
  Segovia: [40.95, -4.12],
  Salamanca: [40.97, -5.66],
  Bilbao: [43.26, -2.93],
  'San Sebastian': [43.32, -1.98],
  'Santiago de Compostela': [42.88, -8.54],
  Andorra: [42.51, 1.52],
  Faro: [37.02, -7.93],
  Coimbra: [40.21, -8.43],
  Nice: [43.7, 7.27],
  Avignon: [43.95, 4.81],
  Marseille: [43.3, 5.37],
  Montpellier: [43.61, 3.88],
  Nimes: [43.84, 4.36],
  Arles: [43.68, 4.63],
  Carcassonne: [43.21, 2.35],
  Toulouse: [43.6, 1.44],
  Lourdes: [43.09, -0.05],
  Paris: [48.86, 2.35],
  Tanger: [35.76, -5.83],
  Casablanca: [33.57, -7.59],
  Rabat: [34.02, -6.84],
  Fes: [34.03, -5.0],
  Marrakech: [31.63, -8.01],
  Chefchaouen: [35.17, -5.27],
  Meknes: [33.9, -5.55],
  Ouarzazate: [30.92, -6.89],
}

const MOROCCO = new Set(['Tanger', 'Casablanca', 'Rabat', 'Fes', 'Marrakech', 'Chefchaouen', 'Meknes', 'Ouarzazate'])

/** Straight-line distance in km, or undefined when a city is not known. */
export function distanceKm(a: City, b: City): number | undefined {
  const p = COORDS[a]
  const q = COORDS[b]
  if (!p || !q) return undefined
  const rad = Math.PI / 180
  const dLat = (q[0] - p[0]) * rad
  const dLon = (q[1] - p[1]) * rad
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(p[0] * rad) * Math.cos(q[0] * rad) * Math.sin(dLon / 2) ** 2
  return 6371 * 2 * Math.asin(Math.sqrt(h))
}

const FLIGHT_KM = 650
const ROAD_CROSSING_KM = 700

/** Mode named in the order's schedule text for a move between `from` and `to`, if any. */
export function modeFromScheduleText(route: string, from: City, to: City): TransportMode | undefined {
  const s = route.toUpperCase()
  if (/FERRY|페리|선박|배편|BARCO/.test(s)) return 'ferry'
  if (/\bAVE\b|RENFE|TRAIN|TREN|기차|열차|고속철|TGV|떼제베/.test(s)) return 'train'
  if (/국내선|항공|FLIGHT|VUELO/.test(s)) return 'plane'
  // Airport pair "BCN/GRX" (or "BCN / GRX") between the two cities of this move.
  for (const m of s.matchAll(/\b([A-Z]{3})\s*\/\s*([A-Z]{3})\b/g)) {
    const a = cityFromCode(m[1])
    const b = cityFromCode(m[2])
    if ((a === from && b === to) || (a === to && b === from)) return 'plane'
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
  /** True when operations chose the mode by hand. */
  manual: boolean
}

/** Automatic guess for a move between two cities on `date`. `sameDay`: the group sleeps in `from` the night before. */
export function guessMode(from: City, to: City, opts: { sameDay: boolean; scheduleText?: string }): TransportMode {
  if (from === 'Tanger' || to === 'Tanger') return 'ferry'
  const named = opts.scheduleText ? modeFromScheduleText(opts.scheduleText, from, to) : undefined
  if (named) return named
  const pair = [from, to].sort().join('|')
  if (pair === 'Barcelona|Madrid' && opts.sameDay) return 'train'
  const km = distanceKm(from, to)
  if (MOROCCO.has(from) !== MOROCCO.has(to) && COORDS[from] && COORDS[to]) {
    return km !== undefined && km < ROAD_CROSSING_KM ? 'ferry' : 'plane'
  }
  if (km !== undefined && km >= FLIGHT_KM) return 'plane'
  return 'bus'
}

/** One leg for each stay reached from a different city (stay id → leg). Same-city stays have none. */
export function stayLegs(r: Reservation): Record<string, Leg> {
  const stays = getStays(r)
  const legs: Record<string, Leg> = {}
  for (let i = 1; i < stays.length; i++) {
    const prev = stays[i - 1]
    const stay = stays[i]
    if (prev.city === stay.city) continue
    const day = r.schedule?.find((d) => d.date === stay.checkIn)
    const manual = r.legModes?.[stay.id]
    legs[stay.id] = {
      stayId: stay.id,
      from: prev.city,
      to: stay.city,
      date: stay.checkIn,
      mode:
        manual ??
        guessMode(prev.city, stay.city, {
          sameDay: prev.checkOut === stay.checkIn,
          scheduleText: day?.route,
        }),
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
