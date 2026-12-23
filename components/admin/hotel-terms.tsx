'use client'

import { penaltyNow, releaseDaysFor } from '@/lib/release-terms'
import { stageText } from './release-terms-fields'
import { AlertTriangle, Bus, Clock, Coffee, Gift, Landmark, ScrollText } from 'lucide-react'
import { nightsBetween } from '@/lib/format'
import { formatMoney, hotelCurrency } from '@/lib/currency'
import { useFx, useMoneyText } from '@/components/money'
import {
  breakfastMismatch,
  busAccessOf,
  cityTaxTotal,
  daysToRelease,
  focRooms,
  hotelMealLines,
  ibanValid,
  outsideRateSeason,
  pastRelease,
  boardLabel,
  rateBoard,
} from '@/lib/hotel-terms'
import { useApp } from '@/lib/store'
import type { BusAccess, Hotel, RoomCounts, Stay, ReleaseTerms } from '@/lib/types'
import { cn } from '@/lib/utils'

function Warn({ children }: { children: React.ReactNode }) {
  return (
    <p className="flex items-start gap-1.5 rounded-md border border-destructive/40 bg-destructive/10 px-2.5 py-1.5 text-[11px] font-medium text-destructive text-pretty">
      <AlertTriangle className="mt-px size-3.5 shrink-0" aria-hidden="true" />
      <span>{children}</span>
    </p>
  )
}

function Row({ icon: Icon, label, children }: { icon: typeof Bus; label: string; children: React.ReactNode }) {
  return (
    <li className="flex items-start gap-1.5">
      <Icon className="mt-px size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
      <span className="shrink-0 font-medium">{label}</span>
      <span className="min-w-0 text-muted-foreground break-words">{children}</span>
    </li>
  )
}

/** The hotel's terms that matter for this stay, with warnings where the booking and the hotel disagree. */
export function HotelTermsPanel({
  hotel,
  stay,
  rooms,
  breakfast,
  terms,
}: {
  hotel: Hotel
  stay: Stay
  rooms: RoomCounts
  breakfast: boolean
  /** This booking's own terms (typed from the hotel's email), over the hotel's usual ones. */
  terms?: ReleaseTerms
}) {
  const { t, lang } = useApp()
  const cur = hotelCurrency(hotel)
  const fx = useFx()
  const money = useMoneyText()
  const nights = nightsBetween(stay.checkIn, stay.checkOut)
  const season = outsideRateSeason(hotel, stay.checkIn, stay.checkOut)
  const meal = breakfastMismatch(hotel, breakfast, rooms, nights)
  const tax = cityTaxTotal(hotel, rooms, stay.checkIn, stay.checkOut)
  const foc = focRooms(hotel, rooms)
  const release = daysToRelease(hotel, stay.checkIn, undefined, terms?.days)
  const releaseDays = terms?.days ?? releaseDaysFor(hotel, stay.checkIn)
  const now = terms ? penaltyNow(terms, stay.checkIn) : undefined
  const bus = busAccessOf(hotel)
  const busLabel: Record<BusAccess, string> = { yes: t.busYes, paid: t.busPaid, reserve: t.busReserve, no: t.busNo }
  const badIban = Boolean(hotel.bank?.iban) && !ibanValid(hotel.bank!.iban)

  return (
    <section className="flex flex-col gap-2 rounded-lg border px-3 py-2.5">
      <span className="flex items-center gap-1.5 text-xs font-semibold">
        <ScrollText className="size-3.5" aria-hidden="true" />
        {t.hotelTerms}
      </span>
      {season && (
        <Warn>
          {t.warnRateSeason} ({hotel.ratesValidFrom ?? '…'} – {hotel.ratesValidTo ?? '…'})
        </Warn>
      )}
      {meal?.kind === 'add' && (
        <Warn>
          {t.warnBreakfastAdd}
          {meal.extra != null && ` ${t.warnBreakfastAddCost}: ${money(meal.extra, cur, lang)}`}
        </Warn>
      )}
      {meal?.kind === 'included' && <Warn>{t.warnBreakfastIncluded}</Warn>}
      {release != null && release < 0 && <Warn>{t.releasePastWarn}</Warn>}
      {badIban && (
        <Warn>
          {t.ibanInvalidShort}: <span className="font-mono">{hotel.bank!.iban}</span>
        </Warn>
      )}
      <ul className="flex flex-col gap-1 text-[11px]">
        <Row icon={Bus} label={t.busAccess}>
          <span className={cn(bus === 'no' && 'font-semibold text-destructive', bus === 'reserve' && 'font-semibold text-warning-foreground')}>
            {busLabel[bus]}
          </span>
          {hotel.busNote && ` · ${hotel.busNote}`}
        </Row>
        {hotelMealLines(hotel, t, lang, fx).length > 0 && (
          <Row icon={Clock} label={t.hotelMeals}>
            {hotelMealLines(hotel, t, lang, fx).join(' · ')}
          </Row>
        )}
        {hotel.ratesIncludeBreakfast != null && (
          <Row icon={Coffee} label={t.ratesBasis}>
            {boardLabel(rateBoard(hotel)!, t)}
            {!hotel.ratesIncludeBreakfast && hotel.breakfastPrice ? ` · ${money(hotel.breakfastPrice, cur, lang)}` : ''}
          </Row>
        )}
        {release != null && (
          <Row icon={ScrollText} label={t.releaseInfo}>
            <span className={cn('font-mono', release < 0 ? 'font-semibold text-destructive' : release <= 3 && 'font-semibold text-warning-foreground')}>
              D-{releaseDays} · {release < 0 ? t.releasePast : `${release}${t.releaseLeft}`}
            </span>
            {now?.state === 'penalty' && now.stage && <b className="text-destructive"> · {t.rtPenaltyNow(stageText(now.stage, t, cur))}</b>}
            {terms?.stages?.length ? ` · ${terms.stages.map((s) => stageText(s, t, cur)).join(' · ')}` : ''}
            {(terms?.policy || hotel.cancellationPolicy) && (
              <span className="mt-0.5 line-clamp-3 block whitespace-pre-wrap text-muted-foreground" title={terms?.policy || hotel.cancellationPolicy}>
                {terms?.policy || hotel.cancellationPolicy}
              </span>
            )}
          </Row>
        )}
        {release == null && hotel.cancellationPolicy && (
          <Row icon={ScrollText} label={t.cancellationPolicy}>
            {hotel.cancellationPolicy}
          </Row>
        )}
        {tax && (
          <Row icon={Landmark} label={t.cityTaxInfo}>
            <span className="font-mono">
              {formatMoney(hotel.cityTax!.amount, cur, lang)} × {tax.persons}
              {t.personsUnit} × {tax.nights}
              {t.nightsUnit} = {money(tax.total, cur, lang)}
            </span>{' '}
            · <span className={cn(!tax.included && 'font-medium text-warning-foreground')}>{tax.included ? t.cityTaxInRate : t.cityTaxGuestsPay}</span>
          </Row>
        )}
        {hotel.foc && (
          <Row icon={Gift} label={t.focInfo}>
            <span className={cn('font-mono', foc > 0 && 'font-semibold text-success')}>
              {foc > 0 ? `${foc}${t.focRoomsUnit}` : t.focNone}
            </span>{' '}
            ({t.focRuleText(hotel.foc.every, hotel.foc.free, hotel.foc.basis === 'persons')} · {t.rtRoom[hotel.foc.roomType ?? 'single']})
            {hotel.foc.note && ` · ${hotel.foc.note}`}
          </Row>
        )}
      </ul>
    </section>
  )
}

/** Red box for room reductions / cancellations once the hotel's release date has passed. */
/** Past the release: reducing or cancelling now costs, and how much when the booking's steps say so. */
export function ReleaseWarning({ hotel, checkIn, terms, className }: { hotel?: Hotel; checkIn: string; terms?: ReleaseTerms; className?: string }) {
  const { t } = useApp()
  if (!hotel || !pastRelease(hotel, checkIn, undefined, terms?.days)) return null
  const now = terms ? penaltyNow(terms, checkIn) : undefined
  const cur = hotelCurrency(hotel)
  return (
    <div className={className}>
      <Warn>
        {t.releasePastWarn} (D-{terms?.days ?? releaseDaysFor(hotel, checkIn)})
        {now?.state === 'penalty' && now.stage && <b> · {t.rtPenaltyNow(stageText(now.stage, t, cur))}</b>}
        {!(now?.state === 'penalty' && now.stage) && (terms?.policy || hotel.cancellationPolicy) && ` · ${t.cancellationPolicy}: ${terms?.policy || hotel.cancellationPolicy}`}
      </Warn>
    </div>
  )
}
