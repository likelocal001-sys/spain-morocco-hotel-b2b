import { NextResponse } from 'next/server'
import { fetchFx } from '@/lib/fx-server'

/** Today's EUR→MAD rate for the euro guide under Moroccan hotel amounts. */
export async function GET() {
  const rate = await fetchFx()
  return NextResponse.json(rate, {
    headers: { 'Cache-Control': rate.fallback ? 'no-store' : 'public, s-maxage=21600, stale-while-revalidate=86400' },
  })
}
