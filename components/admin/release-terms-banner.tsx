'use client'

import { useMemo, useState } from 'react'
import { ScrollText } from 'lucide-react'
import { toast } from 'sonner'
import { EvidenceLinks } from '@/components/evidence-links'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { ownsCityStay } from '@/lib/assignee'
import { daysUntil, formatShortDate, getStays } from '@/lib/format'
import { recordFiles } from '@/lib/hotel-approval'
import { cityLabel } from '@/lib/i18n'
import { validReleaseDays } from '@/lib/stay-quote'
import { useApp } from '@/lib/store'
import type { Hotel, Reservation, Stay } from '@/lib/types'
import { ReleaseTermsFields, stagesToSave, stagesValid, type StageDraft } from './release-terms-fields'
import { hotelTermsPatch } from '@/lib/release-terms'

interface Missing {
  r: Reservation
  stay: Stay
  hotel: Hotel
}

/** A blocked stay (step 4) still to travel, whose hotel email's release and cancellation terms were never typed. */
export function missingReleaseTerms(r: Reservation, stay: Stay, today = new Date()) {
  return (
    r.status !== 'cancelled' &&
    Boolean(stay.hotelId) &&
    Boolean(r.negotiation?.[stay.id]?.steps.includes('optionHeld')) &&
    !r.negotiation?.[stay.id]?.release &&
    daysUntil(stay.checkOut, today) >= 0
  )
}

/**
 * Blocks secured before release terms were required: the person in charge of each stay is asked to type them from
 * the hotel's block email (shown next to the form). The manager sees every one, with who is in charge.
 */
export function ReleaseTermsBanner() {
  const { t, lang, role, profile, reservations, hotelById } = useApp()
  const [editing, setEditing] = useState<Missing | null>(null)
  // Staff see their own list at once; the manager opens the whole list when needed.
  const [shown, setShown] = useState(role !== 'admin')
  const items = useMemo(() => {
    const out: Missing[] = []
    for (const r of reservations)
      for (const stay of getStays(r)) {
        const hotel = hotelById(stay.hotelId)
        if (hotel && missingReleaseTerms(r, stay) && (role === 'admin' || ownsCityStay(stay, profile))) out.push({ r, stay, hotel })
      }
    return out.sort((a, b) => a.stay.checkIn.localeCompare(b.stay.checkIn))
  }, [reservations, hotelById, role, profile])
  if (!items.length) return null

  return (
    <section aria-labelledby="rt-missing" className="overflow-hidden rounded-lg border-2 border-warning bg-card">
      <header className="flex items-start gap-2 bg-warning px-4 py-2.5 text-warning-foreground">
        <ScrollText className="mt-0.5 size-5 shrink-0 animate-pulse motion-reduce:animate-none" aria-hidden="true" />
        <div>
          <h2 id="rt-missing" className="text-sm font-bold">
            {t.rtMissingTitle(items.length)}
          </h2>
          <p className="text-xs">{t.rtMissingDesc}</p>
        </div>
        <Button size="sm" variant="outline" className="ml-auto shrink-0 bg-card" aria-expanded={shown} onClick={() => setShown((v) => !v)}>
          {shown ? t.rtMissingHide : t.rtMissingShow}
        </Button>
      </header>
      {shown && (
      <ul className="max-h-72 divide-y overflow-y-auto">
        {items.map((x) => {
          const who = x.stay.owner?.name ?? t.rwNoOwner
          const mine = ownsCityStay(x.stay, profile)
          return (
            <li key={`${x.r.id}-${x.stay.id}`} className="flex flex-wrap items-center justify-between gap-2 px-4 py-2 text-sm">
              <span className="flex min-w-0 flex-col">
                <span>
                  <span className="font-semibold">{x.r.groupName}</span>{' '}
                  <span className="font-mono text-xs text-muted-foreground">D-{daysUntil(x.stay.checkIn)}</span>
                </span>
                <span className="text-xs text-muted-foreground">
                  {x.hotel.nameEs} · {cityLabel(x.stay.city, lang)} · {formatShortDate(x.stay.checkIn, lang)} · {t.rtMissingWho(who)}
                </span>
              </span>
              <Button size="sm" variant={mine ? 'default' : 'outline'} disabled={!mine} title={mine ? undefined : t.rwNotMine} onClick={() => setEditing(x)}>
                <ScrollText aria-hidden="true" />
                {t.rtMissingOpen}
              </Button>
            </li>
          )
        })}
      </ul>
      )}
      {editing && <ReleaseTermsDialog item={editing} onClose={() => setEditing(null)} />}
    </section>
  )
}

function ReleaseTermsDialog({ item: { r, stay, hotel }, onClose }: { item: Missing; onClose: () => void }) {
  const { t, profile, updateReservation, saveHotel } = useApp()
  const [days, setDays] = useState<number | undefined>()
  const [policy, setPolicy] = useState('')
  const [stages, setStages] = useState<StageDraft[] | undefined>()
  const [tried, setTried] = useState(false)
  const n = r.negotiation![stay.id]
  // The hotel's emails already attached to this stay, to read the terms from.
  const files = [...recordFiles(n.checks?.optionHeld), ...recordFiles(n.quote)]
  const ok = validReleaseDays(days) && policy.trim().length >= 3 && stagesValid(stages)

  function save() {
    setTried(true)
    if (!ok) return
    const release = {
      days: days!,
      policy: policy.trim(),
      ...(stagesToSave(stages) ? { stages: stagesToSave(stages) } : {}),
      at: new Date().toISOString(),
      byName: profile.fullName || profile.email,
    }
    updateReservation(r.id, { negotiation: { ...r.negotiation, [stay.id]: { ...n, release } } })
    const patch = hotelTermsPatch(hotel, days!, release.policy)
    if (patch) saveHotel({ ...hotel, ...patch })
    toast.success(t.rtMissingSaved)
    onClose()
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t.rtTermsTitle}</DialogTitle>
          <DialogDescription>
            {hotel.nameEs} · {r.groupName}
          </DialogDescription>
        </DialogHeader>
        <EvidenceLinks files={files} label={t.rtMissingMail} />
        <ReleaseTermsFields
          id="rt-missing"
          hotel={hotel}
          checkIn={stay.checkIn}
          days={days}
          policy={policy}
          stages={stages}
          invalidDays={tried && !validReleaseDays(days)}
          invalidPolicy={tried && policy.trim().length < 3}
          onChange={(v) => {
            setDays(v.days)
            setPolicy(v.policy ?? '')
            setStages(v.stages)
          }}
        />
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={onClose}>
            {t.cancel}
          </Button>
          <Button onClick={save}>{t.rtMissingSave}</Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
