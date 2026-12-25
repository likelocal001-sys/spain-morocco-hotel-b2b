'use client'

import { useMemo, useState } from 'react'
import { Check, Megaphone, Paperclip } from 'lucide-react'
import useSWR from 'swr'
import { OutlookButton, OutlookMethodPicker } from '@/components/outlook-button'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { formatDate, formatMonth } from '@/lib/format'
import { NOTICE_ATTACHMENT, NOTICE_SUBJECT, buildNoticeEmail, hotelMonths, noticeGroups, type NoticeGroup } from '@/lib/hotel-notice'
import { cityLabel } from '@/lib/i18n'
import { useApp } from '@/lib/store'
import { cn } from '@/lib/utils'
import { CITY_OWNERS_KEY, fetchCityOwners } from './city-owners'
import { useInquiries } from './inquiries-tab'

/** One-off notice to every hotel (Like Local now books for TON TOUR), one email per hotel, tracked so nobody sends twice. */
export function HotelNoticeButton() {
  const { t, hotels } = useApp()
  const [open, setOpen] = useState(false)
  const groups = useMemo(() => noticeGroups(hotels), [hotels])
  const sent = groups.filter((g) => g.sent).length
  return (
    <>
      <Button variant="outline" onClick={() => setOpen(true)}>
        <Megaphone aria-hidden="true" />
        {t.noticeButton}
        <span className="font-mono text-xs text-muted-foreground">
          {sent}/{groups.length}
        </span>
      </Button>
      {open && <HotelNoticeDialog groups={groups} onClose={() => setOpen(false)} />}
    </>
  )
}

function HotelNoticeDialog({ groups, onClose }: { groups: NoticeGroup[]; onClose: () => void }) {
  const { t, lang, profile, saveHotel, reservations, hotels } = useApp()
  const { inquiries } = useInquiries()
  const { data: owners = {} } = useSWR(CITY_OWNERS_KEY, fetchCityOwners)
  const [onlyPending, setOnlyPending] = useState(true)
  const [onlyMine, setOnlyMine] = useState(false)
  const [city, setCity] = useState('all')
  // Month of the groups: notify the hotels of the next departures first.
  const [month, setMonth] = useState('all')
  const months = useMemo(() => hotelMonths(reservations, inquiries, hotels), [reservations, inquiries, hotels])
  // Hotels opened or ticked in this session stay on the list (even with "pending only") so a wrong tick can be undone.
  const [touched, setTouched] = useState<Set<string>>(new Set())
  const touch = (key: string) => setTouched((s) => new Set(s).add(key))
  const body = useMemo(() => buildNoticeEmail(), [])
  const hasMine = Object.values(owners).includes(profile.id)

  const cities = [...new Set(groups.flatMap((g) => g.cities))].sort()
  const cityItems = [{ value: 'all', label: t.allCities }, ...cities.map((c) => ({ value: c, label: cityLabel(c, lang) }))]
  const monthKeys = [...new Set([...months.values()].flatMap((s) => [...s]))].sort()
  const monthItems = [
    { value: 'all', label: t.monthAll },
    ...monthKeys.map((m) => ({ value: m, label: `${formatMonth(m, lang)} · ${groups.filter((g) => months.get(g.key)?.has(m)).length}` })),
  ]
  const inMonth = month === 'all' ? groups : groups.filter((g) => months.get(g.key)?.has(month))
  const rows = inMonth.filter(
    (g) =>
      (!onlyPending || !g.sent || touched.has(g.key)) &&
      (city === 'all' || g.cities.includes(city)) &&
      (!onlyMine || g.cities.some((c) => owners[c] === profile.id)),
  )
  const sentCount = inMonth.filter((g) => g.sent).length

  const mark = (g: NoticeGroup, on: boolean) => {
    touch(g.key)
    const notice = on ? { sentAt: new Date().toISOString(), sentBy: profile.fullName || profile.email } : undefined
    for (const h of g.hotels) if (Boolean(h.notice) !== on) saveHotel({ ...h, notice })
  }

  return (
    <Dialog open onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="flex max-h-[92vh] flex-col gap-3 sm:max-w-4xl">
        <DialogHeader>
          <DialogTitle>{t.noticeTitle}</DialogTitle>
          <DialogDescription>{t.noticeDesc}</DialogDescription>
        </DialogHeader>
        <p className="flex items-start gap-2 rounded-md border border-warning/40 bg-warning/10 px-3 py-2 text-sm">
          <Paperclip className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          <span>
            {t.noticeAttach} <span className="font-mono text-xs font-semibold">{NOTICE_ATTACHMENT}</span>
          </span>
        </p>
        <details className="rounded-md border px-3 py-2 text-sm">
          <summary className="cursor-pointer font-medium">{t.noticePreview}</summary>
          <p className="mt-2 text-xs text-muted-foreground">{NOTICE_SUBJECT}</p>
          <pre className="mt-1 font-sans text-xs whitespace-pre-wrap">{body.trimEnd()}</pre>
        </details>
        <div className="flex flex-wrap items-center gap-3">
          <Select items={monthItems} value={month} onValueChange={(v) => v && setMonth(v as string)}>
            <SelectTrigger className="w-44" aria-label={t.noticeMonth}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {monthItems.map((item) => (
                <SelectItem key={item.value} value={item.value}>
                  {item.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Select items={cityItems} value={city} onValueChange={(v) => v && setCity(v as string)}>
            <SelectTrigger className="w-44" aria-label={t.city}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {cityItems.map((item) => (
                <SelectItem key={item.value} value={item.value}>
                  {item.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Label className="flex items-center gap-2 text-xs font-normal">
            <Checkbox checked={onlyPending} onCheckedChange={(on) => setOnlyPending(Boolean(on))} />
            {t.noticeOnlyPending}
          </Label>
          {hasMine && (
            <Label className="flex items-center gap-2 text-xs font-normal">
              <Checkbox checked={onlyMine} onCheckedChange={(on) => setOnlyMine(Boolean(on))} />
              {t.noticeOnlyMine}
            </Label>
          )}
          <span className="ml-auto text-xs text-muted-foreground" data-testid="notice-progress">
            {t.noticeProgress(sentCount, inMonth.length)}
          </span>
        </div>
        <ul className="-mx-1 min-h-0 flex-1 divide-y overflow-y-auto rounded-md border">
          {rows.length === 0 && <li className="p-4 text-center text-sm text-muted-foreground">{t.noticeEmpty}</li>}
          {rows.map((g) => (
            <li key={g.key} className={cn('flex flex-col gap-2 p-3 sm:flex-row sm:items-center', g.sent && 'bg-muted/40')}>
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium">
                  {g.hotels.map((h) => h.nameEs).join(' · ')}
                  <span className="ml-2 text-xs font-normal text-muted-foreground">{g.cities.map((c) => cityLabel(c, lang)).join(' / ')}</span>
                </p>
                <p className="truncate font-mono text-xs text-muted-foreground" title={g.emails.join(', ')}>
                  {g.emails.join(', ')}
                </p>
                {g.shared > 0 && <p className="text-xs text-muted-foreground">{t.noticeShared(g.shared)}</p>}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {/* Opening the email marks the hotel as sent: untick it if the email was not sent after all. */}
                <span onClickCapture={() => !g.sent && mark(g, true)}>
                  <OutlookButton hotel={g.hotels[0]} size="sm" variant={g.sent ? 'outline' : 'default'} draft={{ to: g.emails, subject: NOTICE_SUBJECT, body }}>
                    {t.openMail}
                  </OutlookButton>
                </span>
                <Label className="flex min-w-36 items-center gap-2 text-xs font-normal">
                  <Checkbox checked={g.sent} onCheckedChange={(on) => mark(g, Boolean(on))} aria-label={`${t.noticeMarkSent} · ${g.hotels.map((h) => h.nameEs).join(' · ')}`} />
                  {g.sent ? (
                    <span className="inline-flex items-center gap-1 font-medium text-success">
                      <Check className="size-3.5" aria-hidden="true" />
                      {t.noticeSentBy(formatDate(g.sentAt?.slice(0, 10), lang), g.sentBy ?? '')}
                    </span>
                  ) : (
                    t.noticeMarkSent
                  )}
                </Label>
              </div>
            </li>
          ))}
        </ul>
        <OutlookMethodPicker />
      </DialogContent>
    </Dialog>
  )
}
