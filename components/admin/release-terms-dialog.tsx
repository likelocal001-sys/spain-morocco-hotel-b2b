'use client'

// The release date and cancellation terms of a block secured before they were required, typed from the hotel's
// block email (shown next to the form). Opened from the task list.
import { useState } from 'react'
import { toast } from 'sonner'
import { EvidenceLinks } from '@/components/evidence-links'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { recordFiles } from '@/lib/hotel-approval'
import { hotelTermsPatch } from '@/lib/release-terms'
import { validReleaseDays } from '@/lib/stay-quote'
import { useApp } from '@/lib/store'
import type { Hotel, Reservation, Stay } from '@/lib/types'
import { ReleaseTermsFields, stagesToSave, stagesValid, type StageDraft } from './release-terms-fields'

export interface MissingTerms {
  r: Reservation
  stay: Stay
  hotel: Hotel
}

export function ReleaseTermsDialog({ item: { r, stay, hotel }, onClose }: { item: MissingTerms; onClose: () => void }) {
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
          files={files}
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
