'use client'

import { useState } from 'react'
import { RotateCcw, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import useSWR from 'swr'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { fetchDeletedRecords, useApp, type DeletedRecord } from '@/lib/store'
import { ConfirmAction } from './confirm-action'

/** Delete confirmation that only enables the button once the exact ID / name has been typed. */
export function TypedDeleteDialog({
  title,
  warn,
  subject,
  expected,
  typeLabel,
  onDelete,
  onClose,
}: {
  title: string
  warn: string
  subject: React.ReactNode
  /** Text the admin must type exactly. */
  expected: string
  typeLabel: string
  /** Returns null on success or an error code from the store. */
  onDelete: () => Promise<string | null>
  onClose: () => void
}) {
  const { t } = useApp()
  const [typed, setTyped] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const matches = typed.trim() === expected

  function message(code: string) {
    if (code === 'notCancelled') return t.errDeleteNotCancelled
    if (code === 'confirm') return t.errConfirmMismatch
    if (code.startsWith('inUse:')) return `${t.errHotelInUse}: ${code.slice(6)}`
    return t.deleteFailed
  }

  return (
    <ConfirmAction
      title={title}
      description={
        <>
          <span className="block font-medium text-foreground">{subject}</span>
          <span className="mt-1 block">{warn}</span>
        </>
      }
      confirmLabel={busy ? '…' : t.deleteConfirm}
      destructive
      confirmDisabled={!matches || busy}
      onCancel={onClose}
      onConfirm={async () => {
        if (!matches || busy) return
        setBusy(true)
        setError(null)
        const code = await onDelete()
        setBusy(false)
        if (code) return setError(message(code))
        toast.success(t.deleted, { description: expected })
        onClose()
      }}
    >
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="typed-delete" className="text-sm">
          {typeLabel}
        </Label>
        <Input
          id="typed-delete"
          autoComplete="off"
          spellCheck={false}
          placeholder={expected}
          value={typed}
          onChange={(e) => setTyped(e.target.value)}
          aria-invalid={typed.length > 0 && !matches}
          className="font-mono"
        />
        {error && (
          <p role="alert" className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">
            {error}
          </p>
        )}
      </div>
    </ConfirmAction>
  )
}

export function TrashButton({ onClick }: { onClick: () => void }) {
  const { t } = useApp()
  return (
    <Button variant="outline" size="sm" onClick={onClick}>
      <Trash2 aria-hidden="true" />
      {t.trash}
    </Button>
  )
}

/** Deleted reservations or hotels that have not been restored yet. */
export function TrashDialog({ kind, onClose }: { kind: DeletedRecord['kind']; onClose: () => void }) {
  const { t, lang, restoreDeleted } = useApp()
  const { data = [], isLoading, mutate } = useSWR(['deleted', kind], () => fetchDeletedRecords(kind))
  const [busyId, setBusyId] = useState<number | null>(null)
  const fmt = new Intl.DateTimeFormat(lang === 'ko' ? 'ko-KR' : 'es-ES', { dateStyle: 'short', timeStyle: 'short' })

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{kind === 'reservation' ? t.trashTitleReservation : t.trashTitleHotel}</DialogTitle>
          <DialogDescription className="sr-only">{t.trash}</DialogDescription>
        </DialogHeader>
        {isLoading ? (
          <p className="py-6 text-center text-sm text-muted-foreground">…</p>
        ) : data.length === 0 ? (
          <p className="py-6 text-center text-sm text-muted-foreground">{t.trashEmpty}</p>
        ) : (
          <ul className="flex max-h-[60vh] flex-col divide-y overflow-y-auto rounded-md border">
            {data.map((d) => (
              <li key={d.id} className="flex items-center gap-3 px-3 py-2">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium">
                    {kind === 'reservation' && <span className="mr-1.5 font-mono text-xs">{d.recordId}</span>}
                    {d.label}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {t.trashDeletedBy}: {fmt.format(new Date(d.deletedAt))} · {d.deletedByEmail}
                  </p>
                </div>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={busyId !== null}
                  onClick={async () => {
                    setBusyId(d.id)
                    const ok = await restoreDeleted(d.id)
                    setBusyId(null)
                    if (ok) {
                      toast.success(t.restored, { description: d.label ?? d.recordId })
                      mutate()
                    }
                  }}
                >
                  <RotateCcw aria-hidden="true" />
                  {t.restore}
                </Button>
              </li>
            ))}
          </ul>
        )}
      </DialogContent>
    </Dialog>
  )
}
