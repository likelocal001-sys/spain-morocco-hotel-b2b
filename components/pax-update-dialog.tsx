'use client'

import { useState } from 'react'
import { AlertTriangle, FileSpreadsheet, Upload, Users } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { uploadAttachment } from '@/lib/attachments'
import { worksheetGrid } from '@/lib/excel-order'
import { formatShortDate } from '@/lib/format'
import {
  isRedColor,
  isRoomingList,
  isStatusSheet,
  matchesRef,
  matchStatusRows,
  parseRoomingList,
  parsePastedStatus,
  parseStatusSheet,
  daysToDeparture,
  REDUCE_FROM_DAYS,
  sameRooms,
  statusSheetProposal,
  twinReductionTooEarly,
  type RedAt,
  type RoomingCount,
  type StatusRow,
} from '@/lib/pax-files'
import { ROOM_ORDER, ROOM_SHORT, buildRoomUpdate, formatRooms, roomDiff, twinsCommitted } from '@/lib/room-change'
import { useApp } from '@/lib/store'
import { cn } from '@/lib/utils'
import type { AttachedFile, PaxUpdate, Reservation, RoomCounts } from '@/lib/types'

/** Red font in an uploaded workbook: the cell's own font, or a red run of rich text. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function excelRedAt(ws: any): RedAt {
  return (r, c) => {
    const cell = ws.getCell(r + 1, c + 1)
    const master = cell.isMerged ? cell.master : cell
    if (isRedColor(master.font?.color?.argb)) return true
    const runs = master.value?.richText as { text: string; font?: { color?: { argb?: string } } }[] | undefined
    return Boolean(runs?.some((run) => run.text.trim() && isRedColor(run.font?.color?.argb)))
  }
}

interface Line {
  key: string
  reservation: Reservation
  include: boolean
  /** Status-sheet lines follow the room rule exactly: nobody can change the numbers or the choice. */
  locked: boolean
  rooms: RoomCounts
  pax: number
  tc: number
  /** What the file says, for display. */
  status?: StatusRow
  rooming?: RoomingCount
  warnings: string[]
}

type Mode = { kind: 'status'; rows: StatusRow[]; unmatched: StatusRow[]; ambiguous: StatusRow[] } | { kind: 'rooming'; count: RoomingCount }

function RoomEdit({ rooms, onChange, id }: { rooms: RoomCounts; onChange: (r: RoomCounts) => void; id: string }) {
  return (
    <span className="flex items-center gap-1">
      {ROOM_ORDER.map((k) => (
        <label key={k} htmlFor={`${id}-${k}`} className="flex items-center gap-0.5 text-[11px] text-muted-foreground">
          {ROOM_SHORT[k]}
          <Input
            id={`${id}-${k}`}
            type="number"
            inputMode="numeric"
            min={0}
            max={99}
            value={rooms[k] || ''}
            placeholder="0"
            onChange={(e) => onChange({ ...rooms, [k]: Math.min(99, Math.max(0, Number(e.target.value) || 0)) })}
            className="h-7 w-11 px-1 text-center font-mono text-xs tabular-nums"
          />
        </label>
      ))}
    </span>
  )
}

/**
 * Upload a 모객현황표 or a rooming list, compare with each group's rooms and raise room change requests.
 * With `reservation`, only that group's rooming list is accepted (the button on each booking row).
 */
export function PaxUpdateDialog({
  open,
  onOpenChange,
  reservation,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  reservation?: Reservation
}) {
  const { t, lang, role, reservations, agencyName, updateReservation } = useApp()
  const isOps = role !== 'client'
  const [file, setFile] = useState<File | null>(null)
  const [mode, setMode] = useState<Mode | null>(null)
  const [lines, setLines] = useState<Line[]>([])
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [showUnmatched, setShowUnmatched] = useState(false)
  /** The status sheet came from a pasted range rather than a file. */
  const [pasted, setPasted] = useState(false)
  /** Circles were pasted without their colours: red (출확) cannot be told from black. */
  const [colorUnknown, setColorUnknown] = useState(false)

  function reset() {
    setFile(null)
    setPasted(false)
    setColorUnknown(false)
    setMode(null)
    setLines([])
    setError(null)
    setShowUnmatched(false)
  }

  function close(o: boolean) {
    if (busy) return
    onOpenChange(o)
    if (!o) reset()
  }

  const active = reservations.filter((r) => r.status !== 'cancelled')
  /** Core rule: no twin reduction more than 32 days before departure, unless the departure is confirmed. */
  const tooEarly = (r: Reservation, rooms: RoomCounts, confirmedNow = false) =>
    twinReductionTooEarly(twinsCommitted(r), rooms.twin, daysToDeparture(r.checkIn), confirmedNow || Boolean(r.departureConfirmed))
  const lineTooEarly = (l: Line) => tooEarly(l.reservation, l.rooms, Boolean(l.status?.confirmed))
  /** A 출확 mark the booking does not carry yet: applying the line records it. */
  const newlyConfirmed = (l: Line) => Boolean(l.status?.confirmed && !l.reservation.departureConfirmed)
  const currentTarget = (r: Reservation) => r.roomChange?.to ?? r.rooms

  /** Compare status-sheet rows with the bookings and show what the room rule does for each group. */
  function loadStatus(rows: StatusRow[]) {
    const next: Line[] = []
    // By the full REF first; groups named with the departure date only (KCT 0111 LM) by date and route.
    const { pairs, unmatched, ambiguous } = matchStatusRows(rows, active)
    for (const { row, reservation: r, byDate } of pairs) {
      const days = daysToDeparture(r.checkIn)
      const confirmed = row.confirmed || Boolean(r.departureConfirmed)
      const p = statusSheetProposal(currentTarget(r), row.pax, days, confirmed)
      const warnings: string[] = []
      if (byDate) warnings.push(t.paxMatchedByDate.replace('{ref}', row.ref))
      if (p.action === 'zero') warnings.push(t.paxZero)
      if (p.action === 'early') warnings.push(t.paxEarly.replace('{days}', String(days)).replace('{need}', String(p.needed.twin)))
      if (p.action === 'hold') warnings.push(t.paxHoldFar.replace('{days}', String(days)).replace('{need}', String(p.needed.twin)))
      if (p.action === 'decrease') {
        warnings.push(
          days > REDUCE_FROM_DAYS
            ? t.paxReduceConfirmed.replace('{days}', String(days))
            : t.paxReduceNear.replace('{days}', String(days)),
        )
      }
      next.push({
        key: `${r.id}-${row.sheet}-${row.row}`,
        reservation: r,
        include: p.apply || (row.confirmed && !r.departureConfirmed),
        locked: true,
        rooms: p.rooms,
        pax: row.pax,
        tc: row.tc,
        status: row,
        warnings,
      })
    }
    setMode({ kind: 'status', rows, unmatched, ambiguous })
    setLines(next)
  }

  /** A range copied from the 모객현황표 in Excel and pasted here (Ctrl+V). */
  function handlePaste(text: string, html: string) {
    const parsed = parsePastedStatus(text, html || undefined)
    if (!parsed) return setError(t.paxPasteUnknown)
    setError(null)
    setFile(null)
    setPasted(true)
    setColorUnknown(parsed.colorUnknown)
    loadStatus(parsed.rows)
  }

  async function handleFile(f: File | undefined) {
    if (!f) return
    if (!/\.xlsx$/i.test(f.name)) return setError(t.importErrType)
    setError(null)
    setBusy(true)
    try {
      const ExcelJS = (await import('exceljs')).default
      const wb = new ExcelJS.Workbook()
      await wb.xlsx.load(await f.arrayBuffer())
      const grids = wb.worksheets
        .filter((ws) => !ws.state || ws.state === 'visible')
        .map((ws) => ({ name: ws.name, grid: worksheetGrid(ws).grid, redAt: excelRedAt(ws) }))

      const statusGrids = reservation ? [] : grids.filter((g) => isStatusSheet(g.grid))
      const roomingGrid = grids.find((g) => isRoomingList(g.grid))
      if (reservation && !roomingGrid) {
        setError(t.paxNeedRooming)
        return
      }
      if (statusGrids.length) {
        setColorUnknown(false)
        loadStatus(statusGrids.flatMap((g) => parseStatusSheet(g.grid, g.name, g.redAt)))
      } else if (roomingGrid) {
        const count = parseRoomingList(roomingGrid.grid)
        const matched = reservation ? [reservation] : active.filter((r) => matchesRef(r, count.ref))
        if (!matched.length) {
          setError(t.paxNoMatch.replace('{ref}', count.ref || '?'))
          return
        }
        const warnings: string[] = []
        if (reservation && count.ref && !matchesRef(reservation, count.ref)) {
          warnings.push(t.paxRefOther.replace('{ref}', count.ref))
        }
        if (count.codeMatches === false && count.codeRooms) {
          warnings.push(t.paxCodeMismatch.replace('{code}', `${count.code} (${formatRooms(count.codeRooms)})`))
        }
        const guests = count.people - count.tc
        if (count.totalPax != null && count.totalPax !== guests) {
          warnings.push(t.paxTotalMismatch.replace('{total}', String(count.totalPax)).replace('{listed}', String(guests)))
        }
        if (count.unknown.length) warnings.push(`${t.paxUnknownRooms}: ${count.unknown.join(', ')}`)
        setMode({ kind: 'rooming', count })
        setLines(
          matched.map((r) => ({
            key: r.id,
            reservation: r,
            include: !tooEarly(r, count.rooms),
            locked: false,
            rooms: count.rooms,
            pax: guests,
            tc: count.tc,
            rooming: count,
            warnings,
          })),
        )
      } else {
        setError(t.paxUnknownFile)
        return
      }
      setFile(f)
    } catch {
      setError(t.importErrRead)
    } finally {
      setBusy(false)
    }
  }

  async function submit() {
    if (!mode || (!file && !pasted)) return
    const sourceName = file?.name ?? t.paxPastedName
    const chosen = lines.filter((l) => l.include)
    const count = mode.kind === 'status' ? lines.length : chosen.length
    if (!count || chosen.some(lineTooEarly)) return
    setBusy(true)
    let attached: AttachedFile | undefined
    if (mode.kind === 'rooming' && file) {
      try {
        attached = await uploadAttachment(file, 'rooming')
      } catch {
        // The counts still apply; the file can be attached again later.
        toast.error(t.uploadFailed)
      }
    }
    let changes = 0
    const at = new Date().toISOString()
    // Every group on the status sheet gets its new head count, even when its rooms stay as they are.
    const targets = mode.kind === 'status' ? lines : chosen
    for (const l of targets) {
      const paxUpdate: PaxUpdate = { at, source: mode.kind, fileName: sourceName, prev: l.reservation.pax }
      if (!l.include) {
        updateReservation(l.reservation.id, { pax: l.pax, tc: l.tc, paxUpdate })
        continue
      }
      const patch = buildRoomUpdate(
        l.reservation,
        { rooms: l.rooms, pax: l.pax, tc: l.tc, source: mode.kind, fileName: sourceName },
        isOps ? 'ops' : 'agency',
      )
      patch.paxUpdate = paxUpdate
      if (patch.roomChange) changes++
      if (newlyConfirmed(l)) {
        patch.departureConfirmed = { at, by: isOps ? 'ops' : 'agency', fileName: sourceName }
      }
      updateReservation(l.reservation.id, attached ? { ...patch, roomingList: attached } : patch)
    }
    setBusy(false)
    toast.success(t.paxDoneToast.replace('{n}', String(count)).replace('{c}', String(changes)))
    close(false)
  }

  const chosen = lines.filter((l) => l.include)
  /** Status sheets save every matched group's head count; rooming lists only the ticked groups. */
  const submitCount = mode?.kind === 'status' ? lines.length : chosen.length

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-4xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Users className="size-5" aria-hidden="true" />
            {reservation ? `${t.roomingUploadTitle} · ${reservation.groupName}` : t.paxTitle}
          </DialogTitle>
          <DialogDescription>{mode ? (mode.kind === 'status' ? t.paxStatusDesc : t.paxRoomingDesc) : t.paxDesc}</DialogDescription>
        </DialogHeader>

        {!mode && (
          <>
            <input
              type="file"
              id="pax-file"
              accept=".xlsx"
              className="sr-only"
              disabled={busy}
              onChange={(e) => {
                handleFile(e.target.files?.[0])
                e.target.value = ''
              }}
            />
            <label
              htmlFor="pax-file"
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault()
                if (!busy) handleFile(e.dataTransfer.files?.[0])
              }}
              className="flex cursor-pointer flex-col items-center gap-1.5 rounded-lg border-2 border-dashed border-input px-4 py-10 text-center transition-colors hover:border-primary hover:bg-secondary/40"
            >
              <Upload className="size-6 text-primary" aria-hidden="true" />
              <span className="text-sm font-medium text-primary">{busy ? t.importReading : t.importChoose}</span>
              <span className="text-xs text-muted-foreground">{reservation ? t.roomingHintRow : t.paxHint}</span>
            </label>
            {!reservation && (
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="pax-paste" className="text-sm font-medium">
                  {t.paxPasteLabel}
                </Label>
                <Textarea
                  id="pax-paste"
                  rows={3}
                  value=""
                  readOnly={busy}
                  placeholder={t.paxPastePh}
                  className="font-mono text-xs"
                  onChange={() => {}}
                  onPaste={(e) => {
                    e.preventDefault()
                    handlePaste(e.clipboardData.getData('text/plain'), e.clipboardData.getData('text/html'))
                  }}
                />
                <p className="text-xs text-muted-foreground">{t.paxPasteHint}</p>
              </div>
            )}
          </>
        )}

        {mode && (
          <div className="flex flex-col gap-3">
            <p className="flex flex-wrap items-center gap-2 text-sm">
              <FileSpreadsheet className="size-4 text-success" aria-hidden="true" />
              <span className="font-medium">{file?.name ?? t.paxPastedName}</span>
              <span className="rounded-sm bg-secondary px-1.5 py-0.5 text-xs">
                {mode.kind === 'status' ? t.paxKindStatus : t.paxKindRooming}
              </span>
              {mode.kind === 'status' && (
                <span className="text-xs text-muted-foreground">
                  {t.paxStatusCount.replace('{rows}', String(mode.rows.length)).replace('{matched}', String(lines.length))}
                </span>
              )}
            </p>

            {mode.kind === 'rooming' && (
              <p className="rounded-md border bg-muted/40 px-3 py-2 text-xs">
                REF {mode.count.refText} · {t.paxListed} {mode.count.people - mode.count.tc}
                {mode.count.tc ? ` + T/C ${mode.count.tc}` : ''} · {formatRooms(mode.count.rooms)}
                {mode.count.code && ` · ${t.paxRoomCode} ${mode.count.code}`}
              </p>
            )}

            {lines.length === 0 ? (
              <p className="rounded-md bg-muted px-3 py-6 text-center text-sm text-muted-foreground">{t.paxNothingMatched}</p>
            ) : (
              <div className="overflow-x-auto rounded-md border">
                <table className="w-full min-w-[760px] text-sm">
                  <thead className="bg-muted/50 text-xs text-muted-foreground">
                    <tr>
                      <th className="w-8 px-2 py-1.5" />
                      <th className="px-2 py-1.5 text-left font-medium">{t.groupName}</th>
                      <th className="px-2 py-1.5 text-left font-medium">{t.paxDeparture}</th>
                      <th className="px-2 py-1.5 text-left font-medium">{t.paxHeadcount}</th>
                      <th className="px-2 py-1.5 text-left font-medium">{t.paxCurrentRooms}</th>
                      <th className="px-2 py-1.5 text-left font-medium">{t.paxNewRooms}</th>
                      <th className="px-2 py-1.5 text-left font-medium">{t.paxChange}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {lines.map((l) => {
                      const r = l.reservation
                      const current = currentTarget(r)
                      const diff = roomDiff(r.rooms, l.rooms)
                      const paxDelta = r.pax != null ? l.pax - r.pax : undefined
                      const early = lineTooEarly(l)
                      return (
                        <tr key={l.key} className={cn(!l.include && 'bg-muted/30 text-muted-foreground', l.include && diff.length > 0 && 'bg-destructive/[0.04]')}>
                          <td className="px-2 py-1.5 align-top">
                            <Checkbox
                              checked={l.include}
                              disabled={l.locked}
                              onCheckedChange={(on) => setLines((prev) => prev.map((x) => (x.key === l.key ? { ...x, include: Boolean(on) } : x)))}
                              aria-label={r.groupName}
                            />
                          </td>
                          <td className="px-2 py-1.5 align-top">
                            <p className="font-mono text-xs font-semibold">{r.groupName}</p>
                            <p className="text-[11px] text-muted-foreground">
                              {r.id}
                              {isOps && ` · ${agencyName(r.agencyId)}`}
                            </p>
                            {l.status?.tourName && <p className="text-[11px] text-muted-foreground">{l.status.tourName}</p>}
                          </td>
                          <td className="px-2 py-1.5 align-top font-mono text-xs whitespace-nowrap">
                            {formatShortDate(r.checkIn, lang)}
                            {l.status?.departure && l.status.departure !== r.checkIn && (
                              <span className="block font-semibold text-destructive">
                                {t.paxFileDate} {formatShortDate(l.status.departure, lang)}
                              </span>
                            )}
                          </td>
                          <td className="px-2 py-1.5 align-top text-xs whitespace-nowrap">
                            <span className="font-mono">
                              {r.pax ?? '—'} → <b className="text-base">{l.pax}</b>
                              {l.tc ? ` + T/C ${l.tc}` : ''}
                            </span>
                            {paxDelta != null && paxDelta !== 0 && (
                              <span className={cn('ml-1 font-mono font-semibold', paxDelta > 0 ? 'text-success' : 'text-destructive')}>
                                ({paxDelta > 0 ? '+' : ''}
                                {paxDelta})
                              </span>
                            )}
                            {(l.status?.confirmed || r.departureConfirmed) && (
                              <span className="ml-1 rounded-sm bg-success/15 px-1 text-[10px] font-semibold text-success">{t.paxConfirmed}</span>
                            )}
                            {l.status?.remark && <span className="block text-[11px] text-muted-foreground">{l.status.remark}</span>}
                          </td>
                          <td className="px-2 py-1.5 align-top font-mono text-xs whitespace-nowrap">
                            {formatRooms(r.rooms)}
                            {r.roomChange && !sameRooms(current, r.rooms) && (
                              <span className="block text-[11px] text-warning-foreground">
                                {t.paxPendingChange} {formatRooms(current)}
                              </span>
                            )}
                          </td>
                          <td className="px-2 py-1.5 align-top">
                            {l.locked ? (
                              <span className="font-mono text-xs font-semibold">{formatRooms(l.rooms)}</span>
                            ) : (
                              <RoomEdit
                                id={l.key}
                                rooms={l.rooms}
                                onChange={(rooms) => setLines((prev) => prev.map((x) => (x.key === l.key ? { ...x, rooms } : x)))}
                              />
                            )}
                            {early && (
                              <span role="alert" className="mt-1 block text-[11px] font-semibold text-destructive">
                                {t.ruleReduceTooEarly.replace('{days}', String(daysToDeparture(r.checkIn)))}
                              </span>
                            )}
                          </td>
                          <td className="px-2 py-1.5 align-top text-xs">
                            {newlyConfirmed(l) && (
                              <span className="mb-1 block font-semibold text-success">{t.paxMarkConfirmed}</span>
                            )}
                            {diff.length === 0 ? (
                              <span className="text-muted-foreground">{t.paxNoRoomChange}</span>
                            ) : (
                              <span className="flex flex-wrap gap-1">
                                {diff.map((d) => (
                                  <span
                                    key={d.type}
                                    className={cn(
                                      'rounded-sm px-1.5 py-0.5 font-mono text-[11px] font-semibold',
                                      d.delta > 0 ? 'bg-success/15 text-success' : 'bg-destructive/10 text-destructive',
                                    )}
                                  >
                                    {ROOM_SHORT[d.type]} {d.delta > 0 ? '+' : ''}
                                    {d.delta}
                                  </span>
                                ))}
                              </span>
                            )}
                            {l.warnings.map((w) => (
                              <span key={w} className="mt-1 flex items-start gap-1 text-[11px] text-warning-foreground">
                                <AlertTriangle className="mt-px size-3 shrink-0" aria-hidden="true" />
                                {w}
                              </span>
                            ))}
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            )}

            {mode.kind === 'status' && colorUnknown && (
              <p role="alert" className="flex items-start gap-2 rounded-md bg-warning/15 px-3 py-2 text-xs text-warning-foreground">
                <AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
                {t.paxColorUnknown}
              </p>
            )}

            {mode.kind === 'status' && (
              <p className="text-[11px] text-muted-foreground">{t.paxRuleNote}</p>
            )}

            {mode.kind === 'status' && mode.ambiguous.length > 0 && (
              <div role="alert" className="rounded-md bg-warning/15 px-3 py-2 text-xs text-warning-foreground">
                <p className="flex items-start gap-2 font-medium">
                  <AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
                  {t.paxAmbiguous}
                </p>
                <ul className="mt-1 grid gap-0.5 pl-5 font-mono text-[11px]">
                  {mode.ambiguous.map((u) => (
                    <li key={`${u.sheet}-${u.row}`}>
                      {u.ref} · {u.departure ? formatShortDate(u.departure, lang) : '—'} · {u.inOut} · PAX {u.pax}
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {mode.kind === 'status' && mode.unmatched.length > 0 && (
              <div className="rounded-md border border-dashed px-3 py-2 text-xs">
                <button type="button" className="font-medium" onClick={() => setShowUnmatched((v) => !v)} aria-expanded={showUnmatched}>
                  {t.paxUnmatched.replace('{n}', String(mode.unmatched.length))} {showUnmatched ? '▲' : '▼'}
                </button>
                {showUnmatched && (
                  <ul className="mt-1.5 grid gap-0.5 font-mono text-[11px] text-muted-foreground sm:grid-cols-2">
                    {mode.unmatched.map((u) => (
                      <li key={`${u.sheet}-${u.row}`}>
                        {u.ref} · {u.departure ? formatShortDate(u.departure, lang) : '—'} · {u.tourName} · PAX {u.pax}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </div>
        )}

        {error && (
          <p role="alert" className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">
            {error}
          </p>
        )}

        <div className="-mx-4 -mb-4 flex flex-col-reverse gap-2 border-t bg-muted/50 p-4 sm:flex-row sm:justify-end">
          {mode ? (
            <>
              <Button variant="outline" disabled={busy} onClick={reset}>
                {t.importOtherFile}
              </Button>
              <Button disabled={busy || submitCount === 0 || chosen.some(lineTooEarly)} onClick={submit}>
                {busy
                  ? '…'
                  : t.paxSubmit
                      .replace('{n}', String(submitCount))
                      .replace('{c}', String(chosen.filter((l) => roomDiff(l.reservation.rooms, l.rooms).length).length))}
              </Button>
            </>
          ) : (
            <Button variant="outline" onClick={() => close(false)}>
              {t.cancel}
            </Button>
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}
