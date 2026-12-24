'use client'

import { useEffect, useRef, useState } from 'react'
import { CheckCheck, ChevronDown, ClipboardCheck, ShieldCheck, Landmark, MessageCircle, RotateCcw, XCircle } from 'lucide-react'
import { toast } from 'sonner'
import { HotelTalkDialog } from '@/components/hotel-talk'
import { NegotiationWorkspace } from '@/components/admin/negotiation-workspace'
import { StayLedgerDialog } from '@/components/finance/stay-ledger-dialog'
import { Button } from '@/components/ui/button'
import { cityCurrency } from '@/lib/currency'
import { useMoneyText } from '@/components/money'
import { cityName } from '@/lib/i18n'
import { notificationSubject, notificationTitle, type AppNotification } from '@/lib/notifications'
import { useApp } from '@/lib/store'
import { cn } from '@/lib/utils'

/** What each side is told about in this popup. */
const OPS_KINDS = new Set(['hotel_check_requested', 'hotel_penalty', 'hotel_confirmed', 'hotel_rejected', 'hotel_talk', 'ledger_confirmed', 'ledger_disputed', 'ledger_payment'])
/** Ledger news (finance members only receive ledger_charge). */
export const LEDGER_KINDS = new Set(['ledger_charge', 'ledger_confirmed', 'ledger_disputed', 'ledger_payment'])
export const AGENCY_KINDS = new Set(['hotel_penalty', 'hotel_talk', 'hotel_reopened', 'hotel_unblocked', 'ledger_charge'])
/** Opens the finance dialog (agency) or the ledger tab (operations). */
export const OPEN_FINANCE_EVENT = 'open-finance'

function readSeen(key: string): Set<number> | null {
  try {
    const raw = localStorage.getItem(key)
    return raw ? new Set(JSON.parse(raw) as number[]) : null
  } catch {
    return null
  }
}

function writeSeen(key: string, ids: number[]) {
  try {
    localStorage.setItem(key, JSON.stringify(ids))
  } catch {
    // Storage blocked: the popup still shows, only the desktop alert may repeat.
  }
}

/**
 * Fixed at the bottom right while the reader has unread news about hotels from the other side:
 * - operations: the agency confirmed a hotel, turned one down (with its reason) or wrote in the hotel chat.
 *   "확인" on a rejection releases that hotel's block (the agency sees "(negotiating)" again) so a new hotel
 *   is found.
 * - agency: operations wrote in the hotel chat or reopened a hotel the agency turned down.
 * New ones also raise a Windows notification that stays until clicked. `embedded` places it in the agency's
 * popup stack instead of fixing it itself.
 */
export function AgencyDecisionPopup({ embedded = false, stacked = false }: { embedded?: boolean; stacked?: boolean }) {
  // `stacked`: placed by the caller in the bottom-right stack (operations), otherwise as usual.
  const placed = embedded || stacked
  const { t, lang, role, notifications, reservations, markNotificationsRead, markNotificationsUnread, reopenRejectedHotel } = useApp()
  const money = useMoneyText()
  const agency = role === 'client'
  const kinds = agency ? AGENCY_KINDS : OPS_KINDS
  const seenKey = agency ? 'talk-popup-seen' : 'agency-decision-popup-seen'
  const items = notifications.filter((n) => kinds.has(n.kind) && !n.readAt)
  const [folded, setFolded] = useState(false)
  const [busy, setBusy] = useState(false)
  const [chat, setChat] = useState<string | null>(null)
  // A Moroccan hotel the manager checks: its workspace opens right here.
  const [workspace, setWorkspace] = useState<string | null>(null)
  const [settlement, setSettlement] = useState<{ reservationId: string; stayId?: string } | null>(null)
  const [permission, setPermission] = useState<NotificationPermission | 'unsupported'>('unsupported')

  useEffect(() => {
    setPermission(typeof Notification === 'undefined' ? 'unsupported' : Notification.permission)
  }, [])

  const known = useRef<Set<number> | null>(null)
  const ids = items.map((n) => n.id).join(',')
  useEffect(() => {
    if (known.current === null) known.current = readSeen(seenKey) ?? new Set()
    const fresh = items.filter((n) => !known.current!.has(n.id))
    known.current = new Set(items.map((n) => n.id))
    writeSeen(seenKey, [...known.current])
    if (!fresh.length) return
    setFolded(false)
    if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
      const n = new Notification(`${agency ? 'Hotel Like Local' : 'SPAIN HOTEL DESK'} · ${notificationTitle(fresh[0].kind, t)}`, {
        body: fresh
          .slice(0, 3)
          .map((x) => [subject(x), x.detail.note && `“${x.detail.note}”`].filter(Boolean).join(' '))
          .join('\n'),
        tag: `talk-${fresh[0].id}`,
        requireInteraction: true,
      })
      n.onclick = () => {
        window.focus()
        setFolded(false)
        n.close()
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ids])

  function subject(n: AppNotification) {
    return notificationSubject(n, n.detail.city ? cityName(n.detail.city, lang) : undefined, { withCode: !agency })
  }

  /** A rejection still standing on that stay: acknowledging it releases the block. */
  function stillRejected(n: AppNotification) {
    if (agency || n.kind !== 'hotel_rejected' || !n.reservationId || !n.detail.stay) return false
    const r = reservations.find((x) => x.id === n.reservationId)
    const stay = r?.stays?.find((s) => s.id === n.detail.stay)
    const rej = r?.hotelRejections?.[n.detail.stay]
    return Boolean(stay && rej && rej.hotelId === stay.hotelId && r?.negotiation?.[stay.id]?.steps.includes('optionHeld'))
  }

  async function ack(list: AppNotification[]) {
    setBusy(true)
    let reopened = 0
    for (const n of list) {
      if (!stillRejected(n)) continue
      if (!(await reopenRejectedHotel(n.reservationId!, n.detail.stay!))) {
        setBusy(false)
        return
      }
      reopened++
    }
    const ids = list.map((n) => n.id)
    markNotificationsRead(ids)
    setBusy(false)
    if (reopened) toast.success(t.talkReopenDone(reopened), { duration: 8000 })
    // Pressed by mistake: one click brings them back (the bell can also do it later).
    else
      toast(t.notificationsMarkedRead(ids.length), {
        duration: 10_000,
        action: { label: t.notificationsUndo, onClick: () => markNotificationsUnread(ids) },
      })
  }

  const chatReservation = chat ? reservations.find((r) => r.id === chat) : undefined
  const dialog = (
    <>
      {chatReservation && <HotelTalkDialog reservation={chatReservation} onClose={() => setChat(null)} />}
      {workspace && (
        <NegotiationWorkspace
          reservationId={workspace}
          onClose={() => setWorkspace(null)}
          onConfirm={() => setWorkspace(null)}
          onEmail={() => setWorkspace(null)}
        />
      )}
      {settlement && !workspace && (
        <StayLedgerDialog
          {...settlement}
          onClose={() => setSettlement(null)}
          onOpenBooking={() => {
            setWorkspace(settlement.reservationId)
            setSettlement(null)
          }}
        />
      )}
    </>
  )

  // Same shape as below, so an open workspace is not remounted when the last item is answered.
  if (!items.length) return <>{dialog}</>
  const rejectedCount = items.filter((n) => n.kind === 'hotel_rejected').length
  const okCount = items.filter((n) => n.kind === 'hotel_confirmed').length
  const finCount = items.filter((n) => LEDGER_KINDS.has(n.kind)).length
  const checkCount = items.filter((n) => n.kind === 'hotel_check_requested').length
  const penaltyCount = items.filter((n) => n.kind === 'hotel_penalty').length
  const msgCount = items.length - rejectedCount - okCount - finCount - checkCount - penaltyCount
  const title = t.decisionPopupTitle(okCount, rejectedCount, msgCount, finCount, checkCount, penaltyCount)
  const tone = rejectedCount || penaltyCount ? 'bg-destructive' : checkCount ? 'bg-brand' : agency || msgCount ? 'bg-[#3A1D1D]' : 'bg-success'
  const border = rejectedCount || penaltyCount ? 'border-destructive' : checkCount ? 'border-brand' : agency || msgCount ? 'border-[#3A1D1D]' : 'border-success'

  if (folded)
    return (
      <>
        {dialog}
        <button
          type="button"
          onClick={() => setFolded(false)}
          className={cn(
            'flex items-center gap-2 rounded-full px-4 py-2.5 text-sm font-bold text-white shadow-lg hover:opacity-90',
            !placed && 'fixed right-4 bottom-4 z-40',
            tone,
          )}
        >
          <ClipboardCheck className="size-4 animate-pulse motion-reduce:animate-none" aria-hidden="true" />
          {title}
        </button>
      </>
    )

  return (
    <>
      {dialog}
      <section
        role="alertdialog"
        aria-labelledby={`talk-popup-title-${role}`}
        className={cn(
          'flex max-h-[60dvh] flex-col overflow-hidden rounded-lg border-2 bg-card shadow-2xl',
          placed ? 'w-full' : 'fixed right-4 bottom-4 left-4 z-40 sm:left-auto sm:w-[400px]',
          border,
        )}
      >
        <header className={cn('flex items-start gap-2 px-4 py-3 text-white', tone)}>
          <ClipboardCheck className="mt-0.5 size-5 shrink-0 animate-pulse motion-reduce:animate-none" aria-hidden="true" />
          <div className="min-w-0 flex-1">
            <h2 id={`talk-popup-title-${role}`} className="text-sm font-bold">
              {title}
            </h2>
            <p className="text-xs text-white/90">{agency ? t.talkPopupAgencyDesc : t.decisionPopupDesc}</p>
          </div>
          {!agency && (
            <button type="button" onClick={() => setFolded(true)} aria-label={t.popupFold} title={t.popupFold} className="rounded-sm p-1 hover:bg-white/15">
              <ChevronDown className="size-4" aria-hidden="true" />
            </button>
          )}
        </header>
        <ul className="flex flex-col divide-y overflow-y-auto">
          {items.map((n) => {
            const ledger = LEDGER_KINDS.has(n.kind)
            const rejected = n.kind === 'hotel_rejected' || n.kind === 'ledger_disputed' || n.kind === 'hotel_penalty'
            const reopen = stillRejected(n)
            const check = n.kind === 'hotel_check_requested'
            const Icon = check ? ShieldCheck : ledger && !rejected ? Landmark : rejected ? XCircle : n.kind === 'hotel_confirmed' ? CheckCheck : n.kind === 'hotel_reopened' ? RotateCcw : MessageCircle
            return (
              <li key={n.id} className={cn('flex flex-col gap-1.5 px-4 py-3 text-sm', rejected && 'bg-destructive/5')}>
                <span className="flex items-start gap-2">
                  <Icon
                    className={cn('mt-0.5 size-4 shrink-0', rejected ? 'text-destructive' : n.kind === 'hotel_confirmed' ? 'text-success' : 'text-foreground')}
                    aria-hidden="true"
                  />
                  <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <span className={cn('text-xs font-bold', rejected ? 'text-destructive' : n.kind === 'hotel_confirmed' && 'text-success')}>
                      {notificationTitle(n.kind, t)}
                    </span>
                    <span className="text-xs break-words text-muted-foreground">
                      {subject(n)}
                      {n.detail.hotel && ` · ${n.detail.hotel}`}
                      {(ledger || n.kind === 'hotel_penalty') && n.detail.amount !== undefined && ` · ${money(n.detail.amount, cityCurrency(n.detail.city), lang)}`}
                    </span>
                    {n.detail.note && (
                      <span className="w-fit rounded-xl rounded-tl-sm bg-[#FEE500] px-2.5 py-1 text-xs whitespace-pre-wrap text-black">
                        {n.detail.note}
                      </span>
                    )}
                  </span>
                </span>
                <span className="flex flex-wrap gap-2 pl-6">
                  <Button size="sm" variant={reopen ? 'destructive' : 'outline'} disabled={busy} onClick={() => void ack([n])}>
                    {reopen ? t.talkAckReopen : t.decisionPopupAck}
                  </Button>
                  {ledger && (
                    <Button
                      size="sm"
                      onClick={() =>
                        // Operations: this stay's settlement right here (the ledger tab is the manager's).
                        agency || !n.reservationId
                          ? window.dispatchEvent(new Event(OPEN_FINANCE_EVENT))
                          : setSettlement({ reservationId: n.reservationId, stayId: n.detail.stay })
                      }
                    >
                      <Landmark aria-hidden="true" />
                      {agency ? t.fin.popupOpen : t.fin.popupOpenOps}
                    </Button>
                  )}
                  {check && n.reservationId && (
                    <Button size="sm" onClick={() => setWorkspace(n.reservationId)}>
                      <ShieldCheck aria-hidden="true" />
                      {t.checkPopupOpen}
                    </Button>
                  )}
                  {n.reservationId && !ledger && !check && (
                    <Button size="sm" variant="outline" onClick={() => setChat(n.reservationId)}>
                      <MessageCircle aria-hidden="true" />
                      {t.talkOpen}
                    </Button>
                  )}
                </span>
              </li>
            )
          })}
        </ul>
        {(items.length > 1 || (!embedded && permission === 'default')) && (
          <footer className="flex flex-wrap gap-2 border-t bg-muted/40 px-4 py-2.5">
            {items.length > 1 && (
              <Button size="sm" disabled={busy} onClick={() => void ack(items)}>
                {t.decisionPopupAckAll}
              </Button>
            )}
            {!embedded && permission === 'default' && (
              <Button size="sm" variant="outline" onClick={async () => setPermission(await Notification.requestPermission())}>
                {t.urgentEnableNotify}
              </Button>
            )}
          </footer>
        )}
      </section>
    </>
  )
}
