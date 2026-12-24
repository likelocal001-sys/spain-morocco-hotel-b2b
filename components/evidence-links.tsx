'use client'

import { useEffect, useState } from 'react'
import { ExternalLink, Paperclip, X } from 'lucide-react'
import { toast } from 'sonner'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { viewAttachment, viewLink } from '@/lib/attachments'
import { useApp } from '@/lib/store'
import type { AttachedFile } from '@/lib/types'
import { cn } from '@/lib/utils'

/** Most screenshots one email capture may take. */
export const MAX_CAPTURES = 10

/** The files of one capture as a record stores them: the first, and the rest in order. */
export function splitFiles(files: AttachedFile[]): { evidence?: AttachedFile; extra?: AttachedFile[] } {
  return { evidence: files[0], extra: files.length > 1 ? files.slice(1) : undefined }
}

/**
 * Opens the captures of one email, each in a new tab. One file: the label is the link. Several: the label, then one numbered
 * link per screenshot.
 */
export function EvidenceLinks({
  files,
  label,
  icon: Icon = Paperclip,
  className,
}: {
  files: AttachedFile[]
  label: string
  icon?: typeof Paperclip
  className?: string
}) {
  // Shown inside the page: a new tab can be blocked, or saved as a download, on tablets and phones.
  const [shown, setShown] = useState<number | null>(null)
  if (files.length === 0) return null
  const link = 'font-medium text-primary underline-offset-2 hover:underline'
  const viewer = shown !== null && <EvidenceViewer files={files} title={label} start={shown} onClose={() => setShown(null)} />
  if (files.length === 1) {
    return (
      <>
        {viewer}
        <button type="button" onClick={() => setShown(0)} className={cn('inline-flex w-fit items-center gap-1', link, className)}>
          <Icon className="size-3 shrink-0" aria-hidden="true" />
          {label}
        </button>
      </>
    )
  }
  return (
    <span className={cn('inline-flex flex-wrap items-center gap-1', className)}>
      {viewer}
      <Icon className="size-3 shrink-0 text-primary" aria-hidden="true" />
      <button type="button" onClick={() => setShown(0)} className={link}>
        {label}
      </button>
      {files.map((file, i) => (
        <button
          key={`${i}:${file.path ?? ''}`}
          type="button"
          title={file.name}
          aria-label={`${label} ${i + 1}/${files.length}`}
          onClick={() => setShown(i)}
          className={cn('rounded-sm border border-primary/30 px-1 font-mono tabular-nums', link)}
        >
          {i + 1}
        </button>
      ))}
    </span>
  )
}

const IMAGE = /\.(png|jpe?g|webp|gif|bmp)$/i
/** Shown in the page; anything else (a Word file) is opened in its own tab. */
const PREVIEW = /\.(png|jpe?g|webp|gif|bmp|pdf)$/i

/** The email's screenshots shown in the page, one under the other, each with a link to open it in a new tab. */
export function EvidenceViewer({ files, title, start = 0, onClose }: { files: AttachedFile[]; title: string; start?: number; onClose: () => void }) {
  const { t } = useApp()
  const [urls, setUrls] = useState<(string | undefined)[] | null>(null)
  // Signed once per set of files (the parent passes a new array on every render).
  const key = files.map((f) => f.path ?? f.name).join('|')
  useEffect(() => {
    let live = true
    void Promise.all(files.map((f) => viewLink(f))).then((list) => {
      if (!live) return
      setUrls(list)
      if (list.every((u) => !u)) toast.error(t.downloadFailed)
    })
    return () => {
      live = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])
  useEffect(() => {
    if (urls && start > 0) document.getElementById(`evidence-view-${start}`)?.scrollIntoView({ block: 'start' })
  }, [urls, start])

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="flex max-h-[94dvh] flex-col gap-3 sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{t.evidenceViewerDesc}</DialogDescription>
        </DialogHeader>
        <ol className="-mx-1 flex flex-1 flex-col gap-4 overflow-y-auto px-1">
          {files.map((file, i) => {
            const url = urls?.[i]
            return (
              <li key={`${i}:${file.path ?? ''}`} id={`evidence-view-${i}`} className="flex flex-col gap-1.5">
                <span className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="font-medium">
                    {files.length > 1 && `${i + 1}/${files.length} · `}
                    {file.name}
                  </span>
                  {url && (
                    <a href={url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 font-medium text-primary hover:underline">
                      <ExternalLink className="size-3.5" aria-hidden="true" />
                      {t.evidenceOpenTab}
                    </a>
                  )}
                </span>
                {!urls ? (
                  <div className="h-40 animate-pulse rounded-md bg-muted" />
                ) : !url ? (
                  <p className="rounded-md bg-muted px-3 py-6 text-center text-xs text-muted-foreground">{t.downloadFailed}</p>
                ) : !PREVIEW.test(file.name) ? (
                  // A Word file cannot be shown in the page: opened in a new tab (downloaded) instead.
                  <a
                    href={url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex items-center justify-center gap-1.5 rounded-md border bg-muted px-3 py-6 text-sm font-medium text-primary hover:underline"
                  >
                    <ExternalLink className="size-4" aria-hidden="true" />
                    {t.evidenceOpenFile(file.name)}
                  </a>
                ) : IMAGE.test(file.name) ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={url} alt={file.name} className="w-full rounded-md border bg-white" />
                ) : (
                  <iframe src={url} title={file.name} className="h-[70dvh] w-full rounded-md border bg-white" />
                )}
              </li>
            )
          })}
        </ol>
      </DialogContent>
    </Dialog>
  )
}

/** The screenshots attached so far, each with its name (opens it) and a remove button. */
export function EvidenceFileList({ files, onRemove }: { files: AttachedFile[]; onRemove?: (index: number) => void }) {
  const { t } = useApp()
  if (files.length === 0) return null
  return (
    <ol className="flex flex-col gap-0.5">
      {files.map((file, i) => (
        <li key={`${i}:${file.path ?? ''}`} className="flex items-center gap-1.5 text-xs">
          <span className="w-4 text-right font-mono text-[11px] text-muted-foreground tabular-nums">{i + 1}</span>
          <button
            type="button"
            onClick={async () => {
              if ((await viewAttachment(file)) !== 'ok') toast.error(t.downloadFailed)
            }}
            className="min-w-0 truncate font-medium text-success hover:underline"
          >
            {file.name}
          </button>
          {onRemove && (
            <button
              type="button"
              onClick={() => onRemove(i)}
              aria-label={`${t.evidenceRemove} ${i + 1}`}
              className="rounded-sm p-0.5 text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
            >
              <X className="size-3" aria-hidden="true" />
            </button>
          )}
        </li>
      ))}
    </ol>
  )
}
