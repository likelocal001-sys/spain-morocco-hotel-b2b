'use client'

import { Mail, MailX } from 'lucide-react'
import { hotelManager } from '@/lib/hotel-managed'
import { useApp } from '@/lib/store'
import type { Hotel } from '@/lib/types'
import { cn } from '@/lib/utils'

/** "HOTUSA 관리" tag for hotels a wholesaler handles. */
export function ManagedBadge({ hotel, className }: { hotel: Pick<Hotel, 'managedBy'> | null | undefined; className?: string }) {
  const { t } = useApp()
  const m = hotelManager(hotel)
  if (!m) return null
  return (
    <span
      className={cn('inline-flex items-center gap-1 rounded-sm bg-destructive/10 px-1.5 py-px text-[10px] font-semibold text-destructive', className)}
      title={t.managedMailBlockedHint(m)}
      data-testid="managed-badge"
    >
      <MailX className="size-3" aria-hidden="true" />
      {t.managedBadge(m)}
    </span>
  )
}

/** A hotel contact's address: a mail link, or plain text when we may not write to the hotel directly. */
export function ContactEmail({
  hotel,
  email,
  className,
  icon = true,
}: {
  hotel: Pick<Hotel, 'managedBy'> | null | undefined
  email: string
  className?: string
  icon?: boolean
}) {
  const { t } = useApp()
  const m = hotelManager(hotel)
  if (m)
    return (
      <span className={cn(className, 'text-muted-foreground no-underline')} title={t.managedMailBlockedHint(m)} data-testid="blocked-email">
        {icon && <MailX className="size-3 text-destructive" aria-hidden="true" />}
        {email}
      </span>
    )
  return (
    <a href={`mailto:${email}`} className={className}>
      {icon && <Mail className="size-3" aria-hidden="true" />}
      {email}
    </a>
  )
}
