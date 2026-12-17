// Daily backup (supabase/migrations/20270101_daily_backup.sql): the whole database as one gzipped JSON file
// per day, and a copy of every attachment, in the private "backups" bucket. Server only: needs the service key.
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { gzipSync } from 'node:zlib'

const BUCKET = 'backups'
const MANIFEST = 'files/manifest.json'
/** Daily files kept; the first of each month is kept for good. */
export const KEEP_DAYS = 30

export interface BackupFile {
  name: string
  date: string
  size: number
}

export function serviceClient() {
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!key) return undefined
  return createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, key, { auth: { persistSession: false, autoRefreshToken: false } })
}

const dayOf = (name: string) => name.match(/^(\d{4}-\d{2}-\d{2})\.json\.gz$/)?.[1]

export async function listBackups(admin: SupabaseClient): Promise<BackupFile[]> {
  const { data, error } = await admin.storage.from(BUCKET).list('daily', { limit: 1000, sortBy: { column: 'name', order: 'desc' } })
  if (error) throw error
  return (data ?? []).flatMap((f) => {
    const date = dayOf(f.name)
    return date ? [{ name: f.name, date, size: Number(f.metadata?.size ?? 0) }] : []
  })
}

/** Daily files past the window, except each month's first day. */
export function expired(files: Pick<BackupFile, 'name' | 'date'>[], today: string) {
  const limit = new Date(`${today}T00:00:00Z`)
  limit.setUTCDate(limit.getUTCDate() - KEEP_DAYS)
  const cutoff = limit.toISOString().slice(0, 10)
  return files.filter((f) => f.date < cutoff && !f.date.endsWith('-01')).map((f) => f.name)
}

/**
 * Today's backup, once a day (or again when `force`): the database, then any attachment not copied yet,
 * then the old daily files are removed.
 */
export async function runBackup(admin: SupabaseClient, { force = false, now = new Date() } = {}) {
  const today = now.toISOString().slice(0, 10)
  const name = `${today}.json.gz`
  const existing = await listBackups(admin)
  if (!force && existing.some((f) => f.name === name)) return { skipped: true, name }

  const { data, error } = await admin.rpc('export_backup')
  if (error) throw error
  const body = gzipSync(Buffer.from(JSON.stringify(data)))
  const up = await admin.storage.from(BUCKET).upload(`daily/${name}`, body, { contentType: 'application/gzip', upsert: true })
  if (up.error) throw up.error

  // Attachments never change once uploaded: each is copied once, and the copy stays if the original is deleted.
  const files = ((data as { files?: { bucket: string; name: string }[] }).files ?? []).filter((f) => f.bucket !== BUCKET)
  let copied: string[] = []
  const manifest = await admin.storage.from(BUCKET).download(MANIFEST)
  if (manifest.data) copied = JSON.parse(await manifest.data.text()) as string[]
  const done = new Set(copied)
  let newFiles = 0
  for (const f of files) {
    const key = `${f.bucket}/${f.name}`
    if (done.has(key)) continue
    const { error: copyError } = await admin.storage.from(f.bucket).copy(f.name, `files/${key}`, { destinationBucket: BUCKET })
    // Already there (an earlier run stopped before saving the list) counts as copied.
    if (copyError && !/exists|duplicate/i.test(copyError.message)) continue
    done.add(key)
    newFiles++
  }
  if (newFiles) {
    await admin.storage
      .from(BUCKET)
      .upload(MANIFEST, Buffer.from(JSON.stringify([...done])), { contentType: 'application/json', upsert: true })
  }

  const old = expired(existing, today)
  if (old.length) await admin.storage.from(BUCKET).remove(old.map((n) => `daily/${n}`))
  return { skipped: false, name, size: body.length, newFiles, removed: old.length }
}

export async function backupLink(admin: SupabaseClient, name: string) {
  if (!dayOf(name)) return undefined
  const { data } = await admin.storage.from(BUCKET).createSignedUrl(`daily/${name}`, 60, { download: `hotel-like-local-${name}` })
  return data?.signedUrl
}
