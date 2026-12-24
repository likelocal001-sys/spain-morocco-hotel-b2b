'use client'

import { useRef, useState } from 'react'
import { AlertTriangle, Paperclip, Plus, Upload } from 'lucide-react'
import { EvidenceLinks, MAX_CAPTURES, splitFiles } from '@/components/evidence-links'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Label } from '@/components/ui/label'
import { uploadAttachment, validateAttachment } from '@/lib/attachments'
import { recordFiles } from '@/lib/hotel-approval'
import { useApp } from '@/lib/store'
import type { AttachedFile, CheckRecord } from '@/lib/types'
import { cn } from '@/lib/utils'
import { ConfirmAction } from './confirm-action'

function formatStamp(at: string, lang: 'ko' | 'es') {
  return new Date(at).toLocaleString(lang === 'ko' ? 'ko-KR' : 'es-ES', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  })
}

/**
 * One checklist row. Records who ticked it and when; when `evidenceHint` is set the box can
 * only be ticked by uploading a screenshot/PDF of the email that proves the step was done.
 */
export function CheckItem({
  label,
  index,
  checked,
  record,
  evidenceHint,
  disabled = false,
  disabledHint,
  multiple = true,
  onUncheck,
  onChange,
}: {
  label: string
  index?: number
  checked: boolean
  record?: CheckRecord
  evidenceHint?: string
  /** Blocks ticking (unticking stays possible so a wrong tick can still be undone). */
  disabled?: boolean
  disabledHint?: string
  /** The email may take several screenshots (not for a single document such as the hotel's invoice). */
  multiple?: boolean
  /** Unticking goes through the caller instead (e.g. a reason is required). */
  onUncheck?: () => void
  onChange: (on: boolean, record?: CheckRecord) => void
}) {
  const { t, lang, profile } = useApp()
  const fileRef = useRef<HTMLInputElement>(null)
  const [uploading, setUploading] = useState(false)
  const [confirmingUncheck, setConfirmingUncheck] = useState(false)
  const needsEvidence = Boolean(evidenceHint)
  const missingEvidence = needsEvidence && checked && !record?.evidence

  const stamp = (files: AttachedFile[] = []): CheckRecord => {
    const { evidence, extra } = splitFiles(files)
    return {
      at: new Date().toISOString(),
      byId: profile.id,
      byName: profile.fullName || profile.email,
      ...(evidence ? { evidence } : {}),
      ...(extra ? { extra } : {}),
    }
  }
  const files = recordFiles(record)
  // Adding to captures already there keeps who ticked the step and when.
  const [adding, setAdding] = useState(false)

  const locked = disabled && !checked

  function handleToggle(on: boolean) {
    if (on && disabled) return
    if (!on) {
      if (onUncheck) onUncheck()
      else if (record?.evidence) setConfirmingUncheck(true)
      else onChange(false)
      return
    }
    if (needsEvidence) {
      setAdding(false)
      fileRef.current?.click()
    }
    else onChange(true, stamp())
  }

  async function handleFiles(picked: File[], append: boolean) {
    if (picked.length === 0) return
    const before = append ? files : []
    const room = MAX_CAPTURES - before.length
    if (picked.length > room) toast.error(t.evidenceMany(MAX_CAPTURES))
    const take = picked.slice(0, Math.max(0, room))
    for (const file of take) {
      const problem = validateAttachment(file, 'evidence')
      if (problem) {
        toast.error(problem === 'type' ? t.evidenceFileError : t.errFileSize)
        return
      }
    }
    if (take.length === 0) return
    setUploading(true)
    try {
      const uploaded: AttachedFile[] = []
      for (const file of take) uploaded.push(await uploadAttachment(file, 'evidence'))
      const all = [...before, ...uploaded]
      onChange(true, append && record ? { ...record, ...splitFiles(all) } : stamp(all))
      toast.success(t.evidenceAttachedToast)
    } catch {
      toast.error(t.uploadFailed)
    } finally {
      setUploading(false)
    }
  }

  return (
    <div
      className={cn(
        'flex flex-col gap-1 rounded-lg border px-3 py-2 text-xs transition-colors',
        locked
          ? 'bg-muted/40 opacity-70'
          : missingEvidence
          ? 'border-destructive/40 bg-destructive/5'
          : checked
            ? 'border-primary/30 bg-secondary'
            : 'hover:bg-muted/60',
      )}
    >
      <Label className={cn('text-xs font-normal', locked ? 'cursor-not-allowed' : 'cursor-pointer')}>
        <Checkbox checked={checked} disabled={uploading || locked} onCheckedChange={(on) => handleToggle(Boolean(on))} />
        {index != null && <span className="font-mono text-[11px] text-muted-foreground">{index}</span>}
        <span className={cn(checked && !missingEvidence && 'text-muted-foreground line-through')}>{label}</span>
        {needsEvidence && !checked && (
          <span className="ml-auto inline-flex shrink-0 items-center gap-1 rounded-sm bg-warning/15 px-1.5 py-0.5 text-[10px] font-medium text-warning-foreground">
            <Paperclip className="size-3" aria-hidden="true" />
            {t.evidenceRequired}
          </span>
        )}
      </Label>

      {locked && disabledHint && <p className="pl-6 text-[11px] font-medium text-warning-foreground">{disabledHint}</p>}

      {needsEvidence && !checked && !locked && (
        <p className="pl-6 text-[11px] text-muted-foreground">
          {uploading ? t.uploading : evidenceHint}
        </p>
      )}

      {checked && (record || missingEvidence) && (
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 pl-6 text-[11px] text-muted-foreground">
          {record && (
            <span className="font-mono">
              {record.byName} · {formatStamp(record.at, lang)}
            </span>
          )}
          <EvidenceLinks files={files} label={t.evidenceView} />
          {multiple && needsEvidence && files.length > 0 && files.length < MAX_CAPTURES && (
            <Button
              type="button"
              variant="ghost"
              size="xs"
              disabled={uploading}
              onClick={() => {
                setAdding(true)
                fileRef.current?.click()
              }}
            >
              <Plus aria-hidden="true" />
              {uploading ? t.uploading : t.evidenceAddMore}
            </Button>
          )}
          {missingEvidence && (
            <>
              <span className="inline-flex items-center gap-1 font-medium text-destructive">
                <AlertTriangle className="size-3" aria-hidden="true" />
                {t.evidenceMissing}
              </span>
              <Button
                type="button"
                variant="outline"
                size="xs"
                disabled={uploading}
                onClick={() => {
                  setAdding(false)
                  fileRef.current?.click()
                }}
              >
                <Upload aria-hidden="true" />
                {uploading ? t.uploading : t.evidenceUpload}
              </Button>
            </>
          )}
        </div>
      )}

      {needsEvidence && (
        <input
          ref={fileRef}
          type="file"
          accept=".pdf,.png,.jpg,.jpeg,.webp,.doc,.docx,.xlsx"
          multiple={multiple}
          className="sr-only"
          tabIndex={-1}
          aria-label={`${label} · ${evidenceHint}`}
          onChange={(e) => {
            const picked = [...(e.target.files ?? [])]
            e.target.value = ''
            void handleFiles(multiple ? picked : picked.slice(0, 1), adding)
          }}
        />
      )}

      {confirmingUncheck && (
        <ConfirmAction
          title={t.uncheckEvidenceTitle}
          description={t.uncheckEvidenceDesc}
          confirmLabel={t.uncheck}
          destructive
          onCancel={() => setConfirmingUncheck(false)}
          onConfirm={() => {
            setConfirmingUncheck(false)
            onChange(false)
          }}
        />
      )}
    </div>
  )
}
