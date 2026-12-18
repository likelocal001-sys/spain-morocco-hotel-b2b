import { NextResponse, type NextRequest } from 'next/server'

/** The deployment now live (its commit), so open tabs can tell they run an older version and reload. */
export async function GET(_request: NextRequest) {
  return NextResponse.json(
    { version: process.env.VERCEL_GIT_COMMIT_SHA ?? 'dev' },
    { headers: { 'Cache-Control': 'no-store' } },
  )
}
