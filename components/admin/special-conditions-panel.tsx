'use client'

import { CheckCircle2, ShieldAlert } from 'lucide-react'
import { Checkbox } from '@/components/ui/checkbox'
import { Label } from '@/components/ui/label'
import {
  CONDITION_KIND_LABELS,
  conditionSig,
  conditionStatus,
  currentCheck,
  describeCondition,
  impossibleConditions,
  openConditions,
  type ConditionState,
} from '@/lib/conditions'
import { formatShortDate, getStays, nightsBetween } from '@/lib/format'
import { cityLabel } from '@/lib/i18n'
import { useApp } from '@/lib/store'
import { cn } from '@/lib/utils'
import type { ConditionCheck, Reservation, SpecialCondition } from '@/lib/types'

export function ConditionStateChip({ state }: { state: ConditionState }) {
  const { t } = useApp()
  return (
    <span
      className={cn(
        'rounded-sm px-1.5 py-0.5 text-[11px] font-semibold',
        state === 'verified' && 'bg-success/15 text-success',
        state === 'ready' && 'bg-warning/25 text-warning-foreground',
        (state === 'unassigned' || state === 'mismatch') && 'bg-destructive/10 text-destructive',
      )}
    >
      {t[`condState_${state}`]}
    </span>
  )
}

/** Pipeline badge: how many special conditions are still open. Renders nothing without conditions. */
export function ConditionsBadge({ reservation, onClick }: { reservation: Reservation; onClick?: () => void }) {
  const { t, hotelById } = useApp()
  const total = reservation.specialConditions?.length ?? 0
  if (!total) return null
  const open = openConditions(reservation, hotelById).length
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        'mt-1 flex w-fit items-center gap-1 rounded-sm px-2 py-0.5 text-[11px] font-semibold focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
        open ? 'bg-destructive text-white' : 'bg-success/15 text-success',
      )}
    >
      {open ? <ShieldAlert className="size-3" aria-hidden="true" /> : <CheckCircle2 className="size-3" aria-hidden="true" />}
      {open ? `${t.conditionsOpen} ${open}/${total}` : `${t.conditionsDone} ${total}`}
    </button>
  )
}

/** Operations view: assign each special condition to stays, see whether the hotels satisfy it, and verify. */
export function SpecialConditionsPanel({
  reservation: r,
  onSave,
}: {
  reservation: Reservation
  onSave: (patch: Partial<Reservation>) => void
}) {
  const { t, lang, hotelById, profile } = useApp()
  const conditions = r.specialConditions ?? []
  if (!conditions.length) return null
  const stays = getStays(r)
  const open = openConditions(r, hotelById).length
  const impossible = new Set(impossibleConditions(r, hotelById).map((c) => c.id))

  function writeCheck(c: SpecialCondition, check: ConditionCheck) {
    onSave({ conditionChecks: { ...r.conditionChecks, [c.id]: check } })
  }

  function toggleStay(c: SpecialCondition, stayId: string, on: boolean) {
    const current = currentCheck(r, c)?.stayIds ?? []
    const stayIds = on ? [...new Set([...current, stayId])] : current.filter((id) => id !== stayId)
    // Any change to the assignment needs a fresh verification with the hotel.
    writeCheck(c, { sig: conditionSig(c), stayIds })
  }

  function verify(c: SpecialCondition, on: boolean) {
    const status = conditionStatus(r, c, hotelById)
    const base = { sig: conditionSig(c), stayIds: status.assigned.map((s) => s.id) }
    writeCheck(
      c,
      on
        ? {
            ...base,
            verifiedAt: new Date().toISOString(),
            verifiedBy: profile.email,
            verifiedHotels: Object.fromEntries(status.assigned.map((s) => [s.id, s.hotelId ?? ''])),
          }
        : base,
    )
  }

  return (
    <section
      aria-labelledby="conditions-title"
      className={cn(
        'flex flex-col gap-3 rounded-md border-2 p-4',
        open ? 'border-destructive/60 bg-destructive/[0.04]' : 'border-success/40 bg-success/[0.04]',
      )}
    >
      <h3 id="conditions-title" className="flex items-center gap-2 text-sm font-semibold">
        <ShieldAlert className={cn('size-4', open ? 'text-destructive' : 'text-success')} aria-hidden="true" />
        {t.specialConditions}
        <span
          className={cn(
            'rounded-sm px-2 py-0.5 font-mono text-[11px]',
            open ? 'bg-destructive text-white' : 'bg-success/15 text-success',
          )}
        >
          {conditions.length - open}/{conditions.length}
        </span>
      </h3>

      <ol className="flex flex-col gap-3">
        {conditions.map((c, index) => {
          const status = conditionStatus(r, c, hotelById)
          const assignedIds = new Set(status.assigned.map((s) => s.id))
          return (
            <li key={c.id} className="flex flex-col gap-2.5 rounded-md border bg-card p-3">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <p className="text-sm font-semibold">
                  <span className="mr-1.5 font-mono text-destructive">{index + 1}.</span>
                  {describeCondition(c, t, lang)}
                </p>
                <ConditionStateChip state={status.state} />
              </div>

              <fieldset className="flex flex-col gap-1">
                <legend className="mb-1 text-xs font-medium text-muted-foreground">{t.condAssign}</legend>
                {stays.map((stay, i) => {
                  const hotel = hotelById(stay.hotelId)
                  const inCity = !c.cities.length || c.cities.includes(stay.city)
                  return (
                    <Label
                      key={stay.id}
                      className={cn(
                        'flex cursor-pointer items-center gap-2 rounded-md border px-2.5 py-1.5 text-xs font-normal',
                        assignedIds.has(stay.id) ? 'border-primary/40 bg-secondary' : 'hover:bg-muted/60',
                        !inCity && 'opacity-60',
                      )}
                    >
                      <Checkbox
                        checked={assignedIds.has(stay.id)}
                        onCheckedChange={(on) => toggleStay(c, stay.id, Boolean(on))}
                      />
                      <span className="font-mono text-muted-foreground">{i + 1}.</span>
                      <span className="font-medium">{cityLabel(stay.city, lang)}</span>
                      <span className="font-mono text-muted-foreground">
                        {formatShortDate(stay.checkIn, lang)} · {nightsBetween(stay.checkIn, stay.checkOut)}
                        {t.nightsUnit}
                      </span>
                      <span className="min-w-0 truncate">
                        {hotel ? `${hotel.nameEs} · ${hotel.stars}★` : t.unassigned}
                      </span>
                      {hotel?.parador && (
                        <span className="rounded-sm bg-brand/15 px-1.5 py-px text-[10px] font-semibold text-brand">
                          {t.paradorLabel}
                        </span>
                      )}
                    </Label>
                  )
                })}
              </fieldset>

              {impossible.has(c.id) && (
                <p role="alert" className="rounded-md bg-destructive px-2.5 py-1.5 text-xs font-semibold text-white">
                  {t.condImpossibleNow}
                </p>
              )}

              {status.issues.length > 0 && (
                <ul className="flex flex-col gap-0.5 rounded-md bg-destructive/10 px-2.5 py-1.5 text-xs font-medium text-destructive">
                  {status.issues.map((issue) => (
                    <li key={issue}>• {t[`condIssue_${issue}`]}</li>
                  ))}
                </ul>
              )}

              <Label
                className={cn(
                  'flex items-start gap-2 rounded-md border px-2.5 py-2 text-xs font-normal',
                  status.state === 'verified' ? 'border-success/40 bg-success/10' : '',
                  status.state !== 'ready' && status.state !== 'verified' && 'cursor-not-allowed opacity-50',
                )}
              >
                <Checkbox
                  checked={status.state === 'verified'}
                  disabled={status.state !== 'ready' && status.state !== 'verified'}
                  onCheckedChange={(on) => verify(c, Boolean(on))}
                  className="mt-0.5"
                />
                <span className="flex flex-col gap-0.5">
                  <span className="font-medium">
                    {t.condVerify} ({CONDITION_KIND_LABELS[c.kind][lang]})
                  </span>
                  {status.state === 'verified' && status.check?.verifiedAt && (
                    <span className="text-muted-foreground">
                      {t.condVerifiedBy}: {status.check.verifiedBy} · {formatShortDate(status.check.verifiedAt.slice(0, 10), lang)}
                    </span>
                  )}
                </span>
              </Label>
            </li>
          )
        })}
      </ol>
    </section>
  )
}
