'use client'

// The hotel's proforma (PDF, screenshot, scan, Word or Excel) read by the AI and set against the system, line by
// line, with what to fix. Pictures are turned into text on our server; only the redacted price lines leave it.
// The figures come from the AI; the verdicts are worked by the system; staff confirm against the original.
import { useState } from 'react'
import { CheckCircle2, Loader2, Sparkles, XCircle } from 'lucide-react'
import { useMoneyText } from '@/components/money'
import { Button } from '@/components/ui/button'
import type { Currency } from '@/lib/currency'
import { compareReading, type InvoiceReading, type ReadingCheck, type ReadingContext } from '@/lib/invoice-reading'
import { useApp } from '@/lib/store'
import type { AttachedFile } from '@/lib/types'

export function InvoiceReadingPanel({
  files,
  strip,
  context,
  currency,
  enabled = true,
  onTotal,
}: {
  /** The invoice files attached to the step (any format the server reads). */
  files: AttachedFile[]
  /** The manager's setting: AI reading on for the team. */
  enabled?: boolean
  /** This booking's names, blanked before anything is sent. */
  strip: string[]
  context: ReadingContext | undefined
  currency: Currency
  onTotal: (total: number, via: string) => void
}) {
  const { t, lang } = useApp()
  const A = t.ic.ai
  const money = useMoneyText()
  const m = (v: number) => money(v, currency, lang)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  const [result, setResult] = useState<{ reading: InvoiceReading; unverified: number[]; via: string }>()
  const readable = files.filter((f) => f.path && /\.(pdf|png|jpe?g|webp|docx|xlsx)$/i.test(f.path))
  // The last file attached is the latest invoice; another can be chosen.
  const [picked, setPicked] = useState<string>()
  const file = readable.find((f) => f.path === picked) ?? readable[readable.length - 1]
  if (readable.length === 0) return null
  if (!enabled)
    return <p className="rounded-md border border-dashed p-2 text-[11px] text-muted-foreground">{A.off}</p>

  async function read() {
    setBusy(true)
    setError(undefined)
    try {
      const res = await fetch('/api/invoice/read', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: file.path, strip }),
      })
      const body = (await res.json().catch(() => ({}))) as { reading?: InvoiceReading; unverified?: number[]; error?: string; via?: string }
      if (!res.ok || !body.reading) {
        const code = body.error as keyof typeof A.err | undefined
        setError(code && code in A.err ? A.err[code] : A.err.other)
        return
      }
      const via = body.via ?? 'pdf'
      setResult({ reading: body.reading, unverified: body.unverified ?? [], via })
      onTotal(body.reading.total, via)
    } catch {
      setError(A.err.other)
    } finally {
      setBusy(false)
    }
  }

  const checks = result && context ? compareReading(result.reading, context) : []
  const sched = (p: { percent?: number; due?: string; amount?: number }[]) =>
    p.length ? p.map((x) => [x.percent !== undefined ? `${x.percent}%` : x.amount !== undefined ? m(x.amount) : '', x.due?.slice(5).replace('-', '/')].filter(Boolean).join(' ')).join(', ') : A.none

  function row(c: ReadingCheck): { text: string; fix?: string } {
    switch (c.kind) {
      case 'rooms':
        return { text: A.rooms(t.rtRoom[c.type], c.system, c.invoice), fix: A.roomsFix }
      case 'rate':
        return { text: A.rate(t.rtRoom[c.type], m(c.system), c.invoice.map(m).join(', ')), fix: A.rateFix }
      case 'foc':
        return { text: (c.place ? A.focBeds : A.foc)(c.system, c.invoice), fix: c.invoice < c.system ? A.focMissing : A.focExtra }
      case 'cityTax':
        return { text: A.cityTax(m(c.amount), c.persons, c.pax), fix: A.cityTaxFix }
      case 'extra':
        return { text: A.extra(c.label, m(c.amount)), fix: A.extraFix }
      case 'payments':
        return { text: A.payments(sched(c.system), sched(c.invoice)), fix: A.paymentsFix }
      case 'sum':
        return { text: A.sum(m(c.lines), m(c.total)) }
      case 'total':
        return { text: [A.total(m(c.system), m(c.invoice)), c.withoutCityTax !== undefined ? A.totalNoTax(m(c.withoutCityTax)) : ''].filter(Boolean).join(' · ') }
    }
  }

  return (
    <section aria-label={A.title} className="flex flex-col gap-1.5 rounded-md border p-2">
      <div className="flex flex-wrap items-center gap-2">
        {readable.length > 1 && (
          <select
            aria-label={A.pick}
            value={file.path}
            onChange={(e) => setPicked(e.target.value)}
            className="h-8 max-w-56 truncate rounded-md border bg-background px-2 text-[11px]"
          >
            {readable.map((f) => (
              <option key={f.path} value={f.path}>
                {f.name}
              </option>
            ))}
          </select>
        )}
        <Button type="button" size="sm" variant="outline" disabled={busy} onClick={read}>
          {busy ? <Loader2 className="size-3.5 animate-spin" aria-hidden="true" /> : <Sparkles className="size-3.5" aria-hidden="true" />}
          {busy ? A.reading : A.read}
        </Button>
      </div>
      <p className="text-[11px] text-muted-foreground">{A.privacy}</p>
      {error && (
        <p role="alert" className="text-[11px] font-medium text-destructive">
          {error}
        </p>
      )}
      {result && (
        <>
          <p className="text-xs font-semibold">{A.title}</p>
          <p className="text-[11px] text-muted-foreground">
            {A.filled} · {A.viaLine(A.via[result.via] ?? result.via)}
          </p>
          {result.via === 'ocr' && <p className="text-[11px] font-medium text-warning-foreground">{A.ocrHint}</p>}
          {result.unverified.length > 0 && (
            <p role="alert" className="text-[11px] font-medium text-destructive">
              {A.unverified(result.unverified.map(m).join(', '))}
            </p>
          )}
          <ul className="flex flex-col gap-1">
            {checks.map((c, i) => {
              const { text, fix } = row(c)
              return (
                <li key={i} className="flex items-start gap-1.5 text-[11px]">
                  {c.ok ? (
                    <CheckCircle2 className="mt-0.5 size-3.5 shrink-0 text-success" aria-label={A.same} />
                  ) : (
                    <XCircle className="mt-0.5 size-3.5 shrink-0 text-destructive" aria-hidden="true" />
                  )}
                  <span>
                    <span className={c.ok ? '' : 'font-semibold'}>{text}</span>
                    {!c.ok && fix && <span className="block text-muted-foreground">→ {fix}</span>}
                  </span>
                </li>
              )
            })}
          </ul>
        </>
      )}
    </section>
  )
}
