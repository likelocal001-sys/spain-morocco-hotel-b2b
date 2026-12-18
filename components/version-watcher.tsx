'use client'

import { useEffect } from 'react'
import { toast } from 'sonner'
import { useApp } from '@/lib/store'

const CHECK_EVERY = 3 * 60_000

/** Nothing is being typed or decided on: a reload loses nothing. */
function idle() {
  const el = document.activeElement
  const typing = el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || (el as HTMLElement | null)?.isContentEditable
  return !typing && !document.querySelector('[role="dialog"]')
}

/**
 * A tab left open keeps running the version it was loaded with, so new screens (e.g. the agency's confirmation
 * popup) would never reach it. Every few minutes, and when the tab comes back to the front, the live version
 * is checked; when it changed the page reloads at once if nothing is being edited, otherwise a notice asks to.
 */
export function VersionWatcher() {
  const { t } = useApp()
  useEffect(() => {
    let loaded: string | undefined = process.env.NEXT_PUBLIC_VERCEL_GIT_COMMIT_SHA || undefined
    let asked = false
    async function check() {
      try {
        const res = await fetch('/api/version', { cache: 'no-store' })
        if (!res.ok) return
        const { version } = (await res.json()) as { version: string }
        if (!loaded) {
          loaded = version
          return
        }
        if (version === loaded || version === 'dev') return
        if (idle()) return window.location.reload()
        if (asked) return
        asked = true
        toast.info(t.newVersion, {
          duration: Infinity,
          action: { label: t.newVersionReload, onClick: () => window.location.reload() },
        })
      } catch {
        // Offline for a moment: try again next time.
      }
    }
    void check()
    const timer = window.setInterval(check, CHECK_EVERY)
    const onShow = () => document.visibilityState === 'visible' && void check()
    document.addEventListener('visibilitychange', onShow)
    return () => {
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', onShow)
    }
  }, [t])
  return null
}
