'use client'

import { useState } from 'react'
import { Sparkles } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { conditionsToDraft, type ConditionsReading } from '@/lib/conditions-reading'
import type { QuoteDraft } from '@/lib/stay-quote'
import { useApp } from '@/lib/store'

/**
 * Step 4: the hotel's conditions email pasted as text and read by the AI into the form. Contacts, accounts, names
 * and commission are cut out on the server before anything is sent; staff check every field against the email.
 */
export function ConditionsReader({
  checkIn,
  strip,
  onRead,
}: {
  checkIn: string
  strip: string[]
  onRead: (patch: Partial<QuoteDraft>, reading: ConditionsReading) => void
}) {
  const { t } = useApp()
  const R = t.sq.read
  const [open, setOpen] = useState(false)
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  const [notes, setNotes] = useState<{ warnings: string[]; unverified: number[] }>()

  async function read() {
    setBusy(true)
    setError(undefined)
    try {
      const res = await fetch('/api/conditions/read', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text, strip }),
      })
      const body = (await res.json().catch(() => ({}))) as { reading?: ConditionsReading; unverified?: number[]; error?: string }
      if (!res.ok || !body.reading) return setError(body.error === 'no_text' ? R.errNoText : R.errOther)
      onRead(conditionsToDraft(body.reading, { checkIn }), body.reading)
      setNotes({ warnings: body.reading.warnings ?? [], unverified: body.unverified ?? [] })
    } catch {
      setError(R.errOther)
    } finally {
      setBusy(false)
    }
  }

  if (!open)
    return (
      <Button type="button" size="sm" variant="outline" className="self-start" onClick={() => setOpen(true)}>
        <Sparkles aria-hidden /> {R.open}
      </Button>
    )
  return (
    <div className="flex flex-col gap-2 rounded-md border border-dashed p-2">
      <p className="text-[11px] text-muted-foreground text-pretty">{R.hint}</p>
      <textarea
        aria-label={R.open}
        value={text}
        onChange={(e) => setText(e.target.value)}
        rows={6}
        placeholder={R.placeholder}
        className="w-full rounded-md border bg-background px-2 py-1 font-mono text-[11px]"
      />
      <div className="flex items-center gap-2">
        <Button type="button" size="sm" disabled={busy || text.trim().length < 10} onClick={read}>
          <Sparkles aria-hidden /> {busy ? R.reading : R.run}
        </Button>
        {error && <span className="text-[11px] text-destructive">{error}</span>}
      </div>
      {notes && (
        <div role="note" className="rounded-md border border-warning/40 bg-warning/10 px-2 py-1.5 text-[11px] text-pretty">
          <p className="font-medium">{R.done}</p>
          {notes.unverified.length > 0 && <p className="text-destructive">{R.unverified(notes.unverified.join(', '))}</p>}
          {notes.warnings.map((w) => (
            <p key={w}>· {w}</p>
          ))}
        </div>
      )}
    </div>
  )
}
