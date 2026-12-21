import { NextResponse, type NextRequest } from 'next/server'
import { serviceClient } from '@/lib/backup'
import { takeDailyFx } from '@/lib/fx-server'

/**
 * Takes the day's EUR→MAD rate at 11:00 in Morocco (vercel.json, 11:00 UTC). A day already taken is kept, so
 * a second call does nothing. Needs SUPABASE_SERVICE_ROLE_KEY; CRON_SECRET is checked when set.
 */
export async function GET(request: NextRequest) {
  const secret = process.env.CRON_SECRET
  if (secret && request.headers.get('authorization') !== `Bearer ${secret}`) {
    return NextResponse.json({ error: 'unauthorized' }, { status: 401 })
  }
  const admin = serviceClient()
  if (!admin) return NextResponse.json({ enabled: false })
  try {
    return NextResponse.json(await takeDailyFx(admin))
  } catch (error) {
    console.error('[fx] daily rate failed', error)
    return NextResponse.json({ error: 'fx_failed' }, { status: 500 })
  }
}
