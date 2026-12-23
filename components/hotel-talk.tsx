'use client'

import { useEffect, useRef, useState } from 'react'
import useSWR from 'swr'
import { toast } from 'sonner'
import { CheckCheck, FileText, Loader2, LockOpen, MessageCircle, Paperclip, RotateCcw, Send, X, XCircle } from 'lucide-react'
import {
  IMAGE_EXTENSIONS,
  downloadAttachment,
  fileExtension,
  uploadAttachment,
  validateAttachment,
  viewAttachment,
  viewLink,
} from '@/lib/attachments'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { formatShortDate, getStays } from '@/lib/format'
import { cityLabel } from '@/lib/i18n'
import { useApp } from '@/lib/store'
import { cn } from '@/lib/utils'
import type { AttachedFile, HotelTalkEntry, Reservation } from '@/lib/types'

/** "💬 대화 (3)" on a booking: opens the chat between the agency and operations about its hotels. */
export function HotelTalkButton({ reservation, className }: { reservation: Reservation; className?: string }) {
  const { t } = useApp()
  const [open, setOpen] = useState(false)
  const count = reservation.hotelTalk?.length ?? 0
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className={cn(
          'flex w-fit items-center gap-1 rounded-sm px-1.5 py-0.5 text-[11px] font-semibold',
          count ? 'bg-[#FEE500] text-black hover:bg-[#FEE500]/80' : 'border border-border text-muted-foreground hover:text-foreground',
          className,
        )}
      >
        <MessageCircle className="size-3.5" aria-hidden="true" />
        {t.talkOpen}
        {count > 0 && ` (${count})`}
      </button>
      {open && <HotelTalkDialog reservation={reservation} onClose={() => setOpen(false)} />}
    </>
  )
}

const dayOf = (iso: string) => iso.slice(0, 10)
const timeOf = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })

/** The chat, laid out like a messenger: our side on the right in yellow, the other side on the left. */
export function HotelTalkDialog({ reservation: r, onClose }: { reservation: Reservation; onClose: () => void }) {
  const { t, lang, role, profile, hotelById, reservations, postHotelTalk, agencyName } = useApp()
  // Always the latest copy, so a message sent here shows at once.
  const live = reservations.find((x) => x.id === r.id) ?? r
  const mine: HotelTalkEntry['side'] = role === 'client' ? 'agency' : 'ops'
  const stays = getStays(live)
  const talk = live.hotelTalk ?? []
  const [stayId, setStayId] = useState('')
  const [text, setText] = useState('')
  const [sending, setSending] = useState(false)
  const [pending, setPending] = useState<File[]>([])
  const [dragging, setDragging] = useState(false)
  const picker = useRef<HTMLInputElement>(null)
  const end = useRef<HTMLDivElement>(null)

  function addFiles(list: Iterable<File>) {
    const next = [...pending]
    for (const file of list) {
      const problem = validateAttachment(file, 'talk')
      if (problem === 'type') toast.error(t.talkFileType(file.name))
      else if (problem === 'size') toast.error(t.talkFileSize(file.name))
      else if (next.length >= 10) {
        toast.error(t.talkFileMax)
        break
      } else next.push(file)
    }
    setPending(next)
  }

  useEffect(() => {
    end.current?.scrollIntoView({ block: 'end' })
  }, [talk.length])

  /** Who wrote it: operations, or the agency (by name for operations, who talk to many agencies). */
  function sideLabel(e: HotelTalkEntry) {
    if (e.side === 'ops') return t.talkOps
    const agency = mine === 'ops' ? agencyName(live.agencyId) : ''
    return agency ? `${t.talkAgency} ${agency}` : t.talkAgency
  }

  function about(e: HotelTalkEntry) {
    const stay = stays.find((s) => s.id === e.stay)
    if (!stay) return e.stay ? undefined : t.talkWholeBooking
    // The agency sees a hotel's name only where it decided on it (confirmed or turned down).
    const showHotel = mine === 'ops' || e.kind === 'approve' || e.kind === 'reject'
    const hotel = showHotel ? hotelById(e.hotelId)?.nameEs : undefined
    return [cityLabel(stay.city, lang), formatShortDate(stay.checkIn, lang), hotel].filter(Boolean).join(' · ')
  }

  async function send() {
    const body = text.trim()
    if ((!body && !pending.length) || sending) return
    setSending(true)
    let files: AttachedFile[] = []
    try {
      files = await Promise.all(pending.map((f) => uploadAttachment(f, 'talk')))
    } catch {
      toast.error(t.talkUploadFailed)
      setSending(false)
      return
    }
    const ok = await postHotelTalk(live.id, stayId || undefined, body, files)
    setSending(false)
    if (ok) {
      setText('')
      setPending([])
    }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="flex max-h-[90dvh] flex-col gap-0 overflow-hidden p-0 sm:max-w-lg">
        <DialogHeader className="border-b px-4 py-3">
          <DialogTitle className="flex items-center gap-2 text-base">
            <MessageCircle className="size-4" aria-hidden="true" />
            {t.talkTitle}
          </DialogTitle>
          <DialogDescription>
            {live.groupName} · {t.talkDesc}
          </DialogDescription>
        </DialogHeader>
        <div className="min-h-64 flex-1 overflow-y-auto bg-[#B2C7DA] px-3 py-4 dark:bg-slate-800" role="log" aria-label={t.talkTitle}>
          {talk.length === 0 && <p className="py-10 text-center text-xs text-slate-700 dark:text-slate-300">{t.talkEmpty}</p>}
          <ol className="flex flex-col gap-2">
            {talk.map((e, i) => {
              const own = e.side === mine
              const newDay = i === 0 || dayOf(talk[i - 1].at) !== dayOf(e.at)
              const label = about(e)
              const event = e.kind !== 'message'
              return (
                <li key={e.id} className="flex flex-col gap-2">
                  {newDay && (
                    <span className="mx-auto rounded-full bg-black/15 px-3 py-0.5 text-[11px] text-white dark:bg-white/10">
                      {dayOf(e.at)}
                    </span>
                  )}
                  <div className={cn('flex flex-col gap-0.5', own ? 'items-end' : 'items-start')}>
                    <span className="text-[11px] text-slate-700 dark:text-slate-300" data-testid="talk-author">
                      <span className="font-semibold">{e.byName || '—'}</span>
                      {e.byId && e.byId === profile.id && ` (${t.talkMe})`} · {sideLabel(e)}
                    </span>
                    <div className={cn('flex max-w-[85%] items-end gap-1', own && 'flex-row-reverse')}>
                      <div
                        className={cn(
                          'rounded-2xl px-3 py-2 text-sm whitespace-pre-wrap text-black shadow-sm',
                          own ? 'rounded-tr-sm bg-[#FEE500]' : 'rounded-tl-sm bg-white',
                          (e.kind === 'reject' || e.kind === 'unblock') && 'ring-2 ring-destructive',
                          e.kind === 'approve' && 'ring-2 ring-success',
                        )}
                      >
                        {event && (
                          <span
                            className={cn(
                              'mb-0.5 flex items-center gap-1 text-xs font-bold',
                              e.kind === 'reject' || e.kind === 'unblock' ? 'text-destructive' : e.kind === 'approve' ? 'text-success' : 'text-slate-700',
                            )}
                          >
                            {e.kind === 'reject' ? (
                              <XCircle className="size-3.5" aria-hidden="true" />
                            ) : e.kind === 'approve' ? (
                              <CheckCheck className="size-3.5" aria-hidden="true" />
                            ) : e.kind === 'unblock' ? (
                              <LockOpen className="size-3.5" aria-hidden="true" />
                            ) : (
                              <RotateCcw className="size-3.5" aria-hidden="true" />
                            )}
                            {e.kind === 'reject' ? t.talkRejected : e.kind === 'approve' ? t.talkApproved : e.kind === 'unblock' ? t.talkUnblocked : t.talkReopened}
                          </span>
                        )}
                        {label && <span className="mb-0.5 block text-[11px] text-slate-600">{label}</span>}
                        {e.files?.length ? <TalkFiles files={e.files} /> : null}
                        {e.text}
                      </div>
                      <span className="shrink-0 text-[10px] text-slate-700 dark:text-slate-300">{timeOf(e.at)}</span>
                    </div>
                  </div>
                </li>
              )
            })}
          </ol>
          <div ref={end} />
        </div>
        <form
          className={cn('relative flex flex-col gap-2 border-t bg-card px-3 py-3', dragging && 'ring-2 ring-primary ring-inset')}
          onSubmit={(e) => {
            e.preventDefault()
            void send()
          }}
          onDragOver={(e) => {
            if (!e.dataTransfer.types.includes('Files')) return
            e.preventDefault()
            setDragging(true)
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => {
            if (!e.dataTransfer.files.length) return
            e.preventDefault()
            setDragging(false)
            addFiles(e.dataTransfer.files)
          }}
        >
          {dragging && (
            <span className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center bg-primary/10 text-sm font-semibold text-primary">
              {t.talkDropHere}
            </span>
          )}
          <select
            aria-label={t.talkAbout}
            value={stayId}
            onChange={(e) => setStayId(e.target.value)}
            className="h-8 rounded-md border border-input bg-background px-2 text-xs"
          >
            <option value="">{t.talkWholeBooking}</option>
            {stays.map((s) => (
              <option key={s.id} value={s.id}>
                {cityLabel(s.city, lang)} · {formatShortDate(s.checkIn, lang)}
              </option>
            ))}
          </select>
          {pending.length > 0 && (
            <ul aria-label={t.talkAttach} className="flex flex-wrap gap-1.5">
              {pending.map((f, i) => (
                <li key={`${f.name}-${i}`} className="flex max-w-[14rem] items-center gap-1 rounded-md border bg-muted px-2 py-1 text-xs">
                  <FileText className="size-3.5 shrink-0" aria-hidden="true" />
                  <span className="truncate">{f.name}</span>
                  <span className="shrink-0 text-muted-foreground">{sizeLabel(f.size)}</span>
                  <button
                    type="button"
                    disabled={sending}
                    aria-label={t.talkRemoveFile(f.name)}
                    onClick={() => setPending(pending.filter((_, k) => k !== i))}
                    className="shrink-0 rounded-sm p-0.5 hover:bg-background"
                  >
                    <X className="size-3" aria-hidden="true" />
                  </button>
                </li>
              ))}
            </ul>
          )}
          <div className="flex items-end gap-2">
            <input
              ref={picker}
              type="file"
              multiple
              hidden
              aria-label={t.talkAttach}
              data-testid="talk-file-input"
              onChange={(e) => {
                if (e.target.files) addFiles(e.target.files)
                e.target.value = ''
              }}
            />
            <Button
              type="button"
              variant="outline"
              size="icon"
              disabled={sending}
              title={`${t.talkAttach} — ${t.talkAttachHint}`}
              aria-label={t.talkAttach}
              onClick={() => picker.current?.click()}
            >
              <Paperclip aria-hidden="true" />
            </Button>
            <textarea
              aria-label={t.talkMessage}
              value={text}
              maxLength={2000}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault()
                  void send()
                }
              }}
              onPaste={(e) => {
                const files = [...e.clipboardData.files]
                if (!files.length) return
                e.preventDefault()
                // A pasted screenshot has no useful name.
                addFiles(files.map((f, i) => (f.name && f.name !== 'image.png' ? f : new File([f], `screenshot-${Date.now()}-${i}.${fileExtension(f.name) || 'png'}`, { type: f.type }))))
              }}
              placeholder={t.talkPlaceholder}
              className="min-h-10 flex-1 resize-none rounded-md border border-input bg-background px-3 py-2 text-sm"
              rows={2}
            />
            <Button
              type="submit"
              disabled={(!text.trim() && !pending.length) || sending}
              className="bg-[#FEE500] text-black hover:bg-[#FEE500]/80"
            >
              {sending ? <Loader2 className="animate-spin" aria-hidden="true" /> : <Send aria-hidden="true" />}
              {sending && pending.length ? t.talkUploading : t.talkSend}
            </Button>
          </div>
          <p className="text-[10px] text-muted-foreground">{t.talkAttachHint}</p>
        </form>
      </DialogContent>
    </Dialog>
  )
}

const sizeLabel = (bytes: number) =>
  bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)}MB` : `${Math.max(1, Math.round(bytes / 1024))}KB`

const isImage = (f: AttachedFile) => IMAGE_EXTENSIONS.includes(fileExtension(f.path ?? f.name))

/** Files of a message: pictures shown small (click to open full size), other files as a chip to download. */
function TalkFiles({ files }: { files: AttachedFile[] }) {
  const { t } = useApp()
  const open = async (f: AttachedFile, view: boolean) => {
    const result = view ? await viewAttachment(f) : await downloadAttachment(f)
    if (result !== 'ok') toast.error(t.talkFileOpenFailed)
  }
  return (
    <span className="mb-1 flex flex-col gap-1">
      {files.map((f) =>
        isImage(f) ? (
          <TalkImage key={f.path} file={f} onOpen={() => void open(f, true)} />
        ) : (
          <button
            key={f.path}
            type="button"
            onClick={() => void open(f, fileExtension(f.name) === 'pdf')}
            className="flex max-w-full items-center gap-2 rounded-lg border border-black/10 bg-white/70 px-2 py-1.5 text-left text-xs hover:bg-white"
          >
            <FileText className="size-5 shrink-0 text-slate-600" aria-hidden="true" />
            <span className="min-w-0">
              <span className="block truncate font-medium">{f.name}</span>
              <span className="text-[10px] text-slate-600">{sizeLabel(f.size)}</span>
            </span>
          </button>
        ),
      )}
    </span>
  )
}

function TalkImage({ file, onOpen }: { file: AttachedFile; onOpen: () => void }) {
  // Signed for 10 minutes: signed again every 9 while shown, and at once if a kept link has run out.
  const { data: src, mutate } = useSWR(file.path ? ['talk-image', file.path] : null, () => viewLink(file, 600), {
    dedupingInterval: 9 * 60_000,
    refreshInterval: 9 * 60_000,
  })
  const retried = useRef<string | undefined>(undefined)
  return (
    <button type="button" onClick={onOpen} title={file.name} aria-label={file.name} className="block overflow-hidden rounded-lg">
      {src ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={src} alt={file.name} onError={() => {
            // Once per link, so a file that is really gone does not loop.
            if (retried.current === src) return
            retried.current = src
            void mutate()
          }} className="max-h-56 max-w-full object-contain" />
      ) : (
        <span className="flex h-24 w-32 items-center justify-center bg-black/5">
          <Loader2 className="size-4 animate-spin text-slate-500" aria-hidden="true" />
        </span>
      )}
    </button>
  )
}
