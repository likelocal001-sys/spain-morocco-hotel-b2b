'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { BedDouble, BellRing, PencilLine, Siren, UserRound } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { unassignedSoon } from '@/lib/assignee'
import { unseenRevisions } from '@/lib/format'
import { URGENT_TOAST_ID, useApp } from '@/lib/store'
import type { Reservation } from '@/lib/types'
import { hasOpenCancelRequest } from './cancel-request-dialog'
import { hasOpenRoomChange } from '@/lib/room-change'
import { urgentChangeDays } from '@/lib/proposal'
import { cn } from '@/lib/utils'

export type UrgentFocus = 'cancel' | 'revision' | 'room' | 'unassigned'

export function hasUnseenRevision(r: Reservation) {
  return r.status !== 'cancelled' && unseenRevisions(r).length > 0
}

/** Cancel requests and unseen agency edits: the items operations must never miss. */
export function useUrgentItems() {
  const { reservations } = useApp()
  return useMemo(() => {
    const cancel = reservations.filter(hasOpenCancelRequest)
    const revision = reservations.filter(hasUnseenRevision)
    const room = reservations.filter(hasOpenRoomChange)
    const soon = reservations.filter((r) => urgentChangeDays(r) != null)
    const unassigned = reservations.filter((r) => unassignedSoon(r))
    return {
      cancel,
      revision,
      room,
      soon,
      unassigned,
      total: cancel.length + revision.length + room.length + unassigned.length,
    }
  }, [reservations])
}

type AlertCounts = { cancel: number; room: number; revision: number; unassigned: number }

function urgentTitle(a: AlertCounts, t: ReturnType<typeof useApp>['t']) {
  return [
    a.cancel && `${t.cancelRequested} +${a.cancel}`,
    a.room && `${t.roomChangeBadge} +${a.room}`,
    a.revision && `${t.urgentRevision} +${a.revision}`,
    a.unassigned && `${t.urgentUnassigned} +${a.unassigned}`,
  ]
    .filter(Boolean)
    .join(' · ')
}

function focusOf(a: AlertCounts): UrgentFocus {
  return a.cancel ? 'cancel' : a.room ? 'room' : a.revision ? 'revision' : 'unassigned'
}

function beep() {
  try {
    const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext
    const ctx = new Ctx()
    ;[0, 0.25].forEach((at) => {
      const osc = ctx.createOscillator()
      const gain = ctx.createGain()
      osc.frequency.value = 880
      gain.gain.setValueAtTime(0.15, ctx.currentTime + at)
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + at + 0.2)
      osc.connect(gain).connect(ctx.destination)
      osc.start(ctx.currentTime + at)
      osc.stop(ctx.currentTime + at + 0.2)
    })
  } catch {
    // Audio is a nice-to-have; the banner, toast and title still show.
  }
}

/**
 * Watches for new cancel requests / agency edits: plays a sound, shows a toast that stays until
 * dismissed, sends a desktop notification when allowed, and puts the count in the browser tab title.
 */
export function useUrgentWatcher(onOpen: (focus: UrgentFocus) => void) {
  const { t, loading } = useApp()
  const { cancel, revision, room, unassigned, total } = useUrgentItems()
  const seen = useRef<Set<string> | null>(null)
  const onOpenRef = useRef(onOpen)
  onOpenRef.current = onOpen
  /** What the open pop-up announces, so it can be shown again when the language changes. */
  const [alert, setAlert] = useState<AlertCounts | null>(null)

  useEffect(() => {
    // Wait for the first load, or everything already pending would look new.
    if (loading) return
    const keys = [
      ...cancel.map((r) => `c:${r.id}:${r.cancelRequest?.requestedAt}`),
      ...revision.map((r) => `r:${r.id}:${unseenRevisions(r).at(-1)?.id}`),
      ...room.map((r) => `m:${r.id}:${r.roomChange?.requestedAt}`),
      ...unassigned.map((r) => `u:${r.id}`),
    ]
    if (seen.current === null) {
      // First load: everything already pending is shown by the banner, no sound.
      seen.current = new Set(keys)
      return
    }
    const fresh = keys.filter((k) => !seen.current!.has(k))
    keys.forEach((k) => seen.current!.add(k))
    if (!fresh.length) return
    const newCancel = fresh.filter((k) => k.startsWith('c:')).length
    const newRoom = fresh.filter((k) => k.startsWith('m:')).length
    const newUnassigned = fresh.filter((k) => k.startsWith('u:')).length
    const next = {
      cancel: newCancel,
      room: newRoom,
      unassigned: newUnassigned,
      revision: fresh.length - newCancel - newRoom - newUnassigned,
    }
    beep()
    setAlert((prev) =>
      prev
        ? {
            cancel: prev.cancel + next.cancel,
            room: prev.room + next.room,
            revision: prev.revision + next.revision,
            unassigned: prev.unassigned + next.unassigned,
          }
        : next,
    )
    if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
      const focus = focusOf(next)
      const n = new Notification(`SPAIN HOTEL DESK · ${urgentTitle(next, t)}`, { body: t.urgentToastDesc, requireInteraction: true })
      n.onclick = () => {
        window.focus()
        onOpenRef.current(focus)
        n.close()
      }
    }
  }, [cancel, revision, room, unassigned, loading, t])

  // One pop-up for everything new, always in the current language.
  useEffect(() => {
    if (!alert) return
    const focus = focusOf(alert)
    toast.error(urgentTitle(alert, t), {
      id: URGENT_TOAST_ID,
      duration: Infinity,
      description: t.urgentToastDesc,
      action: {
        label: t.urgentView,
        onClick: () => {
          setAlert(null)
          onOpenRef.current(focus)
        },
      },
      onDismiss: () => setAlert(null),
    })
  }, [alert, t])

  useEffect(() => {
    const base = document.title.replace(/^🔴 \(\d+\) /, '')
    document.title = total ? `🔴 (${total}) ${base}` : base
    return () => {
      document.title = document.title.replace(/^🔴 \(\d+\) /, '')
    }
  }, [total])
}

/** Sticky red banner on every operations tab while anything urgent is open. */
export function UrgentBanner({ onOpen }: { onOpen: (focus: UrgentFocus) => void }) {
  const { t } = useApp()
  const { cancel, revision, room, soon, unassigned, total } = useUrgentItems()
  const [permission, setPermission] = useState<NotificationPermission | 'unsupported'>('default')

  useEffect(() => {
    setPermission(typeof Notification === 'undefined' ? 'unsupported' : Notification.permission)
  }, [])

  if (!total) return null
  return (
    <div
      role="alert"
      className="sticky top-2 z-30 flex flex-col gap-3 rounded-lg border-2 border-destructive bg-destructive px-4 py-3 text-white shadow-lg sm:flex-row sm:items-center"
    >
      <span className="flex items-center gap-2.5">
        <Siren className="size-6 shrink-0 animate-pulse motion-reduce:animate-none" aria-hidden="true" />
        <span className="flex flex-col">
          <span className="text-base font-bold">{t.urgentTitle}</span>
          <span className="text-xs text-white/85">{t.urgentDesc}</span>
          {soon.length > 0 && (
            <span className="mt-1 w-fit rounded-sm bg-white px-2 py-0.5 text-xs font-bold text-destructive">
              {t.urgentSoon} {soon.length}
            </span>
          )}
        </span>
      </span>
      <span className="flex flex-wrap gap-2 sm:ml-auto">
        {cancel.length > 0 && (
          <Button size="sm" className="bg-white font-bold text-destructive hover:bg-white/90" onClick={() => onOpen('cancel')}>
            <BellRing aria-hidden="true" />
            {t.cancelRequested} {cancel.length}
          </Button>
        )}
        {room.length > 0 && (
          <Button size="sm" className="bg-white font-bold text-destructive hover:bg-white/90" onClick={() => onOpen('room')}>
            <BedDouble aria-hidden="true" />
            {t.roomChangeBadge} {room.length}
          </Button>
        )}
        {revision.length > 0 && (
          <Button size="sm" className="bg-white font-bold text-destructive hover:bg-white/90" onClick={() => onOpen('revision')}>
            <PencilLine aria-hidden="true" />
            {t.urgentRevision} {revision.length}
          </Button>
        )}
        {unassigned.length > 0 && (
          <Button size="sm" className="bg-white font-bold text-destructive hover:bg-white/90" onClick={() => onOpen('unassigned')}>
            <UserRound aria-hidden="true" />
            {t.urgentUnassigned} {unassigned.length}
          </Button>
        )}
        {permission === 'default' && (
          <Button
            size="sm"
            variant="outline"
            className="border-white/60 bg-transparent text-white hover:bg-white/10 hover:text-white"
            onClick={async () => setPermission(await Notification.requestPermission())}
          >
            {t.urgentEnableNotify}
          </Button>
        )}
      </span>
    </div>
  )
}

/** "긴급 D-3" next to an open change when check-in is 7 days away or less. */
export function UrgentChangeChip({ reservation, className }: { reservation: Reservation; className?: string }) {
  const { t } = useApp()
  const days = urgentChangeDays(reservation)
  if (days == null) return null
  const label = days > 0 ? `D-${days}` : days === 0 ? t.urgentDday : t.urgentPast
  return (
    <span
      title={t.urgentWindowHint}
      className={cn(
        'flex w-fit items-center gap-1 rounded-sm bg-destructive px-2 py-0.5 text-[11px] font-bold text-white ring-2 ring-destructive/30',
        className,
      )}
    >
      <Siren className="size-3" aria-hidden="true" />
      {t.urgentDays} {label}
    </span>
  )
}
