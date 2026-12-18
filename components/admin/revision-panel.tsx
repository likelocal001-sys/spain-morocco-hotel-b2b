'use client'

import { useState } from 'react'
import { AlertTriangle, BellRing, Check, Copy, X } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { formatShortDate, nightsBetween } from '@/lib/format'
import { cityLabel, stayRequestLabels } from '@/lib/i18n'
import { describeCondition } from '@/lib/conditions'
import { useApp } from '@/lib/store'
import { cn } from '@/lib/utils'
import {
  affectedHotels,
  approveProposal,
  rejectProposal,
  staysToResecure,
  urgentChangeDays,
} from '@/lib/proposal'
import type { BookingSnapshot, CheckRecord, Lang, Reservation, Revision, Stay } from '@/lib/types'
import { CheckItem } from './check-item'
import { ConfirmAction } from './confirm-action'
import { UrgentChangeChip } from './urgent-alerts'

interface Change {
  label: string
  before: string[]
  after: string[]
}

function formatTimestamp(iso: string, lang: Lang) {
  return new Intl.DateTimeFormat(lang === 'ko' ? 'ko-KR' : 'es-ES', {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(iso))
}

export function RevisionPanel({ reservation }: { reservation: Reservation }) {
  const { t, lang, acknowledgeRevisions } = useApp()
  const revisions = reservation.revisions ?? []
  if (revisions.length === 0) return null

  const pending = revisions.filter((r) => r.status === 'pending')
  const unseen = revisions.filter((r) => !r.seen && r.status !== 'pending')
  const seen = revisions.filter((r) => r.seen)
  const openCount = pending.length + unseen.length

  return (
    <section
      className={cn(
        'flex flex-col gap-3 rounded-md border p-4',
        openCount ? 'border-warning/50 bg-warning/[0.06]' : 'bg-muted/30',
      )}
      aria-labelledby="revision-title"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 id="revision-title" className="flex items-center gap-2 text-sm font-semibold">
          <BellRing className={cn('size-4', openCount ? 'text-warning' : 'text-muted-foreground')} aria-hidden="true" />
          {t.changesTitle}
          {openCount > 0 && (
            <span className="rounded-sm bg-warning px-2 py-0.5 font-mono text-[11px] text-warning-foreground">
              {openCount}
            </span>
          )}
        </h3>
        {unseen.length > 0 && (
          <Button
            size="sm"
            onClick={() => {
              acknowledgeRevisions(reservation.id)
              toast.success(t.seenToast, { description: reservation.id })
            }}
          >
            <Check aria-hidden="true" />
            {t.markSeen}
          </Button>
        )}
      </div>

      {pending.map((rev) => (
        <ProposalCard key={rev.id} reservation={reservation} revision={rev}>
          {revisionDiff(rev)}
        </ProposalCard>
      ))}

      {unseen.map((rev) => revisionDiff(rev))}

      {seen.length > 0 && (
        <details className="group text-xs">
          <summary className="cursor-pointer text-muted-foreground hover:text-foreground">
            {t.pastRevisions} ({seen.length})
          </summary>
          <div className="mt-2 flex flex-col gap-2">
            {[...seen].reverse().map((rev) => revisionDiff(rev, true))}
          </div>
        </details>
      )}
    </section>
  )

  // Called as a function, not rendered as <RevisionDiff />: a component declared in here would be a new type on
  // every render, rebuilt each time (every 30 s refresh), and the text being selected would be lost.
  function revisionDiff(revision: Revision, muted = false) {
    const changes = diffSnapshots(revision.before, revision.after)
    const text = [
      formatTimestamp(revision.at, lang),
      ...changes.map((c) => `${c.label}\n${t.beforeLabel}: ${c.before.join(' / ')}\n${t.afterLabel}: ${c.after.join(' / ')}`),
    ].join('\n')
    return (
      <div key={revision.id} className={cn('flex flex-col gap-2 rounded-lg border bg-card p-3 select-text', muted && 'opacity-80')}>
        <span className="flex flex-wrap items-center gap-2 font-mono text-[11px] text-muted-foreground">
          {formatTimestamp(revision.at, lang)}
          {revision.status === 'approved' && <span className="font-sans font-medium text-success">✓ {t.proposalApprovedToast}</span>}
          {revision.status === 'rejected' && (
            <span className="font-sans font-medium text-destructive">
              ✕ {t.proposalRejectedToast}
              {revision.rejectReason && ` · ${revision.rejectReason}`}
            </span>
          )}
          {revision.decidedBy && <span>· {revision.decidedBy}</span>}
          <button
            type="button"
            onClick={() =>
              navigator.clipboard.writeText(text).then(
                () => toast.success(t.copied),
                () => toast.error(t.copyFailed),
              )
            }
            className="ml-auto flex items-center gap-1 rounded-sm border px-1.5 py-0.5 font-sans text-[11px] text-muted-foreground hover:text-foreground"
          >
            <Copy className="size-3" aria-hidden="true" />
            {t.copy}
          </button>
        </span>
        <dl className="flex flex-col gap-2">
          {changes.map((c) => (
            <div key={c.label} className="grid gap-1 text-xs sm:grid-cols-[96px_1fr_1fr] sm:gap-3">
              <dt className="font-semibold">{c.label}</dt>
              <dd className="flex flex-col gap-0.5 rounded-md bg-destructive/[0.06] px-2 py-1.5">
                <span className="text-[10px] font-medium text-destructive">{t.beforeLabel}</span>
                {c.before.map((line, i) => (
                  <span key={i} className="text-muted-foreground line-through decoration-destructive/40">
                    {line}
                  </span>
                ))}
              </dd>
              <dd className="flex flex-col gap-0.5 rounded-md bg-success/[0.08] px-2 py-1.5">
                <span className="text-[10px] font-medium text-success">{t.afterLabel}</span>
                {c.after.map((line, i) => (
                  <span key={i} className="font-medium">
                    {line}
                  </span>
                ))}
              </dd>
            </div>
          ))}
        </dl>
      </div>
    )
  }

  function describeStay(stay: Stay) {
    const tags = stayRequestLabels(stay, lang).join(', ')
    return [
      `${cityLabel(stay.city, lang)} ${formatShortDate(stay.checkIn, lang)}–${formatShortDate(stay.checkOut, lang)}`,
      `${nightsBetween(stay.checkIn, stay.checkOut)}${t.nightsUnit} · ${stay.stars}★`,
      tags,
    ]
      .filter(Boolean)
      .join(' · ')
  }

  function diffSnapshots(a: BookingSnapshot, b: BookingSnapshot): Change[] {
    const out: Change[] = []
    const none = t.noneValue
    if (a.groupName !== b.groupName) out.push({ label: t.fieldGroupName, before: [a.groupName], after: [b.groupName] })

    const beforeStays = a.stays.map(describeStay)
    const afterStays = b.stays.map(describeStay)
    if (JSON.stringify(beforeStays) !== JSON.stringify(afterStays)) {
      const removed = beforeStays.filter((s) => !afterStays.includes(s))
      const added = afterStays.filter((s) => !beforeStays.includes(s))
      out.push({
        label: t.fieldStays,
        before: removed.length ? removed : beforeStays,
        after: added.length ? added : afterStays,
      })
    }

    const rooms = (r: BookingSnapshot['rooms']) => `Single ${r.single} · Twin ${r.twin} · Triple ${r.triple}`
    if (rooms(a.rooms) !== rooms(b.rooms)) out.push({ label: t.fieldRooms, before: [rooms(a.rooms)], after: [rooms(b.rooms)] })

    if (a.breakfast !== b.breakfast) {
      const label = (v: boolean) => (v ? t.included : t.notIncluded)
      out.push({ label: t.fieldBreakfast, before: [label(a.breakfast)], after: [label(b.breakfast)] })
    }

    if ((a.roomingList?.name ?? '') !== (b.roomingList?.name ?? '')) {
      out.push({ label: t.fieldRooming, before: [a.roomingList?.name ?? none], after: [b.roomingList?.name ?? none] })
    }

    const conds = (x: BookingSnapshot) => (x.specialConditions ?? []).map((c) => describeCondition(c, t, lang))
    if (JSON.stringify(conds(a)) !== JSON.stringify(conds(b))) {
      out.push({
        label: t.specialConditions,
        before: conds(a).length ? conds(a) : [none],
        after: conds(b).length ? conds(b) : [none],
      })
    }

    if (a.requests !== b.requests) {
      out.push({ label: t.fieldRequests, before: [a.requests || none], after: [b.requests || none] })
    }
    return out
  }
}

/** An agency request on a booking already with the hotels: each affected hotel confirms, then approve or reject. */
function ProposalCard({
  reservation: r,
  revision: rev,
  children,
}: {
  reservation: Reservation
  revision: Revision
  children: React.ReactNode
}) {
  const { t, lang, profile, hotelById, updateReservation } = useApp()
  const [rejecting, setRejecting] = useState(false)
  const [reason, setReason] = useState('')
  const hotels = affectedHotels(r, rev, hotelById)
  const confirmed = rev.hotelConfirmed ?? {}
  const ready = hotels.every((h) => confirmed[h.key]?.evidence)
  const resecure = staysToResecure(r, rev)
  const by = { id: profile.id, name: profile.fullName || profile.email }

  function setHotel(key: string, record?: CheckRecord) {
    const next = { ...confirmed }
    if (record) next[key] = record
    else delete next[key]
    updateReservation(r.id, {
      revisions: (r.revisions ?? []).map((x) => (x.id === rev.id ? { ...x, hotelConfirmed: next } : x)),
    })
  }

  return (
    <div className="flex flex-col gap-3 rounded-lg border-2 border-warning bg-card p-3">
      <div className="flex flex-col gap-1">
        <p className="flex flex-wrap items-center gap-2 text-sm font-semibold">
          {t.proposalTitle}
          <UrgentChangeChip reservation={r} />
        </p>
        <p className="text-xs text-muted-foreground text-pretty">{t.proposalDesc}</p>
        {urgentChangeDays(r) != null && <p className="text-xs font-medium text-destructive">{t.urgentWindowHint}</p>}
      </div>

      {children}

      <section className="flex flex-col gap-2">
        <h4 className="text-xs font-semibold">
          {t.proposalHotels} ({hotels.length})
        </h4>
        {hotels.length === 0 ? (
          <p className="rounded-md bg-muted px-3 py-2 text-xs text-muted-foreground">{t.proposalNoHotels}</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {hotels.map((h) => (
              <li key={h.key} className="flex flex-col gap-1">
                <span className="text-xs font-medium">
                  {h.hotel.nameEs}
                  <span className="ml-1.5 font-normal text-muted-foreground">
                    {h.stays.map((s) => `${cityLabel(s.city, lang)} ${formatShortDate(s.checkIn, lang)}–${formatShortDate(s.checkOut, lang)}`).join(', ')}
                  </span>
                </span>
                {h.dropped && <span className="text-[11px] font-medium text-destructive">{t.proposalHotelDropped}</span>}
                <CheckItem
                  label={t.proposalHotelDone}
                  checked={Boolean(confirmed[h.key])}
                  record={confirmed[h.key]}
                  evidenceHint={t.proposalHotelEvidence}
                  onChange={(on, record) => setHotel(h.key, on ? record : undefined)}
                />
              </li>
            ))}
          </ul>
        )}
      </section>

      {resecure.length > 0 && (
        <p className="flex items-start gap-1.5 rounded-md bg-warning/15 px-3 py-2 text-xs text-warning-foreground">
          <AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
          {t.proposalResecure}: {resecure.map((s) => cityLabel(s.city, lang)).join(', ')}
        </p>
      )}

      <div className="flex flex-col-reverse gap-2 border-t pt-3 sm:flex-row sm:items-center sm:justify-end">
        {!ready && <p className="text-xs font-medium text-destructive sm:mr-auto">{t.proposalApproveHint}</p>}
        <Button variant="outline" size="sm" onClick={() => setRejecting(true)}>
          <X aria-hidden="true" />
          {t.proposalReject}
        </Button>
        <Button
          size="sm"
          disabled={!ready}
          onClick={() => {
            updateReservation(r.id, approveProposal(r, rev, by))
            toast.success(t.proposalApprovedToast, { description: r.id })
          }}
        >
          <Check aria-hidden="true" />
          {t.proposalApprove}
        </Button>
      </div>

      {rejecting && (
        <ConfirmAction
          title={t.proposalRejectTitle}
          confirmLabel={t.proposalReject}
          destructive
          onCancel={() => setRejecting(false)}
          onConfirm={() => {
            updateReservation(r.id, rejectProposal(r, rev, by, reason))
            toast(t.proposalRejectedToast, { description: r.id })
            setRejecting(false)
          }}
        >
          <div className="flex flex-col gap-1">
            <Label htmlFor={`reject-${rev.id}`} className="text-xs">
              {t.proposalRejectReason}
            </Label>
            <Textarea id={`reject-${rev.id}`} value={reason} onChange={(e) => setReason(e.target.value)} className="min-h-20 text-sm" />
          </div>
        </ConfirmAction>
      )}
    </div>
  )
}
