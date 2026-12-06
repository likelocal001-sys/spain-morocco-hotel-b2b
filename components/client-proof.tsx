'use client'

import { useRef, useState } from 'react'
import { AlertTriangle, CheckCircle2, Eye, FileCheck2, Hourglass, MailCheck, Paperclip, Upload, X } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { uploadAttachment, validateAttachment } from '@/lib/attachments'
import { currentAck, proofState, proofStays, proofSummary, sharedProof, type ProofState } from '@/lib/client-proof'
import { formatShortDate } from '@/lib/format'
import { cityLabel } from '@/lib/i18n'
import { useApp } from '@/lib/store'
import type { Reservation, StayNegotiation } from '@/lib/types'
import { cn } from '@/lib/utils'
import { useAttachmentDownload } from '@/hooks/use-attachment-download'

function stamp(at: string, lang: 'ko' | 'es') {
  return new Date(at).toLocaleString(lang === 'ko' ? 'ko-KR' : 'es-ES', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  })
}

function StateChip({ state }: { state: ProofState }) {
  const { t } = useApp()
  const map = {
    notShared: { label: t.proofNotShared, cls: 'bg-muted text-muted-foreground', Icon: Hourglass },
    awaiting: { label: t.proofAwaiting, cls: 'bg-warning/20 text-warning-foreground', Icon: Hourglass },
    ok: { label: t.proofOk, cls: 'bg-success/15 text-success', Icon: CheckCircle2 },
    issue: { label: t.proofIssue, cls: 'bg-destructive text-white', Icon: AlertTriangle },
  }[state]
  return (
    <span className={cn('inline-flex w-fit items-center gap-1 rounded-sm px-2 py-0.5 text-[11px] font-semibold', map.cls)}>
      <map.Icon className="size-3" aria-hidden="true" />
      {map.label}
    </span>
  )
}

/** Operations, in the stay card: what the agency sees of the hotel's confirmation, and its answer. */
export function ClientProofPanel({
  reservation: r,
  stayId,
  negotiation,
  onPatch,
}: {
  reservation: Reservation
  stayId: string
  negotiation: StayNegotiation
  onPatch: (changes: Partial<StayNegotiation>) => void
}) {
  const { t, lang, profile } = useApp()
  const download = useAttachmentDownload()
  const fileRef = useRef<HTMLInputElement>(null)
  const [uploading, setUploading] = useState(false)
  const proof = negotiation.clientProof ?? {}
  const original = negotiation.checks?.optionHeld?.evidence
  const shared = sharedProof(negotiation)
  const state = proofState(r, stayId)
  const ack = currentAck(r, stayId)
  const by = profile.fullName || profile.email

  const patchProof = (next: StayNegotiation['clientProof']) =>
    onPatch({ clientProof: { ...next, sharedAt: new Date().toISOString(), sharedBy: by } })

  async function handleFile(file: File | undefined) {
    if (!file) return
    const problem = validateAttachment(file, 'evidence')
    if (problem) return toast.error(problem === 'type' ? t.evidenceFileError : t.errFileSize)
    setUploading(true)
    try {
      const uploaded = await uploadAttachment(file, 'evidence')
      patchProof({ ...proof, file: uploaded })
    } catch {
      toast.error(t.uploadFailed)
    } finally {
      setUploading(false)
    }
  }

  return (
    <section
      className={cn(
        'flex flex-col gap-2 rounded-lg border px-3 py-2.5',
        state === 'ok' ? 'border-success/40 bg-success/5' : state === 'issue' ? 'border-2 border-destructive bg-destructive/5' : '',
      )}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="flex items-center gap-1.5 text-xs font-semibold">
          <MailCheck className="size-3.5" aria-hidden="true" />
          {t.proofShareTitle}
        </span>
        <StateChip state={state} />
      </div>

      {!original && !proof.file ? (
        <p className="text-[11px] text-muted-foreground">{t.proofNeedsBlock}</p>
      ) : (
        <>
          {original && (
            <Label className="flex items-center gap-2 text-xs font-normal">
              <Checkbox
                checked={Boolean(proof.shareOriginal)}
                onCheckedChange={(on) => patchProof({ ...proof, shareOriginal: Boolean(on) })}
              />
              {t.proofShareOriginal}
            </Label>
          )}
          <p className="flex items-start gap-1 rounded-md bg-warning/10 px-2 py-1 text-[11px] text-warning-foreground text-pretty">
            <AlertTriangle className="mt-px size-3 shrink-0" aria-hidden="true" />
            {t.proofShareWarn}
          </p>
        </>
      )}

      <div className="flex flex-wrap items-center gap-1.5">
        <Button type="button" size="xs" variant="outline" disabled={uploading} onClick={() => fileRef.current?.click()}>
          <Upload aria-hidden="true" />
          {uploading ? t.uploading : proof.file ? t.proofReplaceClient : t.proofUploadClient}
        </Button>
        {proof.file && (
          <Button type="button" size="xs" variant="ghost" onClick={() => patchProof({ ...proof, file: undefined })}>
            <X aria-hidden="true" />
            {t.proofRemoveClient}
          </Button>
        )}
        <input
          ref={fileRef}
          type="file"
          accept=".pdf,.png,.jpg,.jpeg,.webp"
          className="sr-only"
          tabIndex={-1}
          aria-label={t.proofUploadClient}
          onChange={(e) => {
            const file = e.target.files?.[0]
            e.target.value = ''
            void handleFile(file)
          }}
        />
      </div>

      {shared && (
        <button
          type="button"
          onClick={() => download(shared)}
          className="inline-flex w-fit items-center gap-1 text-[11px] font-medium text-primary hover:underline"
        >
          <Paperclip className="size-3" aria-hidden="true" />
          {t.proofSharedFile} ({proof.file?.path ? t.proofClientLabel : t.proofOriginalLabel}): {shared.name}
        </button>
      )}

      {ack && (
        <p className={cn('text-[11px]', ack.status === 'issue' ? 'font-semibold text-destructive' : 'text-muted-foreground')}>
          <span className="font-mono">
            {ack.byName} · {stamp(ack.at, lang)}
          </span>
          {ack.note && ` · ${ack.note}`}
        </p>
      )}
    </section>
  )
}

/** Operations pipeline: the agency reported a problem, or still has to check what was shared. */
export function ProofStatusChip({ reservation: r, onClick }: { reservation: Reservation; onClick: () => void }) {
  const { t } = useApp()
  if (r.status === 'cancelled') return null
  const s = proofSummary(r)
  if (!s.issue && !s.awaiting) return null
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        'mt-1 flex w-fit items-center gap-1 rounded-sm px-2 py-0.5 text-[11px] font-bold focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
        s.issue ? 'animate-pulse bg-destructive text-white motion-reduce:animate-none' : 'bg-warning/20 text-warning-foreground',
      )}
    >
      {s.issue ? <AlertTriangle className="size-3" aria-hidden="true" /> : <Hourglass className="size-3" aria-hidden="true" />}
      {s.issue ? `${t.proofIssue} ${s.issue}` : `${t.proofAwaiting} ${s.awaiting}`}
    </button>
  )
}

/** Agency list: what is waiting for it, and the button to review the hotels' confirmations. */
export function ProofChip({ reservation: r, onClick }: { reservation: Reservation; onClick: () => void }) {
  const { t } = useApp()
  if (r.status === 'cancelled') return null
  const s = proofSummary(r)
  const shared = s.total - s.notShared
  if (shared === 0) return null
  const tone = s.issue ? 'issue' : s.awaiting ? 'awaiting' : s.allOk ? 'ok' : 'partial'
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        'mt-1 flex w-fit items-center gap-1 rounded-sm px-2 py-0.5 text-[11px] font-bold focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
        tone === 'awaiting' && 'animate-pulse bg-destructive text-white motion-reduce:animate-none',
        tone === 'issue' && 'bg-destructive/10 text-destructive',
        tone === 'ok' && 'bg-success/15 text-success',
        tone === 'partial' && 'bg-secondary text-secondary-foreground',
      )}
    >
      <FileCheck2 className="size-3" aria-hidden="true" />
      {tone === 'awaiting' ? t.proofChipAwaiting : tone === 'issue' ? t.proofChipIssue : t.proofChipOk}
      <span className="font-mono tabular-nums">
        {s.ok}/{s.total}
      </span>
    </button>
  )
}

/** Agency: open each hotel's confirmation email and answer it. */
export function ProofReviewDialog({ reservationId, onClose }: { reservationId: string; onClose: () => void }) {
  const { t, lang, reservations, hotelById, ackHotelProof } = useApp()
  const download = useAttachmentDownload()
  const r = reservations.find((x) => x.id === reservationId)
  const [reporting, setReporting] = useState<string | null>(null)
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [viewed, setViewed] = useState<Record<string, boolean>>({})
  if (!r) return null

  async function answer(stayId: string, status: 'ok' | 'issue') {
    setBusy(true)
    const ok = await ackHotelProof(r!.id, stayId, status, status === 'issue' ? note : undefined)
    setBusy(false)
    if (!ok) return
    toast.success(status === 'ok' ? t.proofAckedToast : t.proofIssueToast)
    setReporting(null)
    setNote('')
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <MailCheck className="size-5" aria-hidden="true" />
            {t.proofDialogTitle}
          </DialogTitle>
          <DialogDescription>
            <span className="font-mono">{r.id}</span> · {r.groupName}
          </DialogDescription>
        </DialogHeader>
        <p className="rounded-md bg-secondary px-3 py-2 text-xs text-pretty">{t.proofDialogDesc}</p>
        <ul className="flex flex-col gap-2">
          {proofStays(r).map((stay) => {
            const n = r.negotiation?.[stay.id]
            const file = sharedProof(n)
            const state = proofState(r, stay.id)
            const ack = currentAck(r, stay.id)
            const stale = file && !ack && r.proofAcks?.[stay.id]
            return (
              <li
                key={stay.id}
                className={cn(
                  'flex flex-col gap-2 rounded-md border p-3',
                  state === 'ok' && 'border-success/40 bg-success/5',
                  state === 'awaiting' && 'border-destructive/50',
                  state === 'issue' && 'border-destructive bg-destructive/5',
                )}
              >
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <p className="text-sm font-semibold">
                    {hotelById(stay.hotelId)?.nameEs}
                    <span className="ml-1.5 text-xs font-normal text-muted-foreground">
                      {cityLabel(stay.city, lang)} · {formatShortDate(stay.checkIn, lang)}–{formatShortDate(stay.checkOut, lang)}
                    </span>
                  </p>
                  {file && <StateChip state={state} />}
                </div>
                {!file ? (
                  <p className="flex items-center gap-1 text-xs text-muted-foreground">
                    <Hourglass className="size-3.5" aria-hidden="true" />
                    {t.proofPendingOps}
                  </p>
                ) : (
                  <>
                    {stale && <p className="text-xs font-semibold text-warning-foreground">{t.proofNewVersion}</p>}
                    <div className="flex flex-wrap gap-1.5">
                      <Button
                        size="xs"
                        variant="outline"
                        onClick={() => {
                          setViewed((v) => ({ ...v, [stay.id]: true }))
                          void download(file)
                        }}
                      >
                        <Eye aria-hidden="true" />
                        {t.proofView}
                      </Button>
                      {state !== 'ok' && (
                        <Button size="xs" disabled={busy || !viewed[stay.id]} onClick={() => answer(stay.id, 'ok')}>
                          <CheckCircle2 aria-hidden="true" />
                          {t.proofAckOk}
                        </Button>
                      )}
                      {reporting !== stay.id && (
                        <Button
                          size="xs"
                          variant="ghost"
                          className="text-destructive hover:bg-destructive/10 hover:text-destructive"
                          disabled={busy || !viewed[stay.id]}
                          onClick={() => {
                            setReporting(stay.id)
                            setNote('')
                          }}
                        >
                          <AlertTriangle aria-hidden="true" />
                          {t.proofAckIssue}
                        </Button>
                      )}
                    </div>
                    {reporting === stay.id && (
                      <div className="flex flex-col gap-1.5">
                        <Label htmlFor={`proof-note-${stay.id}`} className="sr-only">
                          {t.proofIssueNote}
                        </Label>
                        <Textarea
                          id={`proof-note-${stay.id}`}
                          value={note}
                          placeholder={t.proofIssueNote}
                          onChange={(e) => setNote(e.target.value)}
                          className="min-h-16 text-sm"
                          autoFocus
                        />
                        <div className="flex gap-1.5">
                          <Button size="xs" variant="destructive" disabled={busy || !note.trim()} onClick={() => answer(stay.id, 'issue')}>
                            {t.proofIssueSend}
                          </Button>
                          <Button size="xs" variant="ghost" onClick={() => setReporting(null)}>
                            {t.cancel}
                          </Button>
                        </div>
                      </div>
                    )}
                    {ack && (
                      <p className={cn('text-[11px]', ack.status === 'issue' ? 'font-semibold text-destructive' : 'text-muted-foreground')}>
                        <span className="font-mono">
                          {ack.byName} · {stamp(ack.at, lang)}
                        </span>
                        {ack.note && ` · ${ack.note}`}
                      </p>
                    )}
                  </>
                )}
              </li>
            )
          })}
        </ul>
      </DialogContent>
    </Dialog>
  )
}
