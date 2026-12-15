'use client'

import { useEffect, useState } from 'react'
import { Check, Copy, PenLine } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { HOTEL_CLIENT } from '@/lib/hotel-emails'
import { useApp } from '@/lib/store'

/** Company line at the very bottom of the signature: small and light grey, so it does not stand out. */
export const COMPANY_LINE =
  'Like Local Maroc SARL AU · Bureau N° 16, 4ème étage, Imm. « Al Khir 7-2 », Lot. Al Khir II, Lot N° 7, Quartier Mesnana, Tanger – Maroc'

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

/**
 * The Outlook signature of one team member (HTML with inline styles, as email clients need).
 * Text only: a remote logo image next to a short text is a classic spam signal (SpamAssassin
 * HTML_IMAGE_ONLY), and first emails to hotels must reach the inbox.
 */
export function signatureHtml({ name, phone, email }: { name: string; phone: string; email: string }) {
  const contact = [phone.trim() && `Tel. ${esc(phone.trim())}`, email && esc(email)].filter(Boolean).join(' · ')
  return [
    '<div style="font-family:Arial,Helvetica,sans-serif;font-size:13px;line-height:1.45;color:#1d1b18">',
    '<div style="font-family:Georgia,\'Times New Roman\',serif;font-size:17px;font-weight:bold;margin:0 0 4px">Like Local</div>',
    `<b>${esc(name)}</b><br>`,
    `Like Local · Reservas de grupos para ${HOTEL_CLIENT}<br>`,
    contact ? `<span style="color:#5f5a52">${contact}</span>` : '',
    `<div style="margin-top:8px;font-size:9px;line-height:1.3;color:#b4b0a8">${esc(COMPANY_LINE)}</div>`,
    '</div>',
  ].join('')
}

export function signatureText({ name, phone, email }: { name: string; phone: string; email: string }) {
  const contact = [phone.trim() && `Tel. ${phone.trim()}`, email].filter(Boolean).join(' · ')
  return [name, `Like Local · Reservas de grupos para ${HOTEL_CLIENT}`, contact, '', COMPANY_LINE].filter((l, i) => l || i === 3).join('\n')
}

const phoneKey = (id: string) => `signature-phone:${id}`

/** Operations: build my email signature (my phone number) and copy it for Outlook. */
export function EmailSignatureButton() {
  const { t, profile } = useApp()
  const [open, setOpen] = useState(false)
  const [name, setName] = useState(profile.fullName ?? '')
  const [phone, setPhone] = useState('')
  const [copied, setCopied] = useState(false)

  useEffect(() => {
    try {
      setPhone(localStorage.getItem(phoneKey(profile.id)) ?? '')
    } catch {
      // No storage: the number is typed again each time.
    }
  }, [profile.id])

  const savePhone = (value: string) => {
    setPhone(value)
    try {
      localStorage.setItem(phoneKey(profile.id), value)
    } catch {
      // ignore
    }
  }
  const data = { name: name.trim() || profile.email, phone, email: profile.email }
  const html = signatureHtml(data)

  async function copy() {
    try {
      await navigator.clipboard.write([
        new ClipboardItem({
          'text/html': new Blob([html], { type: 'text/html' }),
          'text/plain': new Blob([signatureText(data)], { type: 'text/plain' }),
        }),
      ])
    } catch {
      await navigator.clipboard.writeText(signatureText(data))
    }
    setCopied(true)
    setTimeout(() => setCopied(false), 2500)
  }

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="flex items-center gap-1 rounded-sm border border-border px-2 py-1 text-muted-foreground transition-colors hover:border-foreground/40 hover:text-foreground"
      >
        <PenLine className="size-3.5" aria-hidden="true" />
        <span className="hidden sm:inline">{t.sigButton}</span>
        <span className="sr-only sm:hidden">{t.sigButton}</span>
      </button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>{t.sigTitle}</DialogTitle>
            <DialogDescription>{t.sigDesc}</DialogDescription>
          </DialogHeader>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="flex flex-col gap-1">
              <Label htmlFor="sig-name" className="text-xs">
                {t.sigName}
              </Label>
              <Input id="sig-name" value={name} onChange={(e) => setName(e.target.value)} />
            </div>
            <div className="flex flex-col gap-1">
              <Label htmlFor="sig-phone" className="text-xs">
                {t.sigPhone}
              </Label>
              <Input id="sig-phone" value={phone} placeholder="+34 600 000 000" inputMode="tel" onChange={(e) => savePhone(e.target.value)} />
            </div>
          </div>
          <div className="flex flex-col gap-1">
            <span className="text-xs font-medium text-muted-foreground">{t.sigPreview}</span>
            {/* Light card whatever the theme: the signature is shown as hotels will see it. */}
            <div
              data-testid="signature-preview"
              className="rounded-md border bg-white p-3"
              // The HTML is built here from escaped values only.
              dangerouslySetInnerHTML={{ __html: html }}
            />
          </div>
          <Button type="button" onClick={copy} className="w-fit">
            {copied ? <Check className="size-4" aria-hidden="true" /> : <Copy className="size-4" aria-hidden="true" />}
            {copied ? t.sigCopied : t.sigCopy}
          </Button>
          <ol className="list-decimal space-y-1 pl-5 text-xs text-muted-foreground">
            <li>{t.sigStep1}</li>
            <li>{t.sigStep2}</li>
            <li>{t.sigStep3}</li>
          </ol>
        </DialogContent>
      </Dialog>
    </>
  )
}
