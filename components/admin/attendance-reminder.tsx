'use client'

import { Bell, LogIn, LogOut } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import useSWR from 'swr'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DEFAULT_SETTINGS, attendanceReminder, todayIn } from '@/lib/attendance'
import { useApp } from '@/lib/store'
import { SETTINGS_KEY, fetchSettings, fetchToday, usePunch } from './attendance-tab'

const SNOOZE_KEY = 'attendance-snooze'
const SNOOZE_MS = 30 * 60 * 1000

function snoozedUntil(): number {
  try {
    return Number(sessionStorage.getItem(SNOOZE_KEY)) || 0
  } catch {
    return 0
  }
}

/**
 * Staff only: as soon as the system opens on a workday without a check-in, a window asks to clock in (and,
 * after the end of the day, to clock out). "Later" hides it for 30 minutes; it comes back on every visit.
 */
export function AttendanceReminder() {
  const { t, profile } = useApp()
  const { data: settings = DEFAULT_SETTINGS, isLoading } = useSWR(SETTINGS_KEY, fetchSettings)
  const today = todayIn(settings.timezone)
  const { data: record, isLoading: loadingToday } = useSWR(['attendance-today', profile.id, today] as [string, string, string], fetchToday, {
    refreshInterval: 5 * 60 * 1000,
  })
  const [now, setNow] = useState(() => Date.now())
  const [snooze, setSnooze] = useState(snoozedUntil)
  const { punch, busy } = usePunch()
  const [permission, setPermission] = useState<NotificationPermission | 'unsupported'>(() =>
    typeof Notification === 'undefined' ? 'unsupported' : Notification.permission,
  )
  const notified = useRef<string | null>(null)

  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 60 * 1000)
    return () => clearInterval(id)
  }, [])

  const due = isLoading || loadingToday ? null : attendanceReminder(record, settings, now)
  const open = due !== null && now >= snooze

  // A system notification too, once per reminder, when the browser allows it.
  useEffect(() => {
    if (!open || permission !== 'granted' || notified.current === `${today}-${due}`) return
    notified.current = `${today}-${due}`
    try {
      new Notification(due === 'in' ? t.attRemindInTitle : t.attRemindOutTitle, {
        body: due === 'in' ? t.attRemindInBody : t.attRemindOutBody,
        tag: 'attendance',
      })
    } catch {
      // Some browsers only show notifications from a service worker: the window is enough.
    }
  }, [open, permission, due, today, t])

  const later = () => {
    const until = Date.now() + SNOOZE_MS
    try {
      sessionStorage.setItem(SNOOZE_KEY, String(until))
    } catch {
      // Private mode: the snooze lasts for this page only.
    }
    setSnooze(until)
  }

  const enableNotifications = async () => {
    if (typeof Notification === 'undefined') return
    setPermission(await Notification.requestPermission())
  }

  if (!due) return null
  return (
    <Dialog open={open} onOpenChange={(next) => !next && later()}>
      <DialogContent className="sm:max-w-md" data-attendance-reminder={due}>
        <DialogHeader>
          <DialogTitle>{due === 'in' ? t.attRemindInTitle : t.attRemindOutTitle}</DialogTitle>
          <DialogDescription>{due === 'in' ? t.attRemindInBody : t.attRemindOutBody}</DialogDescription>
        </DialogHeader>
        {permission === 'default' && (
          <Button variant="ghost" size="sm" className="w-fit" onClick={enableNotifications}>
            <Bell aria-hidden="true" />
            {t.attNotifyEnable}
          </Button>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={later}>
            {t.attRemindLater}
          </Button>
          <Button size="lg" disabled={busy} onClick={() => punch(due === 'in' ? 'clock_in' : 'clock_out')}>
            {due === 'in' ? <LogIn aria-hidden="true" /> : <LogOut aria-hidden="true" />}
            {due === 'in' ? t.attClockIn : t.attClockOut}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
