'use client'

import { useEffect, useRef, useState } from 'react'
import { CheckCheck, ChevronDown, ClipboardCheck, XCircle } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { cityName } from '@/lib/i18n'
import { notificationSubject, notificationTitle, type AppNotification } from '@/lib/notifications'
import { useApp } from '@/lib/store'
import { cn } from '@/lib/utils'

const KINDS = new Set(['hotel_confirmed', 'hotel_rejected'])
const SEEN_KEY = 'agency-decision-popup-seen'

function readSeen(): Set<number> | null {
  try {
    const raw = localStorage.getItem(SEEN_KEY)
    return raw ? new Set(JSON.parse(raw) as number[]) : null
  } catch {
    return null
  }
}

function writeSeen(ids: number[]) {
  try {
    localStorage.setItem(SEEN_KEY, JSON.stringify(ids))
  } catch {
    // Storage blocked: the popup still shows, only the desktop alert may repeat.
  }
}

/**
 * Operations: fixed at the bottom right while an agency's confirmation or rejection of a booked hotel is
 * unread (the hotel_confirmed / hotel_rejected notifications). "확인" marks it read; a rejection shows the
 * agency's reason. New ones also raise a Windows notification that stays until clicked.
 */
export function AgencyDecisionPopup() {
  const { t, lang, notifications, markNotificationsRead } = useApp()
  const items = notifications.filter((n) => KINDS.has(n.kind) && !n.readAt)
  const [folded, setFolded] = useState(false)
  const [permission, setPermission] = useState<NotificationPermission | 'unsupported'>('unsupported')

  useEffect(() => {
    setPermission(typeof Notification === 'undefined' ? 'unsupported' : Notification.permission)
  }, [])

  const known = useRef<Set<number> | null>(null)
  const ids = items.map((n) => n.id).join(',')
  useEffect(() => {
    if (known.current === null) known.current = readSeen() ?? new Set()
    const fresh = items.filter((n) => !known.current!.has(n.id))
    known.current = new Set(items.map((n) => n.id))
    writeSeen([...known.current])
    if (!fresh.length) return
    setFolded(false)
    if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
      const rejected = fresh.some((n) => n.kind === 'hotel_rejected')
      const n = new Notification(`SPAIN HOTEL DESK · ${rejected ? t.nHotelRejected : t.nHotelConfirmed}`, {
        body: fresh.slice(0, 3).map((x) => subject(x)).join('\n'),
        tag: `agency-decision-${fresh[0].id}`,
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
    return notificationSubject(n, n.detail.city ? cityName(n.detail.city, lang) : undefined)
  }

  if (!items.length) return null
  const rejectedCount = items.filter((n) => n.kind === 'hotel_rejected').length
  const title = t.decisionPopupTitle(items.length - rejectedCount, rejectedCount)

  if (folded)
    return (
      <button
        type="button"
        onClick={() => setFolded(false)}
        className={cn(
          'fixed right-4 bottom-4 z-40 flex items-center gap-2 rounded-full px-4 py-2.5 text-sm font-bold text-white shadow-lg',
          rejectedCount ? 'bg-destructive hover:bg-destructive/90' : 'bg-success hover:bg-success/90',
        )}
      >
        <ClipboardCheck className="size-4 animate-pulse motion-reduce:animate-none" aria-hidden="true" />
        {title}
      </button>
    )

  return (
    <section
      role="alertdialog"
      aria-labelledby="agency-decision-popup-title"
      className={cn(
        'fixed right-4 bottom-4 left-4 z-40 flex max-h-[70dvh] flex-col overflow-hidden rounded-lg border-2 bg-card shadow-2xl sm:left-auto sm:w-[380px]',
        rejectedCount ? 'border-destructive' : 'border-success',
      )}
    >
      <header className={cn('flex items-start gap-2 px-4 py-3 text-white', rejectedCount ? 'bg-destructive' : 'bg-success')}>
        <ClipboardCheck className="mt-0.5 size-5 shrink-0 animate-pulse motion-reduce:animate-none" aria-hidden="true" />
        <div className="min-w-0 flex-1">
          <h2 id="agency-decision-popup-title" className="text-sm font-bold">
            {title}
          </h2>
          <p className="text-xs text-white/90">{t.decisionPopupDesc}</p>
        </div>
        <button
          type="button"
          onClick={() => setFolded(true)}
          aria-label={t.popupFold}
          title={t.popupFold}
          className="rounded-sm p-1 hover:bg-white/15"
        >
          <ChevronDown className="size-4" aria-hidden="true" />
        </button>
      </header>
      <ul className="flex flex-col divide-y overflow-y-auto">
        {items.map((n) => {
          const rejected = n.kind === 'hotel_rejected'
          return (
            <li key={n.id} className={cn('flex items-start gap-2 px-4 py-3 text-sm', rejected && 'bg-destructive/5')}>
              {rejected ? (
                <XCircle className="mt-0.5 size-4 shrink-0 text-destructive" aria-hidden="true" />
              ) : (
                <CheckCheck className="mt-0.5 size-4 shrink-0 text-success" aria-hidden="true" />
              )}
              <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className={cn('text-xs font-bold', rejected ? 'text-destructive' : 'text-success')}>{notificationTitle(n.kind, t)}</span>
                <span className="text-xs break-words text-muted-foreground">{subject(n)}</span>
                {n.detail.note && <span className="text-xs whitespace-pre-wrap text-foreground">“{n.detail.note}”</span>}
              </span>
              <Button size="sm" variant="outline" onClick={() => markNotificationsRead([n.id])}>
                {t.decisionPopupAck}
              </Button>
            </li>
          )
        })}
      </ul>
      {(items.length > 1 || permission === 'default') && (
        <footer className="flex flex-wrap gap-2 border-t bg-muted/40 px-4 py-2.5">
          {items.length > 1 && (
            <Button size="sm" onClick={() => markNotificationsRead(items.map((n) => n.id))}>
              {t.decisionPopupAckAll}
            </Button>
          )}
          {permission === 'default' && (
            <Button size="sm" variant="outline" onClick={async () => setPermission(await Notification.requestPermission())}>
              {t.urgentEnableNotify}
            </Button>
          )}
        </footer>
      )}
    </section>
  )
}
