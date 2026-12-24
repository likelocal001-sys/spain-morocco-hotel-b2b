import { NextResponse, type NextRequest } from 'next/server'
import { sendProformaMails } from '@/lib/proforma-send'
import { createClient } from '@/lib/supabase/server'

/** Sends the final proformas waiting in the queue (lib/proforma-send.ts); the app calls it right after the final OK. */

export const maxDuration = 60

/** The app's call right after the final OK (any signed-in user; it only sends what is queued, once). */
export async function POST(request: NextRequest) {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'unauthorized' }, { status: 401 })
  try {
    return NextResponse.json(await sendProformaMails(request.nextUrl.origin))
  } catch {
    return NextResponse.json({ error: 'claim_failed' }, { status: 500 })
  }
}
