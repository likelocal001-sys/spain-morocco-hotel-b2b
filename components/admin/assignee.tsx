'use client'

import { useState } from 'react'
import { History, Lock, MapPin, UserCheck, UserRound, UserRoundCog } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import { assignPatch, canHandle, otherOwners, staffRef } from '@/lib/assignee'
import { cityLabel } from '@/lib/i18n'
import { useApp } from '@/lib/store'
import type { Reservation } from '@/lib/types'
import { cn } from '@/lib/utils'
import { ConfirmAction } from './confirm-action'

export function useCanHandle(r: Reservation) {
  const { profile } = useApp()
  return canHandle(r, profile)
}

function stamp(at: string, lang: 'ko' | 'es') {
  return new Date(at).toLocaleString(lang === 'ko' ? 'ko-KR' : 'es-ES', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  })
}

/** "담당 김OO" chip, the claim button for an unassigned booking, and (admins) the change menu. */
export function AssigneeControl({ reservation: r, className }: { reservation: Reservation; className?: string }) {
  const { t, profile, role, updateReservation } = useApp()
  const [changing, setChanging] = useState(false)
  const mine = r.assignee?.id === profile.id
  if (role === 'client') return null

  return (
    <div className={cn('flex flex-wrap items-center gap-1', className)}>
      {r.assignee ? (
        <span
          className={cn(
            'flex w-fit items-center gap-1 rounded-sm px-2 py-0.5 text-[11px] font-semibold',
            mine ? 'bg-primary text-primary-foreground' : 'bg-secondary text-secondary-foreground',
          )}
        >
          <UserRound className="size-3" aria-hidden="true" />
          {t.assignee} {r.assignee.name}
          {mine && ` (${t.assigneeMe})`}
        </span>
      ) : (
        r.status !== 'cancelled' && (
          <span className="flex w-fit items-center gap-1 rounded-sm bg-warning px-2 py-0.5 text-[11px] font-bold text-warning-foreground">
            <UserRound className="size-3" aria-hidden="true" />
            {t.assigneeNone}
          </span>
        )
      )}
      {!r.assignee && r.status !== 'cancelled' && (
        <Button
          size="xs"
          onClick={() => {
            const me = staffRef(profile)
            updateReservation(r.id, assignPatch(r, me, me))
            toast.success(t.assigneeClaimed, { description: r.id })
          }}
        >
          <UserCheck aria-hidden="true" />
          {t.assigneeClaim}
        </Button>
      )}
      {role === 'admin' && r.status !== 'cancelled' && (
        <Button size="xs" variant="ghost" onClick={() => setChanging(true)}>
          <UserRoundCog aria-hidden="true" />
          {t.assigneeChange}
        </Button>
      )}
      {changing && <AssigneeDialog reservation={r} onClose={() => setChanging(false)} />}
    </div>
  )
}

function AssigneeDialog({ reservation: r, onClose }: { reservation: Reservation; onClose: () => void }) {
  const { t, lang, profile, members, updateReservation } = useApp()
  const staff = members.filter((m) => m.role === 'admin' || m.role === 'staff')
  const [to, setTo] = useState('')
  const [reason, setReason] = useState('')
  const [error, setError] = useState<string | null>(null)
  const items = staff.map((m) => ({ value: m.id, label: `${m.fullName || m.email}${m.id === r.assignee?.id ? ` · ${t.assignee}` : ''}` }))

  return (
    <ConfirmAction
      title={t.assigneeChange}
      description={t.assigneeChangeDesc}
      confirmLabel={t.assigneeChange}
      onCancel={onClose}
      onConfirm={() => {
        const target = staff.find((m) => m.id === to)
        if (!target) return setError(t.assigneeSelect)
        if (target.id === r.assignee?.id) return setError(t.assigneeSame)
        if (r.assignee && !reason.trim()) return setError(t.assigneeReasonRequired)
        updateReservation(r.id, assignPatch(r, staffRef(target), staffRef(profile), reason))
        toast.success(t.assigneeChangedToast, { description: `${r.id} · ${staffRef(target).name}` })
        onClose()
      }}
    >
      <div className="flex flex-col gap-3">
        <div className="flex flex-col gap-1">
          <Label htmlFor={`assignee-${r.id}`} className="text-xs">
            {t.assigneeSelect}
          </Label>
          <Select items={items} value={to} onValueChange={(v) => setTo((v as string) ?? '')}>
            <SelectTrigger id={`assignee-${r.id}`} className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {items.map((item) => (
                <SelectItem key={item.value} value={item.value}>
                  {item.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="flex flex-col gap-1">
          <Label htmlFor={`assignee-reason-${r.id}`} className="text-xs">
            {t.assigneeReason}
            {r.assignee && ' *'}
          </Label>
          <Textarea
            id={`assignee-reason-${r.id}`}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            className="min-h-16 text-sm"
          />
        </div>
        {error && (
          <p role="alert" className="rounded-md bg-destructive/10 px-3 py-2 text-xs text-destructive">
            {error}
          </p>
        )}
        {(r.assigneeHistory?.length ?? 0) > 0 && (
          <section className="flex flex-col gap-1">
            <h3 className="flex items-center gap-1.5 text-xs font-semibold text-muted-foreground">
              <History className="size-3.5" aria-hidden="true" />
              {t.assigneeHistory}
            </h3>
            <ol className="flex flex-col gap-1 text-[11px] text-muted-foreground">
              {[...r.assigneeHistory!].reverse().map((h, i) => (
                <li key={i}>
                  <span className="font-mono">{stamp(h.at, lang)}</span> · {h.from ? `${h.from.name} → ` : ''}
                  <span className="font-medium text-foreground">{h.to?.name ?? t.assigneeNone}</span> · {h.by.name}
                  {h.reason && ` · ${h.reason}`}
                </li>
              ))}
            </ol>
          </section>
        )}
      </div>
    </ConfirmAction>
  )
}

/**
 * Lets only the booking's assignee act on what is inside: anyone else sees it read-only, with who is
 * responsible and (for an unassigned booking) the button to take it on.
 */
export function HandleGuard({
  reservation: r,
  allow,
  lock = true,
  children,
}: {
  reservation: Reservation
  /** Overrides the booking-assignee rule (the hotel workspace also opens for the city owners of its stays). */
  allow?: boolean
  /** False: only the warning; the children lock their own parts (the workspace stays readable for everyone). */
  lock?: boolean
  children: React.ReactNode
}) {
  const { t, role } = useApp()
  const assignee = useCanHandle(r)
  const can = allow ?? assignee
  // Agencies see their own views of these dialogs; the rule is for the operations team.
  if (can || role === 'client') return <>{children}</>
  return (
    <>
      <div className="flex flex-col gap-2 rounded-md border-2 border-warning bg-warning/10 px-3 py-2">
        <p className="flex items-center gap-1.5 text-xs font-semibold text-warning-foreground">
          <Lock className="size-3.5" aria-hidden="true" />
          {r.assignee ? t.assigneeOnly : t.assigneeFirst}
        </p>
        <AssigneeControl reservation={r} />
      </div>
      {lock ? (
        <div inert className="flex flex-col gap-4 opacity-60">
          {children}
        </div>
      ) : (
        children
      )}
    </>
  )
}

/** "도시 담당 Said (마드리드) · ilyass (세비야)": who handles the hotels of the other cities. */
export function StayOwnersLine({ reservation: r, className }: { reservation: Reservation; className?: string }) {
  const { t, lang, profile } = useApp()
  const others = otherOwners(r)
  if (!others.length || r.status === 'cancelled') return null
  return (
    <span className={cn('mt-1 flex w-fit flex-wrap items-center gap-1 text-[11px] text-muted-foreground', className)}>
      <MapPin className="size-3" aria-hidden="true" />
      {t.cityOwners}
      {others.map(({ owner, cities }) => (
        <span
          key={owner.id}
          className={cn(
            'rounded-sm px-1.5 py-0.5 font-medium',
            owner.id === profile.id ? 'bg-primary text-primary-foreground' : 'bg-secondary text-secondary-foreground',
          )}
        >
          {owner.name} ({cities.map((c) => cityLabel(c, lang)).join(', ')})
        </span>
      ))}
    </span>
  )
}
