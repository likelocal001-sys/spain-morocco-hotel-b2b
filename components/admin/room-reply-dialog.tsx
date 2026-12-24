'use client'

import { useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { cityCurrency } from '@/lib/currency'
import type { HotelGroup } from '@/lib/hotel-emails'
import { validReleaseDays } from '@/lib/stay-quote'
import { allHotelsAccepted, workOf } from '@/lib/room-work'
import { applyRoomChange } from '@/lib/room-change'
import { getStays } from '@/lib/format'
import { groupStaysByHotel } from './spanish-email-dialog'
import { useApp } from '@/lib/store'
import type { CheckRecord, HotelPenalty, Reservation, RoomWorkReply } from '@/lib/types'
import { cn } from '@/lib/utils'
import { CheckItem } from './check-item'
import { ReleaseTermsFields, stagesToSave, stagesValid, type StageDraft } from './release-terms-fields'
import { hotelTermsPatch } from '@/lib/release-terms'
import { recordFiles } from '@/lib/hotel-approval'

/**
 * The hotel's answer to a room change: yes or no, its email, the release terms written in it, and any penalty.
 * A penalty is told to the agency at once (a Moroccan hotel's only to the manager).
 */
export function RoomReplyDialog({ reservation: r, group, onClose }: { reservation: Reservation; group: HotelGroup; onClose: () => void }) {
  const { t, profile, updateReservation, saveHotel, hotelById } = useApp()
  const hotel = group.hotel!
  const cur = cityCurrency(group.stays[0].city)
  const [result, setResult] = useState<RoomWorkReply['result'] | null>(null)
  const [record, setRecord] = useState<CheckRecord | undefined>()
  const [days, setDays] = useState<number | undefined>()
  const [policy, setPolicy] = useState('')
  const [stages, setStages] = useState<StageDraft[] | undefined>()
  const [hasPenalty, setHasPenalty] = useState(false)
  const [amount, setAmount] = useState('')
  const [reason, setReason] = useState('')
  const [note, setNote] = useState('')
  const [tried, setTried] = useState(false)

  const penaltyAmount = Number(amount)
  const problems = {
    result: !result,
    record: !record?.evidence,
    days: !validReleaseDays(days),
    policy: policy.trim().length < 3,
    stages: !stagesValid(stages),
    amount: hasPenalty && !(penaltyAmount > 0),
    reason: hasPenalty && reason.trim().length < 3,
  }
  const ok = !Object.values(problems).some(Boolean)

  function save() {
    setTried(true)
    if (!ok || !r.roomChange) return
    const at = new Date().toISOString()
    const byName = profile.fullName || profile.email
    const reply: RoomWorkReply = {
      result: result!,
      record: record!,
      release: { days: days!, policy: policy.trim(), ...(stagesToSave(stages) ? { stages: stagesToSave(stages) } : {}), at, byName },
      ...(note.trim() ? { note: note.trim() } : {}),
      ...(hasPenalty ? { penalty: { amount: penaltyAmount, reason: reason.trim() } } : {}),
    }
    const hotels = { ...workOf(r), [group.key]: { ...workOf(r)[group.key], reply } }
    const penalty: HotelPenalty | null = hasPenalty
      ? {
          id: `${group.key}-${Date.now()}`,
          at,
          byName,
          hotelId: hotel.id,
          hotelName: hotel.nameEs,
          city: group.stays[0].city,
          stayIds: group.stays.map((s) => s.id),
          amount: penaltyAmount,
          currency: cur,
          reason: reason.trim(),
        }
      : null
    // The terms of this email are the stays' terms from now on.
    const negotiation = { ...r.negotiation }
    for (const st of group.stays) if (negotiation[st.id]) negotiation[st.id] = { ...negotiation[st.id], release: reply.release }
    const next: Reservation = { ...r, negotiation, roomWork: { changeAt: r.roomChange.requestedAt, hotels } }
    // The last hotel said yes: the change is done, no button to press.
    const done = allHotelsAccepted(next, groupStaysByHotel(getStays(r), hotelById).filter((g) => g.hotel))
    updateReservation(r.id, {
      negotiation,
      roomWork: next.roomWork,
      ...(penalty ? { penalties: [...(r.penalties ?? []), penalty] } : {}),
      ...(done
        ? {
            ...applyRoomChange(next),
            ...(r.roomChange.source === 'rooming' ? { roomsFinal: { at, fileName: r.roomChange.fileName } } : {}),
          }
        : {}),
    })
    // The hotel's record follows its latest email, keeping its season table and full terms sheet.
    const patch = hotelTermsPatch(hotel, days!, policy.trim())
    if (patch) saveHotel({ ...hotel, ...patch })
    toast.success(penalty ? t.rwPenaltySent : t.rwReplySaved, done ? { description: t.roomChangeApplied } : undefined)
    onClose()
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t.rwReplyTitle}</DialogTitle>
          <DialogDescription>
            {hotel.nameEs} · {r.groupName}
          </DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-3">
          <div role="radiogroup" aria-label={t.rwReplyResult} className={cn('flex flex-wrap gap-2', tried && problems.result && 'rounded-md ring-2 ring-destructive')}>
            {(['accepted', 'declined'] as const).map((v) => (
              <Button key={v} type="button" size="sm" role="radio" aria-checked={result === v} variant={result === v ? (v === 'accepted' ? 'default' : 'destructive') : 'outline'} onClick={() => setResult(v)}>
                {v === 'accepted' ? t.rwAccepted : t.rwDeclined}
              </Button>
            ))}
          </div>
          {result === 'declined' && <p className="text-xs font-medium text-destructive">{t.rwDeclinedHint}</p>}

          <div className={cn(tried && problems.record && 'rounded-md ring-2 ring-destructive')}>
            <CheckItem label={t.rwReplyMail} checked={Boolean(record)} record={record} evidenceHint={t.rwReplyMailHint} onChange={(on, rec) => setRecord(on ? rec : undefined)} />
          </div>

          <ReleaseTermsFields
            id="rw-release"
            files={recordFiles(record)}
            hotel={hotel}
            checkIn={group.stays[0].checkIn}
            days={days}
            policy={policy}
            stages={stages}
            invalidDays={tried && problems.days}
            invalidPolicy={tried && problems.policy}
            onChange={(v) => {
              setDays(v.days)
              setPolicy(v.policy ?? '')
              setStages(v.stages)
            }}
          />

          <div className="flex flex-col gap-2 rounded-md border p-2.5">
            <Label className="flex items-center gap-2 text-sm font-semibold">
              <Checkbox checked={hasPenalty} onCheckedChange={(on) => setHasPenalty(on === true)} />
              {t.rwPenalty}
            </Label>
            {hasPenalty && (
              <>
                <p className="text-[11px] text-muted-foreground">{cur === 'MAD' ? t.rwPenaltyManager : t.rwPenaltyAgency}</p>
                <div className="flex flex-col gap-1">
                  <Label htmlFor="rw-amount" className={cn('text-xs', tried && problems.amount && 'text-destructive')}>
                    {t.rwPenaltyAmount} ({cur === 'MAD' ? 'MAD' : '€'})
                  </Label>
                  <Input id="rw-amount" type="number" inputMode="decimal" min={0} value={amount} onChange={(e) => setAmount(e.target.value)} className="h-8 w-36 font-mono text-xs" />
                </div>
                <div className="flex flex-col gap-1">
                  <Label htmlFor="rw-reason" className={cn('text-xs', tried && problems.reason && 'text-destructive')}>
                    {t.rwPenaltyReason}
                  </Label>
                  <Textarea id="rw-reason" rows={2} maxLength={300} value={reason} placeholder={t.rwPenaltyReasonPh} onChange={(e) => setReason(e.target.value)} className="text-xs" />
                </div>
              </>
            )}
          </div>

          <div className="flex flex-col gap-1">
            <Label htmlFor="rw-note" className="text-xs">
              {t.memo}
            </Label>
            <Textarea id="rw-note" rows={2} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} className="text-xs" />
          </div>

          {tried && !ok && (
            <p role="alert" className="rounded-md border border-destructive/40 bg-destructive/5 p-2 text-xs font-medium text-destructive">
              {t.rwMissing}
            </p>
          )}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={onClose}>
              {t.cancel}
            </Button>
            <Button type="button" onClick={save}>
              {t.rwReplySave}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}
