'use client'

import { useEffect, useState } from 'react'
import { BellRing } from 'lucide-react'
import { useApp } from '@/lib/store'

/**
 * Next to the bell, for everyone: turns on Windows notifications (new confirmation requests, messages, urgent
 * changes), which show even while the site is behind another window. Gone once allowed.
 */
export function DesktopNotifyButton() {
  const { t } = useApp()
  const [permission, setPermission] = useState<NotificationPermission | 'unsupported'>('unsupported')
  useEffect(() => {
    setPermission(typeof Notification === 'undefined' ? 'unsupported' : Notification.permission)
  }, [])
  // Once allowed (or blocked in the browser's own settings) there is nothing to press here.
  if (permission !== 'default') return null
  return (
    <button
      type="button"
      title={t.popupEnableNotify}
      aria-label={t.popupEnableNotify}
      onClick={async () => {
        const next = await Notification.requestPermission()
        setPermission(next)
        if (next === 'granted') new Notification('Hotel Like Local', { body: t.desktopNotifyOn })
      }}
      className="flex items-center gap-1 rounded-sm border border-brand/60 bg-brand/10 px-2 py-1 text-xs font-semibold text-brand hover:bg-brand/20"
    >
      <BellRing className="size-3.5 animate-pulse" aria-hidden="true" />
      <span className="hidden xl:inline">{t.popupEnableNotify}</span>
    </button>
  )
}
