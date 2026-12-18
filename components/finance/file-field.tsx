'use client'

import { useRef, useState } from 'react'
import { Paperclip } from 'lucide-react'
import { toast } from 'sonner'
import { EvidenceFileList, MAX_CAPTURES } from '@/components/evidence-links'
import { Button } from '@/components/ui/button'
import { uploadAttachment, validateAttachment, type AttachmentFolder } from '@/lib/attachments'
import { useApp } from '@/lib/store'
import { cn } from '@/lib/utils'
import type { AttachedFile } from '@/lib/types'

/** Files for a ledger entry (receipt, invoice, hotel email): picked or pasted, several allowed. */
export function FileField({
  label,
  folder,
  files,
  onChange,
  invalid,
}: {
  label: string
  folder: AttachmentFolder
  files: AttachedFile[]
  onChange: (files: AttachedFile[]) => void
  invalid?: boolean
}) {
  const { t } = useApp()
  const input = useRef<HTMLInputElement>(null)
  const [uploading, setUploading] = useState(false)

  async function add(picked: File[]) {
    const take = picked.slice(0, Math.max(0, MAX_CAPTURES - files.length))
    for (const file of take) {
      const problem = validateAttachment(file, folder)
      if (problem) return void toast.error(problem === 'type' ? t.evidenceFileError : t.errFileSize)
    }
    if (!take.length) return
    setUploading(true)
    try {
      const uploaded: AttachedFile[] = []
      for (const file of take) uploaded.push(await uploadAttachment(file, folder))
      onChange([...files, ...uploaded])
    } catch {
      toast.error(t.uploadFailed)
    } finally {
      setUploading(false)
    }
  }

  return (
    <div className="flex flex-col gap-1.5">
      <span className={cn('text-xs font-semibold', invalid && 'text-destructive')}>{label}</span>
      <div className="flex flex-wrap items-center gap-2">
        <input
          ref={input}
          type="file"
          accept=".pdf,.png,.jpg,.jpeg,.webp"
          multiple
          className="sr-only"
          aria-label={label}
          onChange={(e) => {
            const picked = [...(e.target.files ?? [])]
            e.target.value = ''
            void add(picked)
          }}
        />
        <Button type="button" size="sm" variant="outline" disabled={uploading || files.length >= MAX_CAPTURES} onClick={() => input.current?.click()}>
          <Paperclip aria-hidden="true" />
          {uploading ? t.uploading : t.fin.pick}
        </Button>
        <div
          role="button"
          tabIndex={0}
          aria-label={`${label} — ${t.fin.paste}`}
          onPaste={(e) => {
            const file = [...e.clipboardData.items].find((i) => i.type.startsWith('image/'))?.getAsFile()
            if (!file) return
            e.preventDefault()
            const ext = file.type === 'image/jpeg' ? 'jpg' : file.type.split('/')[1] || 'png'
            void add([new File([file], `captura-${new Date().toISOString().slice(0, 10)}-${files.length + 1}.${ext}`, { type: file.type })])
          }}
          className="rounded-sm border border-dashed px-2 py-1 text-[11px] text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none"
        >
          {t.fin.paste}
        </div>
      </div>
      {files.length > 0 && <EvidenceFileList files={files} onRemove={(i) => onChange(files.filter((_, j) => j !== i))} />}
    </div>
  )
}
