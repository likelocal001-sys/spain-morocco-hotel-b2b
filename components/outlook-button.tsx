'use client'

import type { ComponentProps, ReactNode } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { useApp } from '@/lib/store'
import { outlookCompose, type OutlookDraft } from '@/lib/outlook'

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

/** Opens the draft in Outlook on the web, in the mailbox the staff member is signed in to. */
export function OutlookButton({
  draft,
  children,
  ...props
}: { draft: OutlookDraft; children: ReactNode } & Omit<ComponentProps<typeof Button>, 'onClick' | 'children'>) {
  const { t } = useApp()
  return (
    <Button
      type="button"
      {...props}
      onClick={() => {
        const { url, bodyIncluded } = outlookCompose(draft)
        if (!bodyIncluded) {
          // Started inside the click so the browser allows it; Outlook opens with the subject only.
          void copyText(draft.body).then((ok) =>
            ok ? toast.info(t.outlookBodyCopied, { duration: 10000 }) : toast.error(t.copyFailed),
          )
        }
        window.open(url, '_blank', 'noopener,noreferrer')
      }}
    >
      {children}
    </Button>
  )
}
