'use client'

import { DatabaseBackup, Download } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import useSWR from 'swr'
import { Button, buttonVariants } from '@/components/ui/button'
import { formatShortDate } from '@/lib/format'
import { useApp } from '@/lib/store'
import type { BackupFile } from '@/lib/backup'

const KEY = '/api/backup'
const fetchBackups = async (): Promise<{ enabled: boolean; files: BackupFile[] }> => {
  const res = await fetch(KEY)
  if (!res.ok) throw new Error(String(res.status))
  return res.json()
}

const kb = (bytes: number) => (bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`)

/** The manager's daily backups: download one to keep a copy off the server, or back up now. */
export function BackupPanel() {
  const { t, lang } = useApp()
  const { data, mutate } = useSWR(KEY, fetchBackups)
  const [busy, setBusy] = useState(false)
  const files = data?.files ?? []

  const backUpNow = async () => {
    setBusy(true)
    try {
      const res = await fetch(KEY, { method: 'POST' })
      if (!res.ok) throw new Error(String(res.status))
      toast.success(t.backupDone)
      mutate()
    } catch {
      toast.error(t.backupFailed)
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="flex flex-col gap-2" aria-labelledby="backup-title">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 id="backup-title" className="flex items-center gap-1.5 text-sm font-semibold">
          <DatabaseBackup className="size-4" aria-hidden="true" />
          {t.backupTitle}
        </h3>
        <Button size="sm" variant="outline" disabled={busy || data?.enabled === false} onClick={backUpNow}>
          {busy ? t.backupRunning : t.backupNow}
        </Button>
      </div>
      <p className="text-xs text-muted-foreground text-pretty">{t.backupHint}</p>
      <div className="rounded-md border bg-card">
        {data?.enabled === false ? (
          <p className="p-3 text-xs text-destructive">{t.backupDisabled}</p>
        ) : files.length === 0 ? (
          <p className="p-3 text-xs text-muted-foreground">{data ? t.backupNone : '…'}</p>
        ) : (
          <ul className="flex max-h-64 flex-col divide-y overflow-y-auto">
            {files.map((f) => (
              <li key={f.name} className="flex items-center justify-between gap-2 px-3 py-1.5 text-xs">
                <span className="font-mono">
                  {formatShortDate(f.date, lang)} · {f.date}
                  {f.date.endsWith('-01') && <span className="ml-1.5 text-muted-foreground">({t.backupMonthly})</span>}
                </span>
                <span className="flex items-center gap-2">
                  <span className="font-mono text-muted-foreground">{kb(f.size)}</span>
                  <a
                    href={`${KEY}?file=${encodeURIComponent(f.name)}`}
                    className={buttonVariants({ size: 'xs', variant: 'ghost' })}
                    aria-label={`${t.backupDownload} ${f.date}`}
                  >
                    <Download aria-hidden="true" />
                    {t.backupDownload}
                  </a>
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  )
}
