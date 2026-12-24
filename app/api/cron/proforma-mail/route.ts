import { NextResponse, type NextRequest } from 'next/server'
import { sendProformaMails } from '@/lib/proforma-send'

/** The daily run (Vercel Cron, vercel.json): final proformas still waiting, e.g. queued before mail was set up. */

export const maxDuration = 60

export async function GET(request: NextRequest) {
  const secret = process.env.CRON_SECRET
  if (secret && request.headers.get('authorization') !== `Bearer ${secret}`) {
    return NextResponse.json({ error: 'unauthorized' }, { status: 401 })
  }
  try {
    return NextResponse.json(await sendProformaMails(process.env.APP_URL ?? 'https://hotel.likelocal.co.kr'))
  } catch {
    return NextResponse.json({ error: 'claim_failed' }, { status: 500 })
  }
}
