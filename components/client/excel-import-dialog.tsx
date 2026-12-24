'use client'

import { Fragment, useMemo, useState } from 'react'
import { AlertTriangle, ArrowLeft, CheckCircle2, FileSpreadsheet, PenLine, RefreshCw, ShieldAlert, Upload, XCircle } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { ProductUrlText } from '@/components/product-url'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { buildBookingInput, formNights, formRooms, initialForm, type BookingFormState } from '@/components/client/booking-form'
import {
  findExistingBooking,
  mergeOrderForm,
  nearbyBookings,
  orderChanges,
  type MatchHow,
  type OrderChange,
} from '@/components/client/order-update'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { editableView, needsApproval } from '@/lib/proposal'
import type { NewReservationInput } from '@/lib/store'
import { NewBookingDialog } from '@/components/client/new-booking-dialog'
import { describeCondition } from '@/lib/conditions'
import { orderRooms } from '@/lib/pax-files'
import {
  parseOrderWorkbook,
  type Evidence,
  type ExcelArea,
  type ExcelNight,
  type OrderWarning,
  type ParsedOrder,
} from '@/lib/excel-order'
import { addDays, formatShortDate } from '@/lib/format'
import { CITIES, REQUEST_TAGS, REQUEST_TAG_LABELS, cityLabel } from '@/lib/i18n'
import { canonicalCity, resolveCity, suggestCities } from '@/lib/city-match'
import { useCitiesInUse } from '@/components/city-input'
import { useApp } from '@/lib/store'
import { cn } from '@/lib/utils'
import type { AttachedFile, OrderFlight, RequestTag, Reservation, RoomCounts, ScheduleDay } from '@/lib/types'
import { uploadAttachment } from '@/lib/attachments'
import type { StayDraft } from '@/components/client/stay-editor'

interface ImportItem {
  key: string
  sheet: string
  include: boolean
  form: BookingFormState
  hotelText: string
  excelNights: ExcelNight[]
  area: ExcelArea
  evidence: Evidence[]
  stars: number
  warnings: OrderWarning[]
  /** SCHEDULE table and flights of the sheet, saved with the booking for operations. */
  schedule: ScheduleDay[]
  flights: OrderFlight[]
  duplicate: boolean
  /** Booking this sheet updates ('' = a new booking): the agency uploading its order Excel again. */
  target: string
  match?: MatchHow
  /** Set after ordering. */
  result?: { id: string; updated?: boolean } | { failed: true }
}

const NEW_BOOKING = 'new'

/** What placing an item does: a new booking, or the update of an existing one with the sheet laid over it. */
interface Plan {
  existing?: Reservation
  form: BookingFormState
  built: { error: string } | { input: NewReservationInput }
  changes: OrderChange[]
}

type Step = 'upload' | 'review' | 'confirm' | 'done'

const ROOM_KEYS: { key: keyof RoomCounts; label: string }[] = [
  { key: 'single', label: 'S' },
  { key: 'twin', label: 'T' },
  { key: 'triple', label: 'Tr' },
]

function toForm(order: ParsedOrder, citiesInUse: readonly string[]): BookingFormState {
  return {
    groupName: order.groupName,
    stays: order.stays.map((s) => ({
      id: Math.random().toString(36).slice(2, 10),
      city: canonicalCity(s.city, citiesInUse),
      checkIn: s.checkIn,
      checkOut: s.checkOut,
      stars: String(s.stars),
      hotelId: 'none',
      customCity: !(CITIES as string[]).includes(canonicalCity(s.city, citiesInUse)),
      requestTags: [],
      requestNote: s.note ?? '',
      noteOpen: Boolean(s.note),
    })),
    // Standard block requested from the hotels when the order arrives; a head count already on the order that
    // needs more twins (guests ÷ 2 rounded up + 2 spare) asks for them at once. Status sheets / rooming lists follow.
    rooms: orderRooms(order.pax),
    breakfast: true,
    // The title line is the product page link: kept apart from the requests so it never reaches hotel emails.
    requests: '',
    productUrl: order.title.trim(),
    roomingList: undefined,
    specialConditions: order.conditions,
  }
}

const WEEKDAYS = { ko: ['일', '월', '화', '수', '목', '금', '토'], es: ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb'] }

function nightDates(checkIn: string, checkOut: string) {
  const out: string[] = []
  for (let d = checkIn; d < checkOut; d = addDays(new Date(`${d}T00:00:00`), 1)) out.push(d)
  return out
}

/** How the current stays compare with the nights written in the Excel HOTEL table. */
export function compareWithExcel(form: BookingFormState, excelNights: ExcelNight[]) {
  const byDate = new Map(excelNights.map((n) => [n.date, n]))
  const covered = new Set<string>()
  let mismatches = 0
  const stays = form.stays.map((s) => ({
    stay: s,
    nights: nightDates(s.checkIn, s.checkOut).map((date) => {
      covered.add(date)
      const excel = byDate.get(date)
      const ok = Boolean(excel && excel.city === s.city)
      if (!ok) mismatches++
      return { date, excel, ok }
    }),
  }))
  const onlyInExcel = excelNights.filter((n) => !covered.has(n.date))
  return { stays, onlyInExcel, mismatches: mismatches + onlyInExcel.length }
}

/** Stay-by-stay dates with every night checked against the Excel row of the same date. */
function StayCheckTable({
  form,
  excelNights,
  onChangeStay,
}: {
  form: BookingFormState
  excelNights: ExcelNight[]
  /** Omit for a read-only table. */
  onChangeStay?: (id: string, patch: Partial<StayDraft>) => void
}) {
  const { t, lang } = useApp()
  const [openId, setOpenId] = useState<string | null>(null)
  const day = (iso: string) =>
    `${formatShortDate(iso, lang)}(${WEEKDAYS[lang][new Date(`${iso}T00:00:00Z`).getUTCDay()]})`
  const { stays, onlyInExcel, mismatches } = compareWithExcel(form, excelNights)
  return (
    <div className="flex flex-col gap-1.5">
      <div className="overflow-x-auto rounded-md border">
        <table className="w-full min-w-[560px] text-sm">
          <thead className="bg-muted/50 text-xs text-muted-foreground">
            <tr>
              <th className="px-2.5 py-1.5 text-left font-medium">{t.city}</th>
              <th className="px-2.5 py-1.5 text-left font-medium">{t.importCheckInOut}</th>
              <th className="px-2.5 py-1.5 text-right font-medium">{t.importNights}</th>
              <th className="px-2.5 py-1.5 text-left font-medium">{t.importExcelCheck}</th>
              <th className="px-2.5 py-1.5 text-left font-medium">{t.requests}</th>
            </tr>
          </thead>
          <tbody className="divide-y">
            {stays.map(({ stay, nights }) => (
              <Fragment key={stay.id}>
              <tr className={cn(nights.some((n) => !n.ok) && 'bg-destructive/[0.05]')}>
                <td className="px-2.5 py-1.5 align-top font-medium whitespace-nowrap">
                  {cityLabel(stay.city, lang)}
                  <span className="ml-1 text-xs font-normal text-muted-foreground">{stay.stars}★</span>
                </td>
                <td className="px-2.5 py-1.5 align-top font-mono text-xs whitespace-nowrap">
                  {day(stay.checkIn)} → {day(stay.checkOut)}
                </td>
                <td className="px-2.5 py-1.5 text-right align-top font-mono text-xs">
                  {nights.length}
                  {t.nightsUnit}
                </td>
                <td className="px-2.5 py-1.5">
                  <div className="flex flex-wrap gap-1">
                    {nights.map((n) => (
                      <span
                        key={n.date}
                        className={cn(
                          'rounded-sm px-1.5 py-0.5 font-mono text-[11px]',
                          n.ok ? 'bg-success/10 text-success' : 'bg-destructive/15 font-semibold text-destructive',
                        )}
                      >
                        {day(n.date)} {n.excel ? n.excel.region : t.importNotInExcel} {n.ok ? '✓' : '✗'}
                      </span>
                    ))}
                  </div>
                </td>
                <td className="px-2.5 py-1.5 align-top">
                  <div className="flex flex-wrap items-center gap-1">
                    {stay.requestTags.map((tag) => (
                      <span key={tag} className="rounded-sm bg-warning/20 px-1.5 py-0.5 text-[11px] text-warning-foreground">
                        {REQUEST_TAG_LABELS[tag][lang]}
                      </span>
                    ))}
                    {stay.requestNote.trim() && (
                      <span className="rounded-sm bg-warning/20 px-1.5 py-0.5 text-[11px] text-warning-foreground">
                        {stay.requestNote.trim()}
                      </span>
                    )}
                    {onChangeStay && (
                      <Button
                        type="button"
                        size="xs"
                        variant={openId === stay.id ? 'secondary' : 'outline'}
                        aria-expanded={openId === stay.id}
                        onClick={() => setOpenId(openId === stay.id ? null : stay.id)}
                      >
                        <PenLine aria-hidden="true" />
                        {t.importAddRequest}
                      </Button>
                    )}
                  </div>
                </td>
              </tr>
              {onChangeStay && openId === stay.id && (
                <tr className="bg-secondary/40">
                  <td colSpan={5} className="px-2.5 py-2">
                    <div className="flex flex-col gap-2">
                      <div className="flex flex-wrap gap-1.5" role="group" aria-label={`${cityLabel(stay.city, lang)} · ${t.requests}`}>
                        {REQUEST_TAGS.map((tag: RequestTag) => {
                          const on = stay.requestTags.includes(tag)
                          return (
                            <button
                              key={tag}
                              type="button"
                              aria-pressed={on}
                              onClick={() =>
                                onChangeStay(stay.id, {
                                  requestTags: on ? stay.requestTags.filter((x) => x !== tag) : [...stay.requestTags, tag],
                                })
                              }
                              className={cn(
                                'rounded-full border px-2.5 py-1 text-xs transition-colors',
                                on ? 'border-primary bg-primary text-primary-foreground' : 'bg-card hover:bg-muted',
                              )}
                            >
                              {REQUEST_TAG_LABELS[tag][lang]}
                            </button>
                          )
                        })}
                      </div>
                      <Input
                        value={stay.requestNote}
                        placeholder={t.importRequestNotePh}
                        aria-label={`${cityLabel(stay.city, lang)} · ${t.importRequestNotePh}`}
                        onChange={(e) => onChangeStay(stay.id, { requestNote: e.target.value, noteOpen: true })}
                        className="h-8 bg-card"
                      />
                    </div>
                  </td>
                </tr>
              )}
              </Fragment>
            ))}
          </tbody>
        </table>
      </div>
      {onlyInExcel.length > 0 && (
        <p className="text-xs font-medium text-destructive">
          {t.importOnlyInExcel}: {onlyInExcel.map((n) => `${day(n.date)} ${n.region}`).join(', ')}
        </p>
      )}
      <p className={cn('text-xs font-semibold', mismatches ? 'text-destructive' : 'text-success')}>
        {mismatches ? t.importMismatch.replace('{n}', String(mismatches)) : t.importAllMatch}
      </p>
    </div>
  )
}

/** "F34", "F35", … "F41" → "F34~F41". */
function compactCells(cells: string[]) {
  const parsed = cells.map((a) => ({ col: a.replace(/\d+$/, ''), row: Number(a.replace(/^[A-Z]+/, '')) }))
  const out: string[] = []
  for (let i = 0; i < parsed.length; i++) {
    let j = i
    while (j + 1 < parsed.length && parsed[j + 1].col === parsed[i].col && parsed[j + 1].row === parsed[j].row + 1) j++
    out.push(j > i ? `${parsed[i].col}${parsed[i].row}~${parsed[j].col}${parsed[j].row}` : `${parsed[i].col}${parsed[i].row}`)
    i = j
  }
  return out.join(', ')
}

function Highlighted({ text, snippets }: { text: string; snippets: string[] }) {
  const list = snippets.filter(Boolean)
  if (!list.length) return <>{text}</>
  const re = new RegExp(`(${list.map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})`, 'gi')
  return (
    <>
      {text.split(re).map((part, i) =>
        list.some((s) => s.toLowerCase() === part.toLowerCase()) ? (
          <mark key={i} className="rounded-sm bg-yellow-300 px-0.5 font-semibold text-black">
            {part}
          </mark>
        ) : (
          <span key={i}>{part}</span>
        ),
      )}
    </>
  )
}

/** The HOTEL table region as it appears in the sheet, with row numbers, column letters and merged cells. */
function ExcelAreaView({ area, sheet, snippets }: { area: ExcelArea; sheet: string; snippets: string[] }) {
  const { t } = useApp()
  return (
    <figure className="flex flex-col gap-1">
      <figcaption className="flex items-center gap-1.5 text-xs font-medium">
        <FileSpreadsheet className="size-3.5 text-success" aria-hidden="true" />
        {t.importExcelOriginal} · {t.importSheet} {sheet}
      </figcaption>
      <div className="overflow-x-auto rounded-md border border-[#c6c6c6] bg-white text-black">
        <table className="w-full border-collapse font-sans text-[12px]">
          <thead>
            <tr className="bg-[#f3f3f3] text-[11px] text-[#666]">
              <th className="w-9 border border-[#d4d4d4] px-1 font-normal" />
              {area.columns.map((c) => (
                <th key={c} className="border border-[#d4d4d4] px-1 py-0.5 font-normal">
                  {c}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {area.rows.map((row) => (
              <tr key={row.rowNumber}>
                <th className="border border-[#d4d4d4] bg-[#f3f3f3] px-1 text-[11px] font-normal text-[#666]">
                  {row.rowNumber}
                </th>
                {row.cells.map((cell) => (
                  <td
                    key={cell.addr}
                    rowSpan={cell.rowSpan}
                    colSpan={cell.colSpan}
                    title={cell.addr}
                    className="border border-[#d4d4d4] px-1.5 py-0.5 text-center align-middle whitespace-nowrap"
                  >
                    <Highlighted text={cell.text} snippets={snippets} />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </figure>
  )
}

/** "근거: B13, F34~F41 · PARADOR (1N)" plus the text of matching cells outside the HOTEL table. */
function EvidenceLine({ evidence }: { evidence?: Evidence }) {
  const { t } = useApp()
  if (!evidence) return <span className="text-xs text-muted-foreground">{t.importNoEvidence}</span>
  return (
    <span className="flex flex-col gap-0.5 text-xs text-muted-foreground">
      <span>
        {t.importEvidence}: <mark className="rounded-sm bg-yellow-300 px-0.5 font-semibold text-black">{evidence.snippet}</mark>{' '}
        · {compactCells(evidence.cells)}
      </span>
      {evidence.outside.map((o) => (
        <span key={o.addr} className="font-mono">
          {o.addr}: <Highlighted text={o.text} snippets={[evidence.snippet]} />
        </span>
      ))}
    </span>
  )
}

function ChangeList({ changes, existing }: { changes: OrderChange[]; existing: Reservation }) {
  const { t, lang } = useApp()
  const city = (c: string) => cityLabel(c, lang)
  const range = (a: string, b: string) => `${formatShortDate(a, lang)}–${formatShortDate(b, lang)}`
  const text = (c: OrderChange) => {
    switch (c.kind) {
      case 'stayAdded':
        return `${t.reuploadStayAdded}: ${city(c.city)} ${range(c.checkIn, c.checkOut)}`
      case 'stayRemoved':
        return `${t.reuploadStayRemoved}: ${city(c.city)} ${range(c.checkIn, c.checkOut)}${c.hadHotel ? ` · ${t.reuploadHadHotel}` : ''}`
      case 'stayDates':
        return `${city(c.city)}: ${range(...c.from)} → ${range(...c.to)}`
      case 'stayStars':
        return `${city(c.city)}: ${c.from}★ → ${c.to}★`
      case 'stayNote':
        return `${city(c.city)}: ${t.reuploadNote}`
      case 'conditions':
        return t.reuploadConditions
      case 'schedule':
        return t.reuploadSchedule
      case 'flights':
        return t.reuploadFlights
      case 'productUrl':
        return t.reuploadUrl
      case 'file':
        return t.reuploadFile
    }
  }
  if (!changes.length) return <p className="text-xs text-muted-foreground">{t.reuploadNoChange}</p>
  return (
    <div className="flex flex-col gap-1">
      <ul className="flex flex-col gap-0.5 text-xs">
        {changes.map((c, i) => (
          <li
            key={i}
            className={cn(
              'flex items-center gap-1',
              c.kind === 'stayRemoved' ? 'font-semibold text-destructive' : c.kind === 'file' ? 'text-muted-foreground' : 'font-medium',
            )}
          >
            <RefreshCw className="size-3 shrink-0" aria-hidden="true" />
            {text(c)}
          </li>
        ))}
      </ul>
      {needsApproval(existing) && changes.some((c) => !['schedule', 'flights', 'file', 'productUrl'].includes(c.kind)) && (
        <p className="text-xs text-warning-foreground">{t.reuploadNeedsApproval}</p>
      )}
    </div>
  )
}

function RoomInputs({ rooms, onChange, idPrefix }: { rooms: RoomCounts; onChange: (r: RoomCounts) => void; idPrefix: string }) {
  return (
    <div className="flex items-center gap-1.5">
      {ROOM_KEYS.map(({ key, label }) => (
        <label key={key} htmlFor={`${idPrefix}-${key}`} className="flex items-center gap-1 text-xs text-muted-foreground">
          {label}
          <Input
            id={`${idPrefix}-${key}`}
            type="number"
            inputMode="numeric"
            min={0}
            max={99}
            value={rooms[key] || ''}
            placeholder="0"
            onChange={(e) => onChange({ ...rooms, [key]: Math.min(99, Math.max(0, Number(e.target.value) || 0)) })}
            className="h-7 w-12 px-1 text-center font-mono text-sm tabular-nums"
          />
        </label>
      ))}
    </div>
  )
}

/** Agency uploads its order Excel (one sheet per group), reviews and fixes each group, then places the orders. */
export function ExcelImportDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const { t, lang, reservations, currentAgencyId, addReservation, editReservation } = useApp()
  const citiesInUse = useCitiesInUse()
  const [step, setStep] = useState<Step>('upload')
  const [items, setItems] = useState<ImportItem[]>([])
  const [fileName, setFileName] = useState('')
  /** The uploaded order Excel, kept so each booking can link to it (operations open it from the pipeline). */
  const [orderFile, setOrderFile] = useState<File | null>(null)
  const [failedSheets, setFailedSheets] = useState<string[]>([])
  const [parsing, setParsing] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [editingKey, setEditingKey] = useState<string | null>(null)
  const [bulkRooms, setBulkRooms] = useState<RoomCounts>({ single: 0, twin: 0, triple: 0 })
  const [submitting, setSubmitting] = useState(false)

  const agencyBookings = useMemo(
    () => reservations.filter((r) => r.agencyId === currentAgencyId && r.status !== 'cancelled'),
    [reservations, currentAgencyId],
  )

  const planOf = (item: ImportItem): Plan => {
    const existing = item.target ? agencyBookings.find((r) => r.id === item.target) : undefined
    if (!existing) return { form: item.form, built: buildBookingInput(item.form, t, citiesInUse), changes: [] }
    const form = mergeOrderForm(initialForm(editableView(existing)), item.form)
    const built = buildBookingInput(form, t, citiesInUse)
    return { existing, form, built, changes: 'input' in built ? orderChanges(existing, built.input, item) : [] }
  }
  const plans = new Map(items.map((i) => [i.key, planOf(i)]))
  const plan = (item: ImportItem) => plans.get(item.key)!

  const included = items.filter((i) => i.include && !('id' in (i.result ?? {})))
  const targetCount = new Map<string, number>()
  for (const i of included) if (i.target) targetCount.set(i.target, (targetCount.get(i.target) ?? 0) + 1)
  const problems = new Map(
    items.map((i) => {
      const built = plan(i).built
      if ('error' in built) return [i.key, built.error]
      return [i.key, i.target && (targetCount.get(i.target) ?? 0) > 1 ? t.reuploadSameTarget : null]
    }),
  )
  const updates = included.filter((i) => i.target).length
  const canConfirm = included.length > 0 && included.every((i) => !problems.get(i.key))

  function reset() {
    setStep('upload')
    setItems([])
    setFileName('')
    setOrderFile(null)
    setFailedSheets([])
    setError(null)
    setBulkRooms({ single: 0, twin: 0, triple: 0 })
  }

  function close(o: boolean) {
    if (!o && submitting) return
    onOpenChange(o)
    if (!o) reset()
  }

  function patch(key: string, changes: Partial<ImportItem>) {
    setItems((prev) => prev.map((i) => (i.key === key ? { ...i, ...changes } : i)))
  }

  async function handleFile(file: File | undefined) {
    if (!file) return
    if (!/\.xlsx$/i.test(file.name)) return setError(t.importErrType)
    setError(null)
    setParsing(true)
    try {
      const { orders, failed } = await parseOrderWorkbook(file)
      if (!orders.length) {
        setError(failed.length ? `${t.importErrNothing} (${t.importSheet} ${failed[0].sheet})` : t.importErrNothing)
        return
      }

      setFileName(file.name)
      setOrderFile(file)
      setFailedSheets(failed.map((f) => f.sheet))
      // Sheets of an order already placed update that booking instead of adding it again.
      const taken = new Set<string>()
      setItems(
        orders.map((o) => {
          const found = findExistingBooking(o.groupName, o.stays[0]?.checkIn, agencyBookings.filter((r) => !taken.has(r.id)))
          if (found) taken.add(found.id)
          const existing = found && agencyBookings.find((r) => r.id === found.id)
          const form = toForm(o, citiesInUse)
          const changed =
            !existing ||
            (() => {
              const merged = buildBookingInput(mergeOrderForm(initialForm(editableView(existing)), form), t, citiesInUse)
              return 'error' in merged || orderChanges(existing, merged.input, o).length > 0
            })()
          const duplicate = !found && agencyBookings.some((r) => r.groupName.trim() === o.groupName)
          return {
            key: `${o.sheet}-${Math.random().toString(36).slice(2, 6)}`,
            sheet: o.sheet,
            include: !duplicate && changed,
            form,
            target: found?.id ?? '',
            match: found?.how,
            hotelText: o.hotelText,
            excelNights: o.nights,
            area: o.area,
            evidence: o.evidence,
            schedule: o.schedule,
            flights: o.flights,
            stars: o.stays[0]?.stars ?? 4,
            // A city typed another way than one already in use is no longer unknown.
            warnings: o.warnings.filter((w) => w.code !== 'unknownCity' || !resolveCity(w.value, citiesInUse)),
            duplicate,
          }
        }),
      )
      setStep('review')
    } catch {
      setError(t.importErrRead)
    } finally {
      setParsing(false)
    }
  }

  async function placeOrders() {
    setSubmitting(true)
    let attached: AttachedFile | undefined
    if (orderFile) {
      try {
        attached = await uploadAttachment(orderFile, 'order')
      } catch {
        // The orders still go in; only the link to the original file is missing.
        toast.error(t.uploadFailed)
      }
    }
    let ok = 0
    let updated = 0
    for (const item of included) {
      const { built, existing } = plan(item)
      if ('error' in built) continue
      const fromSheet = {
        ...(item.schedule.length ? { schedule: item.schedule } : {}),
        ...(item.flights.length ? { flights: item.flights } : {}),
      }
      if (existing) {
        // Same booking: the sheet's content goes through the usual edit (approval once hotels are involved);
        // schedule, flights and the new file are saved with it.
        editReservation(existing.id, built.input, { ...fromSheet, ...(attached ? { orderFile: attached, orderSheet: item.sheet } : {}) })
        updated++
        patch(item.key, { result: { id: existing.id, updated: true } })
        continue
      }
      const created = await addReservation(
        attached ? { ...built.input, ...fromSheet, orderFile: attached, orderSheet: item.sheet } : { ...built.input, ...fromSheet },
      )
      if (created) ok++
      patch(item.key, { result: created ? { id: created.id } : { failed: true } })
    }
    setSubmitting(false)
    setStep('done')
    if (ok) toast.success(t.importDoneToast.replace('{n}', String(ok)))
    if (updated) toast.success(t.reuploadDoneToast.replace('{n}', String(updated)))
  }

  const period = (form: BookingFormState) =>
    form.stays.length
      ? `${formatShortDate(form.stays[0].checkIn, lang)} – ${formatShortDate(form.stays[form.stays.length - 1].checkOut, lang)}`
      : ''
  const warningText = (w: OrderWarning) =>
    w.code === 'unknownCity'
      ? `${t.importWarnCity}: ${w.value}${(() => {
          const maybe = suggestCities(w.value, citiesInUse)
          return maybe.length ? ` · ${t.importCityMaybe} ${maybe.map((c) => cityLabel(c, lang)).join(', ')}?` : ''
        })()}`
      : w.code === 'gap' ? `${t.importWarnGap}: ${w.value}` : t.importWarnRef

  const editingItem = items.find((i) => i.key === editingKey)

  return (
    <>
      <Dialog open={open && !editingItem} onOpenChange={close}>
        <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-3xl">
          <DialogHeader>
            <DialogTitle>{t.importTitle}</DialogTitle>
            <DialogDescription>
              {step === 'upload' && t.importDesc}
              {step === 'review' && t.importReviewDesc}
              {step === 'confirm' && t.importConfirmDesc}
              {step === 'done' && t.importDoneDesc}
            </DialogDescription>
          </DialogHeader>

          {step === 'upload' && (
            <div className="flex flex-col gap-3">
              <input
                type="file"
                id="order-excel"
                accept=".xlsx"
                className="sr-only"
                disabled={parsing}
                onChange={(e) => {
                  handleFile(e.target.files?.[0])
                  e.target.value = ''
                }}
              />
              <label
                htmlFor="order-excel"
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault()
                  if (!parsing) handleFile(e.dataTransfer.files?.[0])
                }}
                className="flex cursor-pointer flex-col items-center gap-1.5 rounded-lg border-2 border-dashed border-input px-4 py-10 text-center transition-colors hover:border-primary hover:bg-secondary/40"
              >
                <Upload className="size-6 text-primary" aria-hidden="true" />
                <span className="text-sm font-medium text-primary">{parsing ? t.importReading : t.importChoose}</span>
                <span className="text-xs text-muted-foreground">{t.importHint}</span>
              </label>
              <p className="flex items-start gap-1.5 text-xs text-muted-foreground">
                <RefreshCw className="mt-0.5 size-3 shrink-0" aria-hidden="true" />
                {t.reuploadHint}
              </p>
            </div>
          )}

          {step === 'review' && (
            <div className="flex flex-col gap-3">
              <p className="flex items-center gap-2 text-sm">
                <FileSpreadsheet className="size-4 text-primary" aria-hidden="true" />
                <span className="font-medium">{fileName}</span>
                <span className="text-muted-foreground">
                  · {t.importSheetCount.replace('{n}', String(items.length))}
                </span>
              </p>
              {failedSheets.length > 0 && (
                <p className="rounded-md bg-warning/15 px-3 py-2 text-xs text-warning-foreground">
                  {t.importSkippedSheets}: {failedSheets.join(', ')}
                </p>
              )}

              <div className={cn('flex flex-wrap items-center gap-2 rounded-md border bg-muted/40 px-3 py-2', items.length < 2 && 'hidden')}>
                <span className="text-xs font-medium">{t.importBulkRooms}</span>
                <RoomInputs rooms={bulkRooms} onChange={setBulkRooms} idPrefix="bulk" />
                <Button
                  size="sm"
                  variant="outline"
                  disabled={bulkRooms.single + bulkRooms.twin + bulkRooms.triple === 0}
                  onClick={() =>
                    setItems((prev) => prev.map((i) => (i.include && !i.target ? { ...i, form: { ...i.form, rooms: { ...bulkRooms } } } : i)))
                  }
                >
                  {t.importApplyAll}
                </Button>
              </div>

              <ul className="flex flex-col gap-2">
                {items.filter((i) => !(i.result && 'id' in i.result)).map((item) => {
                  const problem = problems.get(item.key)
                  const { existing, changes } = plan(item)
                  const choices = nearbyBookings(item.form.stays[0]?.checkIn, agencyBookings)
                  if (existing && !choices.includes(existing)) choices.unshift(existing)
                  const targetItems = [
                    { value: NEW_BOOKING, label: t.reuploadAsNew },
                    ...choices.map((r) => ({ value: r.id, label: `${r.groupName} · ${r.id} · ${formatShortDate(r.checkIn, lang)}` })),
                  ]
                  return (
                    <li
                      key={item.key}
                      className={cn(
                        'flex flex-col gap-2 rounded-lg border p-3',
                        !item.include && 'bg-muted/40 opacity-70',
                        item.include && problem && 'border-destructive/50',
                      )}
                    >
                      <div className="flex flex-wrap items-center gap-2">
                        <Checkbox
                          checked={item.include}
                          onCheckedChange={(on) => patch(item.key, { include: Boolean(on) })}
                          aria-label={`${t.importInclude}: ${item.form.groupName}`}
                        />
                        {existing ? (
                          <span className="flex items-center gap-1.5 font-mono text-sm font-semibold">
                            <span className="rounded-sm bg-primary/10 px-1.5 py-0.5 font-sans text-[11px] font-semibold text-primary">
                              {t.reuploadBadge}
                            </span>
                            {existing.groupName}
                          </span>
                        ) : (
                          <Input
                            value={item.form.groupName}
                            onChange={(e) => patch(item.key, { form: { ...item.form, groupName: e.target.value } })}
                            aria-label={t.groupName}
                            className="h-8 w-44 font-mono text-sm font-semibold"
                          />
                        )}
                        <span className="font-mono text-xs text-muted-foreground">
                          {t.importSheet} {item.sheet} · {period(item.form)} · {formNights(item.form)}
                          {t.nightsUnit}
                        </span>
                        <Button
                          size="sm"
                          variant="ghost"
                          className="ml-auto"
                          onClick={() => setEditingKey(item.key)}
                        >
                          <PenLine aria-hidden="true" />
                          {t.importEdit}
                        </Button>
                      </div>
                      <div className="flex flex-wrap items-center gap-2 rounded-md border border-primary/20 bg-secondary/40 px-2.5 py-2">
                        <Label htmlFor={`${item.key}-target`} className="text-xs font-medium">
                          {t.reuploadTarget}
                        </Label>
                        <Select
                          items={targetItems}
                          value={item.target || NEW_BOOKING}
                          onValueChange={(v) => {
                            const target = !v || v === NEW_BOOKING ? '' : String(v)
                            patch(item.key, { target, match: undefined, include: true })
                          }}
                        >
                          <SelectTrigger id={`${item.key}-target`} size="sm" className="min-w-0 flex-1 bg-card sm:max-w-md">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            {targetItems.map((o) => (
                              <SelectItem key={o.value} value={o.value}>
                                {o.label}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                        {item.match && (
                          <span className="text-[11px] text-muted-foreground">
                            {item.match === 'name' ? t.reuploadByName : item.match === 'ref' ? t.reuploadByRef : t.reuploadByDate}
                          </span>
                        )}
                        {existing && (
                          <div className="w-full">
                            <ChangeList changes={changes} existing={existing} />
                          </div>
                        )}
                      </div>
                      {item.form.productUrl && (
                        <p className="flex flex-wrap items-baseline gap-x-2 text-xs">
                          <span className="font-medium text-muted-foreground">{t.productUrl}</span>
                          <ProductUrlText value={item.form.productUrl} />
                        </p>
                      )}
                      <StayCheckTable
                        form={item.form}
                        excelNights={item.excelNights}
                        onChangeStay={(id, changes) =>
                          patch(item.key, {
                            form: { ...item.form, stays: item.form.stays.map((s) => (s.id === id ? { ...s, ...changes } : s)) },
                          })
                        }
                      />
                      <div className="flex flex-col gap-2 rounded-md border bg-muted/30 p-2.5">
                        <span className="text-xs font-semibold">{t.importReadFromExcel}</span>
                        <div className="flex flex-col gap-0.5">
                          <span className="text-sm font-medium">
                            {t.importGrade}: {item.stars}★
                          </span>
                          <EvidenceLine evidence={item.evidence.find((e) => e.target === 'stars')} />
                        </div>
                        {item.form.specialConditions.map((c) => (
                          <div key={c.id} className="flex flex-col gap-0.5">
                            <span className="flex w-fit items-center gap-1 rounded-sm bg-destructive/10 px-2 py-0.5 text-xs font-semibold text-destructive">
                              <ShieldAlert className="size-3" aria-hidden="true" />
                              {describeCondition(c, t, lang)}
                            </span>
                            <EvidenceLine evidence={item.evidence.find((e) => e.target === c.id)} />
                          </div>
                        ))}
                        <ExcelAreaView
                          area={item.area}
                          sheet={item.sheet}
                          snippets={item.evidence.map((e) => e.snippet)}
                        />
                      </div>
                      {existing ? (
                        <p className="text-xs text-muted-foreground">{t.reuploadKeeps}</p>
                      ) : (
                      <div className="flex flex-wrap items-center gap-3">
                        <span className="text-xs font-medium">{t.roomsByType}</span>
                        <RoomInputs
                          rooms={item.form.rooms}
                          onChange={(rooms) => patch(item.key, { form: { ...item.form, rooms } })}
                          idPrefix={item.key}
                        />
                        <span className="text-xs text-muted-foreground">
                          = {formRooms(item.form)}
                          {t.roomsUnit}
                        </span>
                      </div>
                      )}
                      {(item.duplicate || item.warnings.length > 0) && (
                        <ul className="flex flex-col gap-0.5 text-xs text-warning-foreground">
                          {item.duplicate && (
                            <li className="flex items-center gap-1">
                              <AlertTriangle className="size-3" aria-hidden="true" />
                              {t.importDuplicate}
                            </li>
                          )}
                          {item.warnings.map((w, i) => (
                            <li key={i} className="flex items-center gap-1">
                              <AlertTriangle className="size-3" aria-hidden="true" />
                              {warningText(w)}
                            </li>
                          ))}
                        </ul>
                      )}
                      {item.include && problem && (
                        <p className="text-xs font-medium text-destructive">{problem}</p>
                      )}
                    </li>
                  )
                })}
              </ul>
            </div>
          )}

          {step === 'confirm' && (
            <div className="flex flex-col gap-3">
              <ol className="flex flex-col divide-y rounded-lg border">
                {included.map((item, n) => {
                  const { existing, changes, form } = plan(item)
                  return (
                  <li key={item.key} className="flex flex-col gap-1 px-3 py-2.5">
                    <p className="flex flex-wrap items-baseline gap-2">
                      <span className="font-mono text-xs text-muted-foreground">{n + 1}.</span>
                      {existing && (
                        <span className="rounded-sm bg-primary/10 px-1.5 py-0.5 text-[11px] font-semibold text-primary">
                          {t.reuploadBadge} · {existing.id}
                        </span>
                      )}
                      <span className="font-mono font-semibold">{form.groupName}</span>
                      <span className="font-mono text-xs text-muted-foreground">
                        {period(form)} · {formNights(form)}
                        {t.nightsUnit} · {formRooms(form)}
                        {t.roomsUnit} (S{form.rooms.single} / T{form.rooms.twin} / Tr{form.rooms.triple})
                      </span>
                    </p>
                    {existing && <ChangeList changes={changes} existing={existing} />}
                    <StayCheckTable form={item.form} excelNights={item.excelNights} />
                    {item.form.specialConditions.map((c) => (
                      <p key={c.id} className="text-xs font-semibold text-destructive">
                        {describeCondition(c, t, lang)}
                      </p>
                    ))}
                  </li>
                  )
                })}
              </ol>
              <p className="rounded-md border-2 border-primary/30 bg-secondary/60 px-3 py-2 text-sm">
                {t.importConfirmNote.replace('{n}', String(included.length - updates))}
                {updates > 0 && ` ${t.reuploadConfirmNote.replace('{n}', String(updates))}`}
              </p>
            </div>
          )}

          {step === 'done' && (
            <ul className="flex flex-col divide-y rounded-lg border">
              {items
                .filter((i) => i.result)
                .map((i) => (
                  <li key={i.key} className="flex items-center gap-2 px-3 py-2 text-sm">
                    {'id' in i.result! ? (
                      <CheckCircle2 className="size-4 text-success" aria-hidden="true" />
                    ) : (
                      <XCircle className="size-4 text-destructive" aria-hidden="true" />
                    )}
                    <span className="font-mono font-semibold">{plan(i).existing?.groupName ?? i.form.groupName}</span>
                    <span className="ml-auto font-mono text-xs text-muted-foreground">
                      {'id' in i.result! ? `${i.result.updated ? `${t.reuploadUpdated} · ` : ''}${i.result.id}` : t.importFailed}
                    </span>
                  </li>
                ))}
            </ul>
          )}

          {error && (
            <p role="alert" className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">
              {error}
            </p>
          )}

          <div className="-mx-4 -mb-4 flex flex-col-reverse gap-2 border-t bg-muted/50 p-4 sm:flex-row sm:justify-end">
            {step === 'upload' && (
              <Button variant="outline" onClick={() => close(false)}>
                {t.cancel}
              </Button>
            )}
            {step === 'review' && (
              <>
                <Button variant="outline" onClick={reset}>
                  <ArrowLeft aria-hidden="true" />
                  {t.importOtherFile}
                </Button>
                <Button disabled={!canConfirm} onClick={() => setStep('confirm')}>
                  {t.importToConfirm.replace('{n}', String(included.length))}
                </Button>
              </>
            )}
            {step === 'confirm' && (
              <>
                <Button variant="outline" disabled={submitting} onClick={() => setStep('review')}>
                  <ArrowLeft aria-hidden="true" />
                  {t.importBackToEdit}
                </Button>
                <Button disabled={submitting} onClick={placeOrders}>
                  {submitting ? t.importOrdering : t.importPlaceOrder.replace('{n}', String(included.length))}
                </Button>
              </>
            )}
            {step === 'done' && (
              <>
                {items.some((i) => i.result && 'failed' in i.result) && (
                  <Button variant="outline" onClick={() => setStep('review')}>
                    {t.importRetry}
                  </Button>
                )}
                <Button onClick={() => close(false)}>{t.close}</Button>
              </>
            )}
          </div>
        </DialogContent>
      </Dialog>

      {editingItem && (
        <NewBookingDialog
          key={editingItem.key}
          open
          draft={editingItem.form}
          onDraftSave={(form) => patch(editingItem.key, { form })}
          onOpenChange={(o) => !o && setEditingKey(null)}
        />
      )}
    </>
  )
}
