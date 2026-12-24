'use client'

// The hotel's proforma PDF read by the AI (only its price lines leave the server) and set against the system,
// line by line, with what to fix. The figures come from the AI; the verdicts are worked by the system.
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
  onTotal,
}: {
  /** The invoice PDFs attached to the step. */
  files: AttachedFile[]
  /** This booking's names, blanked before anything is sent. */
  strip: string[]
  context: ReadingContext | undefined
  currency: Currency
  onTotal: (total: number) => void
}) {
  const { t, lang } = useApp()
  const A = t.ic.ai
  const money = useMoneyText()
  const m = (v: number) => money(v, currency, lang)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  const [result, setResult] = useState<{ reading: InvoiceReading; unverified: number[] }>()
  const pdfs = files.filter((f) => f.path && /\.pdf$/i.test(f.path))
  if (pdfs.length === 0) return null

  async function read() {
    setBusy(true)
    setError(undefined)
    try {
      // The last PDF attached is the latest invoice.
      const res = await fetch('/api/invoice/read', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: pdfs[pdfs.length - 1].path, strip }),
      })
      const body = (await res.json().catch(() => ({}))) as { reading?: InvoiceReading; unverified?: number[]; error?: string }
      if (!res.ok || !body.reading) {
        setError(body.error === 'no_text' || body.error === 'not_pdf' ? A.err[body.error] : A.err.other)
        return
      }
      setResult({ reading: body.reading, unverified: body.unverified ?? [] })
      onTotal(body.reading.total)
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
          <p className="text-[11px] text-muted-foreground">{A.filled}</p>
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
