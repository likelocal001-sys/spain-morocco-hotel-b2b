'use client'

import { useMemo, useState } from 'react'
import { AlertTriangle, ArrowLeft, CheckCircle2, FileSpreadsheet, PenLine, ShieldAlert, Upload, XCircle } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { buildBookingInput, formNights, formRooms, type BookingFormState } from '@/components/client/booking-form'
import { NewBookingDialog } from '@/components/client/new-booking-dialog'
import { describeCondition } from '@/lib/conditions'
import { parseOrderWorkbook, type ExcelNight, type OrderWarning, type ParsedOrder } from '@/lib/excel-order'
import { addDays, formatShortDate } from '@/lib/format'
import { CITIES, cityLabel } from '@/lib/i18n'
import { useApp } from '@/lib/store'
import { cn } from '@/lib/utils'
import type { RoomCounts } from '@/lib/types'

interface ImportItem {
  key: string
  sheet: string
  include: boolean
  form: BookingFormState
  hotelText: string
  excelNights: ExcelNight[]
  warnings: OrderWarning[]
  duplicate: boolean
  /** Set after ordering. */
  result?: { id: string } | { failed: true }
}

type Step = 'upload' | 'review' | 'confirm' | 'done'

const ROOM_KEYS: { key: keyof RoomCounts; label: string }[] = [
  { key: 'single', label: 'S' },
  { key: 'twin', label: 'T' },
  { key: 'triple', label: 'Tr' },
]

function toForm(order: ParsedOrder): BookingFormState {
  return {
    groupName: order.groupName,
    stays: order.stays.map((s) => ({
      id: Math.random().toString(36).slice(2, 10),
      city: s.city,
      checkIn: s.checkIn,
      checkOut: s.checkOut,
      stars: String(s.stars),
      hotelId: 'none',
      customCity: !(CITIES as string[]).includes(s.city),
      requestTags: [],
      requestNote: s.note ?? '',
      noteOpen: Boolean(s.note),
    })),
    rooms: { single: 0, twin: 0, triple: 0 },
    breakfast: true,
    requests: order.title,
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
function StayCheckTable({ form, excelNights }: { form: BookingFormState; excelNights: ExcelNight[] }) {
  const { t, lang } = useApp()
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
            </tr>
          </thead>
          <tbody className="divide-y">
            {stays.map(({ stay, nights }) => (
              <tr key={stay.id} className={cn(nights.some((n) => !n.ok) && 'bg-destructive/[0.05]')}>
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
              </tr>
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
  const { t, lang, reservations, currentAgencyId, addReservation } = useApp()
  const [step, setStep] = useState<Step>('upload')
  const [items, setItems] = useState<ImportItem[]>([])
  const [fileName, setFileName] = useState('')
  const [failedSheets, setFailedSheets] = useState<string[]>([])
  const [otherSheets, setOtherSheets] = useState(0)
  const [parsing, setParsing] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [editingKey, setEditingKey] = useState<string | null>(null)
  const [bulkRooms, setBulkRooms] = useState<RoomCounts>({ single: 0, twin: 0, triple: 0 })
  const [submitting, setSubmitting] = useState(false)

  const existingNames = useMemo(
    () =>
      new Set(
        reservations
          .filter((r) => r.agencyId === currentAgencyId && r.status !== 'cancelled')
          .map((r) => r.groupName.trim()),
      ),
    [reservations, currentAgencyId],
  )

  const included = items.filter((i) => i.include && !('id' in (i.result ?? {})))
  const problems = new Map(
    items.map((i) => {
      const built = buildBookingInput(i.form, t)
      return [i.key, 'error' in built ? built.error : null]
    }),
  )
  const canConfirm = included.length > 0 && included.every((i) => !problems.get(i.key))

  function reset() {
    setStep('upload')
    setItems([])
    setFileName('')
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
      const { orders, failed, otherSheets: others } = await parseOrderWorkbook(file)
      if (!orders.length) {
        setError(failed.length ? `${t.importErrNothing} (${t.importSheet} ${failed[0].sheet})` : t.importErrNothing)
        return
      }
      setOtherSheets(others)
      setFileName(file.name)
      setFailedSheets(failed.map((f) => f.sheet))
      setItems(
        orders.map((o) => {
          const duplicate = existingNames.has(o.groupName)
          return {
            key: `${o.sheet}-${Math.random().toString(36).slice(2, 6)}`,
            sheet: o.sheet,
            include: !duplicate,
            form: toForm(o),
            hotelText: o.hotelText,
            excelNights: o.nights,
            warnings: o.warnings,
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
    let ok = 0
    for (const item of included) {
      const built = buildBookingInput(item.form, t)
      if ('error' in built) continue
      const created = await addReservation(built.input)
      if (created) ok++
      patch(item.key, { result: created ? { id: created.id } : { failed: true } })
    }
    setSubmitting(false)
    setStep('done')
    if (ok) toast.success(t.importDoneToast.replace('{n}', String(ok)))
  }

  const period = (form: BookingFormState) =>
    form.stays.length
      ? `${formatShortDate(form.stays[0].checkIn, lang)} – ${formatShortDate(form.stays[form.stays.length - 1].checkOut, lang)}`
      : ''
  const warningText = (w: OrderWarning) =>
    w.code === 'unknownCity' ? `${t.importWarnCity}: ${w.value}` : w.code === 'gap' ? `${t.importWarnGap}: ${w.value}` : t.importWarnRef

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
            </div>
          )}

          {step === 'review' && (
            <div className="flex flex-col gap-3">
              <p className="flex items-center gap-2 text-sm">
                <FileSpreadsheet className="size-4 text-primary" aria-hidden="true" />
                <span className="font-medium">{fileName}</span>
                <span className="text-muted-foreground">
                  · {t.importSheet} {items[0]?.sheet}
                </span>
              </p>
              {otherSheets > 0 && (
                <p className="text-xs text-muted-foreground">{t.importOtherSheets.replace('{n}', String(otherSheets))}</p>
              )}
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
                    setItems((prev) => prev.map((i) => (i.include ? { ...i, form: { ...i.form, rooms: { ...bulkRooms } } } : i)))
                  }
                >
                  {t.importApplyAll}
                </Button>
              </div>

              <ul className="flex flex-col gap-2">
                {items.filter((i) => !(i.result && 'id' in i.result)).map((item) => {
                  const problem = problems.get(item.key)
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
                        <Input
                          value={item.form.groupName}
                          onChange={(e) => patch(item.key, { form: { ...item.form, groupName: e.target.value } })}
                          aria-label={t.groupName}
                          className="h-8 w-44 font-mono text-sm font-semibold"
                        />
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
                      <StayCheckTable form={item.form} excelNights={item.excelNights} />
                      {item.form.specialConditions.length > 0 && (
                        <div className="flex flex-wrap gap-1.5">
                          {item.form.specialConditions.map((c) => (
                            <span
                              key={c.id}
                              className="flex items-center gap-1 rounded-sm bg-destructive/10 px-2 py-0.5 text-xs font-semibold text-destructive"
                            >
                              <ShieldAlert className="size-3" aria-hidden="true" />
                              {describeCondition(c, t, lang)}
                            </span>
                          ))}
                        </div>
                      )}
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
                      {item.hotelText && <p className="text-xs text-muted-foreground">{item.hotelText}</p>}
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
                {included.map((item, n) => (
                  <li key={item.key} className="flex flex-col gap-1 px-3 py-2.5">
                    <p className="flex flex-wrap items-baseline gap-2">
                      <span className="font-mono text-xs text-muted-foreground">{n + 1}.</span>
                      <span className="font-mono font-semibold">{item.form.groupName}</span>
                      <span className="font-mono text-xs text-muted-foreground">
                        {period(item.form)} · {formNights(item.form)}
                        {t.nightsUnit} · {formRooms(item.form)}
                        {t.roomsUnit} (S{item.form.rooms.single} / T{item.form.rooms.twin} / Tr{item.form.rooms.triple})
                      </span>
                    </p>
                    <StayCheckTable form={item.form} excelNights={item.excelNights} />
                    {item.form.specialConditions.map((c) => (
                      <p key={c.id} className="text-xs font-semibold text-destructive">
                        {describeCondition(c, t, lang)}
                      </p>
                    ))}
                  </li>
                ))}
              </ol>
              <p className="rounded-md border-2 border-primary/30 bg-secondary/60 px-3 py-2 text-sm">
                {t.importConfirmNote.replace('{n}', String(included.length))}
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
                    <span className="font-mono font-semibold">{i.form.groupName}</span>
                    <span className="ml-auto font-mono text-xs text-muted-foreground">
                      {'id' in i.result! ? i.result.id : t.importFailed}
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
