'use client'

import { Paperclip, X } from 'lucide-react'
import { toast } from 'sonner'
import { viewAttachment } from '@/lib/attachments'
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
  const { t } = useApp()
  if (files.length === 0) return null
  const open = async (file: AttachedFile) => {
    if ((await viewAttachment(file)) !== 'ok') toast.error(t.downloadFailed)
  }
  const link = 'font-medium text-primary underline-offset-2 hover:underline'
  if (files.length === 1) {
    return (
      <button type="button" onClick={() => void open(files[0])} className={cn('inline-flex w-fit items-center gap-1', link, className)}>
        <Icon className="size-3 shrink-0" aria-hidden="true" />
        {label}
      </button>
    )
  }
  return (
    <span className={cn('inline-flex flex-wrap items-center gap-1', className)}>
      <Icon className="size-3 shrink-0 text-primary" aria-hidden="true" />
      <span className="font-medium text-primary">{label}</span>
      {files.map((file, i) => (
        <button
          key={file.path ?? i}
          type="button"
          title={file.name}
          aria-label={`${label} ${i + 1}/${files.length}`}
          onClick={() => void open(file)}
          className={cn('rounded-sm border border-primary/30 px-1 font-mono tabular-nums', link)}
        >
          {i + 1}
        </button>
      ))}
    </span>
  )
}

/** The screenshots attached so far, each with its name (opens it) and a remove button. */
export function EvidenceFileList({ files, onRemove }: { files: AttachedFile[]; onRemove?: (index: number) => void }) {
  const { t } = useApp()
  if (files.length === 0) return null
  return (
    <ol className="flex flex-col gap-0.5">
      {files.map((file, i) => (
        <li key={file.path ?? i} className="flex items-center gap-1.5 text-xs">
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
