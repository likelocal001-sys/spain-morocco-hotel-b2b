'use client'

import { Bell, RotateCcw } from 'lucide-react'
import { toast } from 'sonner'
import { useEffect, useRef, useState } from 'react'
import { cityName } from '@/lib/i18n'
import { ACTION_KINDS, notificationSubject, notificationTitle } from '@/lib/notifications'
import { useApp } from '@/lib/store'
import { cn } from '@/lib/utils'

function timeAgo(iso: string, lang: 'ko' | 'es', justNow: string) {
  const minutes = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60_000))
  if (minutes < 1) return justNow
  const rtf = new Intl.RelativeTimeFormat(lang, { numeric: 'auto' })
  if (minutes < 60) return rtf.format(-minutes, 'minute')
  const hours = Math.round(minutes / 60)
  if (hours < 24) return rtf.format(-hours, 'hour')
  return rtf.format(-Math.round(hours / 24), 'day')
}

export function NotificationBell() {
  const { t, lang, notifications, markNotificationsRead, markNotificationsUnread } = useApp()
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  const unread = notifications.filter((n) => !n.readAt)

  useEffect(() => {
    if (!open) return
    const close = (e: MouseEvent | KeyboardEvent) => {
      if (e instanceof KeyboardEvent ? e.key === 'Escape' : !box.current?.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('mousedown', close)
    document.addEventListener('keydown', close)
    return () => {
      document.removeEventListener('mousedown', close)
      document.removeEventListener('keydown', close)
    }
  }, [open])

  return (
    <div ref={box} className="relative">
      <button
        type="button"
        aria-label={unread.length ? t.notificationsUnread(unread.length) : t.notifications}
        aria-expanded={open}
        aria-haspopup="dialog"
        data-testid="notification-bell"
        onClick={() => setOpen((v) => !v)}
        className="relative flex items-center rounded-sm border border-border p-1.5 text-muted-foreground transition-colors hover:border-foreground/40 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none"
      >
        <Bell className="size-4" aria-hidden="true" />
        {unread.length > 0 && (
          <span
            data-testid="notification-count"
            className="absolute -top-1.5 -right-1.5 min-w-4 rounded-full bg-brand px-1 text-center text-[10px] leading-4 font-semibold text-white"
          >
            {unread.length > 99 ? '99+' : unread.length}
          </span>
        )}
      </button>

      {open && (
        <div
          role="dialog"
          aria-label={t.notifications}
          className="absolute right-0 z-50 mt-2 w-[min(22rem,calc(100vw-2rem))] rounded-md border border-border bg-background shadow-lg"
        >
          <div className="flex items-center justify-between border-b border-border px-3 py-2">
            <p className="text-sm font-semibold">{t.notifications}</p>
            {unread.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  const ids = unread.map((n) => n.id)
                  markNotificationsRead(ids)
                  toast(t.notificationsMarkedRead(ids.length), {
                    duration: 10_000,
                    action: { label: t.notificationsUndo, onClick: () => markNotificationsUnread(ids) },
                  })
                }}
                className="text-xs text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
              >
                {t.notificationsMarkAll}
              </button>
            )}
          </div>
          {notifications.length === 0 ? (
            <p className="px-3 py-6 text-center text-xs text-muted-foreground">{t.notificationsEmpty}</p>
          ) : (
            <ul className="max-h-[60vh] divide-y divide-border overflow-y-auto">
              {notifications.map((n) => (
                <li key={n.id} className="relative">
                  <button
                    type="button"
                    onClick={() => !n.readAt && markNotificationsRead([n.id])}
                    className={cn(
                      'flex w-full gap-2 px-3 py-2.5 text-left transition-colors hover:bg-muted/60',
                      !n.readAt && 'bg-brand/5',
                    )}
                  >
                    <span
                      aria-hidden="true"
                      className={cn(
                        'mt-1.5 size-2 shrink-0 rounded-full',
                        n.readAt ? 'bg-transparent' : ACTION_KINDS.has(n.kind) ? 'bg-brand' : 'bg-muted-foreground/50',
                      )}
                    />
                    <span className={cn('min-w-0 flex-1', n.readAt && 'pr-20')}>
                      <span className={cn('block text-xs', !n.readAt && 'font-semibold')}>
                        {notificationTitle(n.kind, t)}
                      </span>
                      <span className="block truncate text-[11px] text-muted-foreground">
                        {notificationSubject(n, n.detail.city ? cityName(n.detail.city, lang) : undefined)}
                      </span>
                      {n.detail.note && (
                        <span className="mt-0.5 block text-[11px] whitespace-pre-wrap text-foreground/80">“{n.detail.note}”</span>
                      )}
                      <span className="mt-0.5 block text-[10px] text-muted-foreground">{timeAgo(n.createdAt, lang, t.justNow)}</span>
                    </span>
                  </button>
                  {n.readAt && (
                    <button
                      type="button"
                      onClick={() => markNotificationsUnread([n.id])}
                      title={t.notificationsMarkUnreadHint}
                      className="absolute top-2 right-2 flex items-center gap-1 rounded-sm border border-border bg-background px-1.5 py-0.5 text-[10px] text-muted-foreground hover:border-foreground/40 hover:text-foreground"
                    >
                      <RotateCcw className="size-3" aria-hidden="true" />
                      {t.notificationsMarkUnread}
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  )
}
