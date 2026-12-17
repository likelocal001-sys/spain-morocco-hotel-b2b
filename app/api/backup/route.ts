import { NextResponse, type NextRequest } from 'next/server'
import { backupLink, listBackups, runBackup, serviceClient } from '@/lib/backup'
import { createClient } from '@/lib/supabase/server'

/** The manager's backups: the list, a download (?file=YYYY-MM-DD.json.gz) and "back up now". */
export const maxDuration = 60

async function managerOnly() {
  const supabase = await createClient()
  const { data } = await supabase.rpc('is_manager')
  return data === true
}

export async function GET(request: NextRequest) {
  if (!(await managerOnly())) return NextResponse.json({ error: 'unauthorized' }, { status: 401 })
  const admin = serviceClient()
  if (!admin) return NextResponse.json({ enabled: false, files: [] })
  const file = request.nextUrl.searchParams.get('file')
  if (file) {
    const url = await backupLink(admin, file)
    return url ? NextResponse.redirect(url) : NextResponse.json({ error: 'not_found' }, { status: 404 })
  }
  try {
    return NextResponse.json({ enabled: true, files: await listBackups(admin) })
  } catch {
    return NextResponse.json({ enabled: true, files: [] })
  }
}

export async function POST() {
  if (!(await managerOnly())) return NextResponse.json({ error: 'unauthorized' }, { status: 401 })
  const admin = serviceClient()
  if (!admin) return NextResponse.json({ enabled: false }, { status: 503 })
  try {
    return NextResponse.json(await runBackup(admin, { force: true }))
  } catch (error) {
    console.error('[backup] failed', error)
    return NextResponse.json({ error: 'backup_failed' }, { status: 500 })
  }
}
