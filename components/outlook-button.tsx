'use client'

import { useState, type ComponentProps, type ReactNode } from 'react'
import { MailX } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { hotelManager, managerOfEmails } from '@/lib/hotel-managed'
import { useApp } from '@/lib/store'
import type { Hotel } from '@/lib/types'
import {
  OUTLOOK_METHODS,
  outlookCompose,
  saveOutlookMethod,
  savedOutlookMethod,
  type OutlookDraft,
  type OutlookMethod,
} from '@/lib/outlook'

export async function copyText(text: string) {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    // Clipboard API is unavailable outside secure contexts (plain http) or when permission is denied.
    const area = document.createElement('textarea')
    area.value = text
    area.setAttribute('readonly', '')
    area.style.position = 'fixed'
    area.style.opacity = '0'
    document.body.appendChild(area)
    area.select()
    const ok = document.execCommand('copy')
    area.remove()
    return ok
  }
}

/**
 * Opens the draft in Outlook on the web, in the mailbox the staff member is signed in to. The body is
 * also put on the clipboard, so it can be pasted if Outlook shows the inbox instead of the draft.
 */
export function OutlookButton({
  draft,
  hotel,
  children,
  ...props
}: {
  draft: OutlookDraft
  /** The hotel the email goes to: hotels a wholesaler handles (HOTUSA, LUSANOVA) may not be written to. */
  hotel?: (Pick<Hotel, 'managedBy'> & { contacts?: Hotel['contacts'] }) | null
  children: ReactNode
} & Omit<ComponentProps<typeof Button>, 'onClick' | 'children'>) {
  const { t, profile } = useApp()
  // Blocked by the hotel's setting, or by any recipient on a wholesaler's domain (whatever the hotel says).
  const manager = hotelManager(hotel) ?? managerOfEmails(draft.to)
  if (manager)
    return (
      <span title={t.managedMailBlockedHint(manager)} className="inline-flex" data-testid="mail-blocked">
        <Button type="button" {...props} variant="outline" disabled className="border-destructive/40 text-destructive">
          <MailX aria-hidden="true" />
          {t.managedMailBlocked(manager)}
        </Button>
      </span>
    )
  return (
    <Button
      type="button"
      {...props}
      onClick={() => {
        const { url, bodyIncluded } = outlookCompose({ account: profile.email, ...draft }, savedOutlookMethod())
        // Started inside the click so the browser allows it.
        void copyText(draft.body).then((ok) => {
          if (!ok) toast.error(t.copyFailed)
          else
            toast.info(bodyIncluded ? t.outlookOpened : t.outlookBodyCopied, {
              description: t.outlookSenderHint(profile.email),
              duration: 15000,
            })
        })
        window.open(url, '_blank', 'noopener,noreferrer')
      }}
    >
      {children}
    </Button>
  )
}

/** Which compose link to use, for setups where Outlook opens the inbox instead of the draft. */
export function OutlookMethodPicker() {
  const { t, profile } = useApp()
  const [method, setMethod] = useState<OutlookMethod>(() => savedOutlookMethod())
  const items = OUTLOOK_METHODS.map((value, i) => ({ value, label: `${t.outlookMethod} ${i + 1}${i === 0 ? ` (${t.outlookMethodDefault})` : ''}` }))
  return (
    <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground sm:mr-auto">
      <span className="w-full" title={t.outlookSenderHint(profile.email)}>
        {t.outlookSender}: <span className="font-semibold text-foreground">{profile.email}</span>
      </span>
      <span id="outlook-method-label">{t.outlookMethodLabel}</span>
      <Select
        items={items}
        value={method}
        onValueChange={(v) => {
          if (!v) return
          setMethod(v as OutlookMethod)
          saveOutlookMethod(v as OutlookMethod)
        }}
      >
        <SelectTrigger size="sm" aria-labelledby="outlook-method-label" className="h-8 bg-background text-xs">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {items.map((item) => (
            <SelectItem key={item.value} value={item.value}>
              {item.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  )
}
