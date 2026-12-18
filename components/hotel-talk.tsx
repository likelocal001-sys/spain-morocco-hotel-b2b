'use client'

import { useEffect, useRef, useState } from 'react'
import { CheckCheck, LockOpen, MessageCircle, RotateCcw, Send, XCircle } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { formatShortDate, getStays } from '@/lib/format'
import { cityLabel } from '@/lib/i18n'
import { useApp } from '@/lib/store'
import { cn } from '@/lib/utils'
import type { HotelTalkEntry, Reservation } from '@/lib/types'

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
  const { t, lang, role, hotelById, reservations, postHotelTalk } = useApp()
  // Always the latest copy, so a message sent here shows at once.
  const live = reservations.find((x) => x.id === r.id) ?? r
  const mine: HotelTalkEntry['side'] = role === 'client' ? 'agency' : 'ops'
  const stays = getStays(live)
  const talk = live.hotelTalk ?? []
  const [stayId, setStayId] = useState('')
  const [text, setText] = useState('')
  const [sending, setSending] = useState(false)
  const end = useRef<HTMLDivElement>(null)

  useEffect(() => {
    end.current?.scrollIntoView({ block: 'end' })
  }, [talk.length])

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
    if (!body) return
    setSending(true)
    const ok = await postHotelTalk(live.id, stayId || undefined, body)
    setSending(false)
    if (ok) setText('')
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
                    {!own && (
                      <span className="text-[11px] text-slate-700 dark:text-slate-300">
                        {e.byName} · {e.side === 'agency' ? t.talkAgency : t.talkOps}
                      </span>
                    )}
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
          className="flex flex-col gap-2 border-t bg-card px-3 py-3"
          onSubmit={(e) => {
            e.preventDefault()
            void send()
          }}
        >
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
          <div className="flex items-end gap-2">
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
              placeholder={t.talkPlaceholder}
              className="min-h-10 flex-1 resize-none rounded-md border border-input bg-background px-3 py-2 text-sm"
              rows={2}
            />
            <Button type="submit" disabled={!text.trim() || sending} className="bg-[#FEE500] text-black hover:bg-[#FEE500]/80">
              <Send aria-hidden="true" />
              {t.talkSend}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}
