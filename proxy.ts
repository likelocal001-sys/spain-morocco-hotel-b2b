import { NextResponse, type NextRequest } from 'next/server'
import { updateSession } from '@/lib/supabase/proxy'

/** The old production address sends everyone to the company domain (previews keep their own URLs). */
const OLD_HOST = 'spain-morocco-hotel-b2b.vercel.app'
const NEW_ORIGIN = 'https://hotel.likelocal.co.kr'

export async function proxy(request: NextRequest) {
  if (request.headers.get('host') === OLD_HOST) {
    const { pathname, search } = request.nextUrl
    return NextResponse.redirect(`${NEW_ORIGIN}${pathname}${search}`, 308)
  }
  return await updateSession(request)
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico|manifest.webmanifest|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico)$).*)'],
}
