import { NextResponse, type NextRequest } from 'next/server'
import { runBackup, serviceClient } from '@/lib/backup'

/**
 * The nightly backup (lib/backup.ts), called by Vercel (vercel.json). It saves at most one file a day, so a
 * call from anyone else does nothing more. Needs SUPABASE_SERVICE_ROLE_KEY; CRON_SECRET is checked when set.
 */
export const maxDuration = 60

export async function GET(request: NextRequest) {
  const secret = process.env.CRON_SECRET
  if (secret && request.headers.get('authorization') !== `Bearer ${secret}`) {
    return NextResponse.json({ error: 'unauthorized' }, { status: 401 })
  }
  const admin = serviceClient()
  if (!admin) return NextResponse.json({ enabled: false })
  try {
    return NextResponse.json(await runBackup(admin))
  } catch (error) {
    console.error('[backup] failed', error)
    return NextResponse.json({ error: 'backup_failed' }, { status: 500 })
  }
}
