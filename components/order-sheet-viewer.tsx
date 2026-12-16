'use client'

import { useEffect, useMemo, useState } from 'react'
import { Download, FileSpreadsheet, Loader2, ZoomIn, ZoomOut } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { useAttachmentDownload } from '@/hooks/use-attachment-download'
import { readAttachment } from '@/lib/attachments'
import { loadSheetModel, type CssStyle, type SheetModel } from '@/lib/sheet-render'
import { useApp } from '@/lib/store'
import { cn } from '@/lib/utils'
import type { Reservation } from '@/lib/types'

const ZOOMS = [0.6, 0.75, 0.9, 1, 1.25]

/** The group's sheet of the order Excel, drawn as it looks in Excel, for the agency and operations alike. */
export function OrderSheetDialog({
  reservation,
  open,
  onOpenChange,
}: {
  reservation: Pick<Reservation, 'id' | 'groupName' | 'orderFile' | 'orderSheet'>
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const { t } = useApp()
  const download = useAttachmentDownload()
  const file = reservation.orderFile
  const [state, setState] = useState<{ status: 'loading' } | { status: 'failed' } | { status: 'ready'; model: SheetModel }>({
    status: 'loading',
  })
  const [zoom, setZoom] = useState(3)

  useEffect(() => {
    if (!open || !file) return
    let live = true
    setState({ status: 'loading' })
    readAttachment(file)
      .then((data) => loadSheetModel(data, reservation.orderSheet))
      .then(({ model }) => live && setState({ status: 'ready', model }))
      .catch(() => live && setState({ status: 'failed' }))
    return () => {
      live = false
    }
  }, [open, file, reservation.orderSheet])

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[94vh] flex-col gap-3 sm:max-w-[min(96vw,1200px)]">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <FileSpreadsheet className="size-4 text-success" aria-hidden="true" />
            {t.orderSheetTitle} · {reservation.groupName}
          </DialogTitle>
          <DialogDescription>
            {file?.name}
            {reservation.orderSheet && ` · ${t.importSheet} ${reservation.orderSheet}`}
          </DialogDescription>
        </DialogHeader>
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1" role="group" aria-label={t.orderSheetZoom}>
            <Button size="icon-sm" variant="outline" aria-label={t.orderSheetZoomOut} disabled={zoom === 0} onClick={() => setZoom((z) => z - 1)}>
              <ZoomOut aria-hidden="true" />
            </Button>
            <span className="w-11 text-center font-mono text-xs tabular-nums">{Math.round(ZOOMS[zoom] * 100)}%</span>
            <Button
              size="icon-sm"
              variant="outline"
              aria-label={t.orderSheetZoomIn}
              disabled={zoom === ZOOMS.length - 1}
              onClick={() => setZoom((z) => z + 1)}
            >
              <ZoomIn aria-hidden="true" />
            </Button>
          </div>
          {file && (
            <Button size="sm" variant="outline" className="ml-auto" onClick={() => download(file)}>
              <Download aria-hidden="true" />
              {t.orderSheetDownload}
            </Button>
          )}
        </div>
        <div className="min-h-[50vh] flex-1 overflow-auto rounded-md border bg-white">
          {state.status === 'loading' && (
            <p className="flex items-center justify-center gap-2 py-16 text-sm text-neutral-500">
              <Loader2 className="size-4 animate-spin" aria-hidden="true" />
              {t.orderSheetLoading}
            </p>
          )}
          {state.status === 'failed' && (
            <p role="alert" className="py-16 text-center text-sm text-destructive">
              {t.orderSheetFailed}
            </p>
          )}
          {state.status === 'ready' && <SheetView model={state.model} zoom={ZOOMS[zoom]} />}
        </div>
      </DialogContent>
    </Dialog>
  )
}

function SheetView({ model, zoom }: { model: SheetModel; zoom: number }) {
  const images = useMemo(
    () => model.images.map((im) => ({ ...im, url: URL.createObjectURL(new Blob([im.src.data as BlobPart], { type: im.src.type })) })),
    [model],
  )
  useEffect(() => () => images.forEach((im) => URL.revokeObjectURL(im.url)), [images])
  const width = model.columns.reduce((a, b) => a + b, 0)
  return (
    <div className="p-3" style={{ zoom }}>
      <div className="relative" style={{ width }}>
        <table
          aria-label={model.name}
          className="border-collapse text-black"
          style={{ tableLayout: 'fixed', width, fontFamily: "'Malgun Gothic', 'Apple SD Gothic Neo', 'Noto Sans KR', Arial, sans-serif", fontSize: '14.7px' }}
        >
          <colgroup>
            {model.columns.map((w, i) => (
              <col key={i} style={{ width: w }} />
            ))}
          </colgroup>
          <tbody>
            {model.rows.map((row, r) => (
              <tr key={r} style={{ height: row.height }}>
                {row.cells.map((cell) => (
                  <td
                    key={cell.key}
                    rowSpan={cell.rowSpan > 1 ? cell.rowSpan : undefined}
                    colSpan={cell.colSpan > 1 ? cell.colSpan : undefined}
                    className="overflow-hidden px-[3px] py-0 leading-tight"
                    style={cell.style as React.CSSProperties}
                  >
                    {cell.runs.map((run, i) =>
                      isLink(run.text) ? (
                        <a key={i} href={run.text.trim()} target="_blank" rel="noopener noreferrer" style={runStyle(run.style)}>
                          {run.text}
                        </a>
                      ) : (
                        <span key={i} style={runStyle(run.style)}>
                          {run.text}
                        </span>
                      ),
                    )}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
        {images.map((im, i) => (
          // eslint-disable-next-line @next/next/no-img-element -- a blob from the workbook, not a static asset
          <img
            key={i}
            src={im.url}
            alt=""
            className={cn('pointer-events-none absolute')}
            style={{ left: im.left, top: im.top, width: im.width, height: im.height }}
          />
        ))}
      </div>
    </div>
  )
}

const isLink = (s: string) => /^\s*https?:\/\/\S+\s*$/i.test(s)
const runStyle = (s: CssStyle) => s as React.CSSProperties

/** State and dialog for "show this booking's order sheet" buttons in a list. */
export function useOrderSheetViewer() {
  const [shown, setShown] = useState<Pick<Reservation, 'id' | 'groupName' | 'orderFile' | 'orderSheet'> | null>(null)
  const dialog = shown ? (
    <OrderSheetDialog key={shown.id} reservation={shown} open onOpenChange={(o) => !o && setShown(null)} />
  ) : null
  return { show: setShown, dialog }
}
