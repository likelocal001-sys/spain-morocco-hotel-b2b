'use client'

import useSWR from 'swr'
import { useCallback } from 'react'
import { eurGuide, FALLBACK_FX, formatMoney, moneyText, rememberFx, sumMoney, type Currency, type FxRate } from '@/lib/currency'
import type { Lang } from '@/lib/types'
import { cn } from '@/lib/utils'

const fetchFx = async (): Promise<FxRate> => {
  const res = await fetch('/api/fx')
  if (!res.ok) throw new Error('fx')
  return res.json()
}

/** Today's EUR→MAD rate (the built-in one until it arrives). */
export function useFx(): FxRate {
  const { data } = useSWR('fx-mad', fetchFx, { revalidateOnFocus: false, dedupingInterval: 3_600_000 })
  if (data) rememberFx(data)
  return data ?? FALLBACK_FX
}

/** `moneyText` bound to today's rate, for amounts inside running text. */
export function useMoneyText() {
  const fx = useFx()
  return useCallback(
    (amount: number | undefined, currency: Currency, lang: Lang) => moneyText(amount, currency, lang, fx),
    [fx],
  )
}

/**
 * An amount in its currency. A MAD amount shows the dirhams on top and, under it, its euro guide at today's
 * rate; a euro amount shows as before. `inline` puts the guide in brackets on the same line.
 */
export function Money({
  amount,
  currency,
  lang,
  inline = false,
  className,
}: {
  amount: number | undefined
  currency: Currency
  lang: Lang
  inline?: boolean
  className?: string
}) {
  const fx = useFx()
  if (currency === 'EUR' || amount == null) return <span className={className}>{formatMoney(amount, currency, lang)}</span>
  if (inline) return <span className={className}>{moneyText(amount, currency, lang, fx)}</span>
  return (
    <span className={cn('inline-flex flex-col items-end align-top leading-tight', className)} data-currency="MAD">
      <span>{formatMoney(amount, 'MAD', lang)}</span>
      <span
        className="text-[10px] font-normal text-muted-foreground"
        title={fx.date ? `1 EUR = ${fx.madPerEur} MAD (${fx.date})` : `1 EUR ≈ ${fx.madPerEur} MAD`}
      >
        {eurGuide(amount, fx, lang)}
      </span>
    </span>
  )
}

/**
 * A sum of amounts in their own currencies. One currency: shown like `Money`. Euros and dirhams together:
 * the whole in euros at today's rate, with each currency's part under it.
 */
export function MoneyTotal({
  parts,
  lang,
  className,
}: {
  parts: { amount: number; currency: Currency }[]
  lang: Lang
  className?: string
}) {
  const fx = useFx()
  const sum = sumMoney(parts, fx)
  if (!sum.currencies.length) return <span className={className}>{formatMoney(0, 'EUR', lang)}</span>
  if (sum.single) return <Money amount={sum.by[sum.single]} currency={sum.single} lang={lang} className={className} />
  return (
    <span className={cn('inline-flex flex-col items-end align-top leading-tight', className)} data-currency="mixed">
      <span>≈ {formatMoney(sum.eur, 'EUR', lang)}</span>
      <span className="text-[10px] font-normal text-muted-foreground">
        {formatMoney(sum.by.EUR, 'EUR', lang)} + {moneyText(sum.by.MAD, 'MAD', lang, fx)}
      </span>
    </span>
  )
}
