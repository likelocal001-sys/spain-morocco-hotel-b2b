import { createClient } from '@/lib/supabase/client'
import type { AttachedFile } from '@/lib/types'

// Private bucket. Created with access policies by supabase/migrations/20261107_attachments_storage.sql
export const ATTACHMENT_BUCKET = 'attachments'
export const MAX_ATTACHMENT_BYTES = 20 * 1024 * 1024

export type AttachmentFolder = 'rooming' | 'voucher' | 'evidence' | 'order' | 'finance' | 'talk'

const MIME_BY_EXT: Record<string, string> = {
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  xls: 'application/vnd.ms-excel',
  pdf: 'application/pdf',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  ppt: 'application/vnd.ms-powerpoint',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  hwp: 'application/x-hwp',
  hwpx: 'application/vnd.hancom.hwpx',
  txt: 'text/plain',
  csv: 'text/csv',
}

/** Images shown as a picture in the chat. */
export const IMAGE_EXTENSIONS = ['png', 'jpg', 'jpeg', 'webp', 'gif']

export const ATTACHMENT_EXTENSIONS: Record<AttachmentFolder, string[]> = {
  rooming: ['xlsx', 'xls', 'pdf'],
  voucher: ['pdf', 'png', 'jpg', 'jpeg', 'webp'],
  // Screenshots of hotel / agency emails that prove a checklist step was really done.
  // Hotel invoices may come as Word or Excel documents.
  evidence: ['pdf', 'png', 'jpg', 'jpeg', 'webp', 'doc', 'docx', 'xlsx'],
  // The agency's order Excel (수배서), linked from every booking imported from it.
  order: ['xlsx'],
  // Bank receipts and hotel emails uploaded by an agency's finance members.
  finance: ['pdf', 'png', 'jpg', 'jpeg', 'webp'],
  // Images and documents sent in the chat between the agency and operations.
  talk: ['png', 'jpg', 'jpeg', 'webp', 'gif', 'pdf', 'xlsx', 'xls', 'doc', 'docx', 'ppt', 'pptx', 'hwp', 'hwpx', 'txt', 'csv'],
}

export const fileExtension = (name: string) => (name.includes('.') ? name.split('.').pop()!.toLowerCase() : '')

export type AttachmentProblem = 'type' | 'size'

/** Client-side check that mirrors the bucket's allowed MIME types and size limit. */
export function validateAttachment(file: File, folder: AttachmentFolder): AttachmentProblem | null {
  if (!ATTACHMENT_EXTENSIONS[folder].includes(fileExtension(file.name))) return 'type'
  if (file.size > MAX_ATTACHMENT_BYTES) return 'size'
  return null
}

export async function uploadAttachment(file: File, folder: AttachmentFolder): Promise<AttachedFile> {
  const ext = fileExtension(file.name)
  const path = `${folder}/${crypto.randomUUID()}.${ext || 'bin'}`
  // Browsers often report an empty type for .xlsx/.xls; derive it from the extension
  // so the bucket's allowed_mime_types check does not reject the upload.
  const contentType = MIME_BY_EXT[ext] ?? (file.type || 'application/octet-stream')
  const { error } = await createClient()
    .storage.from(ATTACHMENT_BUCKET)
    .upload(path, file, { contentType, upsert: false, cacheControl: '3600' })
  if (error) throw error
  return { name: file.name, size: file.size, path }
}

export type DownloadResult = 'ok' | 'legacy' | 'failed'

export async function downloadAttachment(file: AttachedFile): Promise<DownloadResult> {
  // Files attached before Storage was introduced only kept their name in the browser.
  if (!file.path) return 'legacy'
  const { data, error } = await createClient()
    .storage.from(ATTACHMENT_BUCKET)
    .createSignedUrl(file.path, 60, { download: file.name })
  if (error || !data?.signedUrl) return 'failed'
  const link = document.createElement('a')
  link.href = data.signedUrl
  link.rel = 'noopener'
  document.body.appendChild(link)
  link.click()
  link.remove()
  return 'ok'
}

/**
 * Opens the stored file in a new tab to look at (images and PDFs show in the browser). The tab is opened during
 * the click, before the link is signed, so popup blockers let it through.
 */
export async function viewAttachment(file: AttachedFile): Promise<DownloadResult> {
  if (!file.path) return 'legacy'
  const win = window.open('', '_blank')
  const { data, error } = await createClient().storage.from(ATTACHMENT_BUCKET).createSignedUrl(file.path, 300)
  if (error || !data?.signedUrl) {
    win?.close()
    return 'failed'
  }
  if (win) {
    win.opener = null
    win.location.href = data.signedUrl
  } else {
    const link = document.createElement('a')
    link.href = data.signedUrl
    link.target = '_blank'
    link.rel = 'noopener'
    document.body.appendChild(link)
    link.click()
    link.remove()
  }
  return 'ok'
}

/** A link to look at the stored file in the browser (no download), valid for `seconds`. */
export async function viewLink(file: AttachedFile, seconds = 600): Promise<string | undefined> {
  if (!file.path) return undefined
  const { data, error } = await createClient().storage.from(ATTACHMENT_BUCKET).createSignedUrl(file.path, seconds)
  return error ? undefined : data?.signedUrl
}

/** The stored file's bytes (e.g. to show an order Excel in the page). */
export async function readAttachment(file: AttachedFile): Promise<ArrayBuffer> {
  if (!file.path) throw new Error('legacy')
  const { data, error } = await createClient().storage.from(ATTACHMENT_BUCKET).createSignedUrl(file.path, 60)
  if (error || !data?.signedUrl) throw error ?? new Error('sign')
  const res = await fetch(data.signedUrl)
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  return res.arrayBuffer()
}
