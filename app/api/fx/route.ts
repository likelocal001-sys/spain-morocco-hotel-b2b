import { NextResponse } from 'next/server'
import { dailyFx } from '@/lib/fx-server'

/** The EUR→MAD rate in force (taken daily at 11:00) for the euro guide under Moroccan hotel amounts. */
export async function GET() {
  const rate = await dailyFx()
  return NextResponse.json(rate, { headers: { 'Cache-Control': rate.fallback ? 'no-store' : 'public, s-maxage=300' } })
}
