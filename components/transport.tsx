'use client'

import { Menu } from '@base-ui/react/menu'
import { Bus, CalendarDays, Check, CircleHelp, ExternalLink, Plane, Ship, TrainFront } from 'lucide-react'
import { useAttachmentDownload } from '@/hooks/use-attachment-download'
import { cityLabel } from '@/lib/i18n'
import { useApp } from '@/lib/store'
import { TRANSPORT_MODES, modeFromScheduleText, stayLegs, type Leg } from '@/lib/transport'
import { cn } from '@/lib/utils'
import type { OrderFlight, Reservation, ScheduleDay, TransportMode } from '@/lib/types'

const ICONS = {
  bus: Bus,
  plane: Plane,
  train: TrainFront,
  ferry: Ship,
} as const
/** Bus black, plane red (as asked); train and ferry in their own colours so they never read as a bus. */
const COLORS: Record<TransportMode, string> = {
  bus: 'text-foreground',
  plane: 'text-red-600',
  train: 'text-emerald-700',
  ferry: 'text-sky-700',
}

export function useModeLabel() {
  const { t } = useApp()
  return (mode: TransportMode) =>
    ({
      bus: t.transportBus,
      plane: t.transportPlane,
      train: t.transportTrain,
      ferry: t.transportFerry,
    })[mode]
}

export function TransportIcon({ mode, className, title }: { mode: TransportMode; className?: string; title?: string }) {
  const Icon = ICONS[mode]
  return (
    <Icon
      className={cn('size-3 shrink-0', COLORS[mode], className)}
      fill={mode === 'plane' ? 'currentColor' : 'none'}
      strokeWidth={mode === 'plane' ? 1.5 : 2.25}
      role="img"
      aria-label={title}
      data-mode={mode}
    >
      {title && <title>{title}</title>}
    </Icon>
  )
}

/** Icon for how the group reaches a stay. Operations who can work the booking can change it. */
export function LegIcon({ reservation, leg, editable }: { reservation: Reservation; leg: Leg; editable: boolean }) {
  const { t, lang, updateReservation } = useApp()
  const label = useModeLabel()
  const source =
    leg.source === 'manual' ? t.transportManual : leg.source === 'order' ? t.transportFromOrder : leg.source === 'url' ? t.transportFromUrl : ''
  const title = leg.mode
    ? `${t.transportInto.replace('{city}', cityLabel(leg.to, lang)).replace('{mode}', label(leg.mode))} · ${source}`
    : `${cityLabel(leg.to, lang)} · ${t.transportUnknown}`
  const icon = leg.mode ? (
    <TransportIcon mode={leg.mode} title={title} className={editable ? undefined : 'self-center'} />
  ) : (
    <CircleHelp
      className={cn('size-3 shrink-0 text-muted-foreground/60', !editable && 'self-center')}
      role="img"
      aria-label={title}
      data-mode="unknown"
    >
      <title>{title}</title>
    </CircleHelp>
  )
  if (!editable) return icon
  const choose = (mode: TransportMode | 'auto') => {
    const next = { ...(reservation.legModes ?? {}) }
    if (mode === 'auto') delete next[leg.stayId]
    else next[leg.stayId] = mode
    updateReservation(reservation.id, { legModes: next })
  }
  return (
    <Menu.Root>
      <Menu.Trigger
        title={`${title} — ${t.transportChange}`}
        aria-label={title}
        className={cn('inline-flex shrink-0 items-center self-center rounded-sm p-px hover:bg-muted', leg.manual && 'ring-1 ring-border')}
      >
        {icon}
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Positioner sideOffset={4} align="start" className="z-50">
          <Menu.Popup className="min-w-36 rounded-md border bg-popover p-1 text-xs text-popover-foreground shadow-md">
            {TRANSPORT_MODES.map((mode) => (
              <Menu.Item
                key={mode}
                onClick={() => choose(mode)}
                className="flex cursor-default items-center gap-2 rounded-sm px-2 py-1.5 outline-none data-highlighted:bg-muted"
              >
                <TransportIcon mode={mode} />
                <span className="flex-1">{label(mode)}</span>
                {leg.manual && leg.mode === mode && <Check className="size-3" aria-hidden="true" />}
              </Menu.Item>
            ))}
            <Menu.Item
              onClick={() => choose('auto')}
              className="mt-1 flex cursor-default items-center gap-2 rounded-sm border-t px-2 py-1.5 text-muted-foreground outline-none data-highlighted:bg-muted"
            >
              <span className="flex-1">{t.transportAuto}</span>
              {!leg.manual && <Check className="size-3" aria-hidden="true" />}
            </Menu.Item>
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>
  )
}

/** "ICN → BCN · 10.02 19:00 도착" line for the arrival (or departure) flight. */
export function FlightLine({ flight, kind }: { flight: OrderFlight; kind: 'arrival' | 'departure' }) {
  const { t } = useApp()
  const [from, to] = flight.route.split('/').map((s) => s.trim())
  const [dep, arr] = (flight.time ?? '').split('/').map((s) => s.trim())
  const when = kind === 'arrival' ? arr : dep
  const date = flight.date ? `${flight.date.slice(5, 7)}.${flight.date.slice(8, 10)}` : ''
  return (
    <li className="flex min-w-0 max-w-[15rem] flex-wrap items-center gap-x-1 text-[10px] leading-tight whitespace-normal text-muted-foreground" data-flight={kind}>
      <TransportIcon mode="plane" />
      <span className="font-mono">
        {to ? `${from} → ${to}` : flight.route}
        {flight.flight && ` · ${flight.flight}`}
        {(date || when) && ` · ${[date, when].filter(Boolean).join(' ')}`}
      </span>
      <span>{kind === 'arrival' ? t.flightArrive : t.flightDepart}</span>
    </li>
  )
}

/** Route text with the parts the agency marked in red shown in red. */
function RouteText({ day }: { day: ScheduleDay }) {
  const marks = (day.marks ?? []).filter((m) => day.route.includes(m))
  if (!marks.length) return <>{day.route}</>
  const parts: { text: string; red: boolean }[] = []
  let rest = day.route
  while (rest) {
    let at = -1
    let hit = ''
    for (const m of marks) {
      const i = rest.indexOf(m)
      if (i >= 0 && (at < 0 || i < at)) {
        at = i
        hit = m
      }
    }
    if (at < 0) {
      parts.push({ text: rest, red: false })
      break
    }
    if (at > 0) parts.push({ text: rest.slice(0, at), red: false })
    parts.push({ text: hit, red: true })
    rest = rest.slice(at + hit.length)
  }
  return (
    <>
      {parts.map((p, i) =>
        p.red ? (
          <span key={i} className="font-medium text-red-600 underline underline-offset-2">
            {p.text}
          </span>
        ) : (
          <span key={i}>{p.text}</span>
        ),
      )}
    </>
  )
}

/** Modes used on one schedule day: arrival flight, the move into that day's stay (or the day's drive), departure flight. */
function dayModes(reservation: Reservation, day: ScheduleDay, legs: Record<string, Leg>): TransportMode[] {
  const flights = reservation.flights ?? []
  const pair = /\b[A-Z]{3}\s*\/\s*[A-Z]{3}\b/.test(day.route.toUpperCase())
  const arrival = day.date ? flights[0]?.date === day.date : false
  // Arrival day: the flight, then the bus from the airport to the first hotel.
  if (arrival || (!flights.length && day.day === 1 && pair)) return ['plane', 'bus']
  const modes: TransportMode[] = []
  const leg = Object.values(legs).find((l) => l.date === day.date)
  if (leg?.mode) modes.push(leg.mode)
  else if (day.date && / - /.test(day.route)) modes.push(modeFromScheduleText(day.route, '', '') ?? 'bus')
  const departure = flights.length > 1 ? flights[flights.length - 1].date === day.date : !flights.length && pair
  if (departure && !modes.includes('plane')) modes.push('plane')
  return modes
}

export function ScheduleButton({ reservation, open, onToggle }: { reservation: Reservation; open: boolean; onToggle: () => void }) {
  const { t } = useApp()
  const n = reservation.schedule?.length ?? 0
  if (!n) return null
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-expanded={open}
      className={cn(
        'mt-1 inline-flex w-fit items-center gap-1 rounded-sm border px-1.5 py-0.5 text-left text-[11px] font-semibold',
        open ? 'border-foreground bg-foreground text-background' : 'border-foreground/30 hover:bg-muted',
      )}
    >
      <CalendarDays className="size-3 shrink-0" aria-hidden="true" />
      {t.scheduleBtn.replace('{n}', String(n))}
    </button>
  )
}

/** The order's SCHEDULE table, as the agency wrote it, with the move of each day. */
export function SchedulePanel({ reservation }: { reservation: Reservation }) {
  const { t, lang } = useApp()
  const download = useAttachmentDownload()
  const label = useModeLabel()
  const legs = stayLegs(reservation)
  const days = reservation.schedule ?? []
  const weekday = (iso: string) => {
    const d = new Date(`${iso}T00:00:00Z`).getUTCDay()
    return (lang === 'ko' ? ['일', '월', '화', '수', '목', '금', '토'] : ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb'])[d]
  }
  return (
    <section className="rounded-md border bg-card p-3" aria-label={t.scheduleTitle}>
      <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="text-sm font-semibold">
          {t.scheduleTitle} · {reservation.groupName}
        </h3>
        <div className="flex flex-wrap items-center gap-3 text-[11px] text-muted-foreground">
          <span>{t.scheduleSource}</span>
          {reservation.orderFile && (
            <button
              type="button"
              onClick={() => reservation.orderFile && download(reservation.orderFile)}
              className="inline-flex items-center gap-1 font-medium text-brand hover:underline"
            >
              {t.scheduleOpenFile}
              <ExternalLink className="size-3" aria-hidden="true" />
            </button>
          )}
        </div>
      </div>
      <table className="w-full table-fixed border-collapse text-xs">
        <thead>
          <tr className="border-b text-left text-[11px] text-muted-foreground">
            <th className="w-14 py-1 pr-2 font-medium">{t.scheduleDay}</th>
            <th className="w-24 py-1 pr-2 font-medium">{t.scheduleDate}</th>
            <th className="w-14 py-1 pr-2 font-medium">{t.scheduleMove}</th>
            <th className="py-1 pr-2 font-medium">{t.scheduleRoute}</th>
            <th className="w-32 py-1 font-medium">{t.scheduleFlight}</th>
          </tr>
        </thead>
        <tbody>
          {days.map((day) => (
            <tr key={`${day.day}-${day.date}`} className="border-b align-top last:border-0">
              <td className="py-1.5 pr-2 font-mono font-semibold whitespace-nowrap">
                {t.scheduleDay} {day.day}
              </td>
              <td className="py-1.5 pr-2 font-mono whitespace-nowrap">
                {day.date ? `${day.date.slice(5, 7)}/${day.date.slice(8, 10)} (${weekday(day.date)})` : ''}
              </td>
              <td className="py-1.5 pr-2">
                <span className="flex items-center gap-1">
                  {dayModes(reservation, day, legs).map((m) => (
                    <TransportIcon key={m} mode={m} title={label(m)} />
                  ))}
                </span>
              </td>
              <td className="py-1.5 pr-2 break-words whitespace-normal">
                <RouteText day={day} />
              </td>
              <td className="py-1.5 font-mono whitespace-nowrap">{day.time ?? ''}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {days.some((d) => d.marks?.length) && <p className="mt-2 text-[11px] text-muted-foreground">{t.scheduleMarks}</p>}
    </section>
  )
}
