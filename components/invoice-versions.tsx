'use client'

import { useState } from 'react'
import { FileText } from 'lucide-react'
import { EvidenceViewer } from '@/components/evidence-links'
import { useMoneyText } from '@/components/money'
import { cityCurrency } from '@/lib/currency'
import { formatShortDate } from '@/lib/format'
import { recordFiles } from '@/lib/hotel-approval'
import { useApp } from '@/lib/store'
import type { CheckRecord, City } from '@/lib/types'
import { cn } from '@/lib/utils'

/**
 * Every invoice the hotel sent for a stay, as "인보이스 1 2 3": each number opens that invoice (the deposit
 * proforma first, then each final one that replaced it); the last is the current one.
 */
export function InvoiceVersionLinks({ versions, city, className }: { versions: CheckRecord[]; city?: City | string; className?: string }) {
  const { t, lang } = useApp()
  const money = useMoneyText()
  const [shown, setShown] = useState<number | null>(null)
  if (versions.length === 0) return null
  const cur = cityCurrency(city as City)
  const title = (v: CheckRecord, i: number) =>
    [
      t.invoiceN(i + 1),
      formatShortDate(v.at.slice(0, 10), lang),
      v.byName,
      v.invoice?.total != null ? money(v.invoice.total, cur, lang) : undefined,
      i === versions.length - 1 ? t.invoiceLatest : undefined,
      v.invoice?.note ? t.ic.noteShown(v.invoice.note) : undefined,
    ]
      .filter(Boolean)
      .join(' · ')
  const link = 'font-medium text-primary underline-offset-2 hover:underline'
  return (
    <span role="group" aria-label={t.invoiceVersions} className={cn('inline-flex flex-wrap items-center gap-1', className)}>
      {shown !== null && <EvidenceViewer files={recordFiles(versions[shown])} title={title(versions[shown], shown)} onClose={() => setShown(null)} />}
      <FileText className="size-3 shrink-0 text-primary" aria-hidden="true" />
      <span className="font-medium text-primary">{t.invoiceVersions}</span>
      {versions.map((v, i) => (
        <button
          key={`${i}:${v.at}`}
          type="button"
          title={title(v, i)}
          aria-label={title(v, i)}
          onClick={() => setShown(i)}
          className={cn(
            'rounded-sm border px-1.5 font-mono tabular-nums',
            link,
            i === versions.length - 1 ? 'border-primary bg-primary/10 font-bold' : 'border-primary/30',
          )}
        >
          {i + 1}
        </button>
      ))}
    </span>
  )
}
