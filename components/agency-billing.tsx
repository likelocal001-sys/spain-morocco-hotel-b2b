'use client'

import { useState } from 'react'
import { AlertTriangle, BadgeCheck, Building2, Hourglass, Undo2 } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { BILLING_FIELDS, billingProblems, billingStatus, changedFields, formatBusinessNo, normalizeTaxId, type BillingStatus } from '@/lib/agency-billing'
import { useApp } from '@/lib/store'
import type { Agency, AgencyBillingFields } from '@/lib/types'
import { cn } from '@/lib/utils'

const EMPTY: AgencyBillingFields = { legalName: '', taxId: '', address: '', phone: '', billingEmail: '' }

function stamp(at: string | undefined, lang: 'ko' | 'es') {
  return at ? new Date(at).toLocaleString(lang === 'ko' ? 'ko-KR' : 'es-ES', { dateStyle: 'short', timeStyle: 'short' }) : ''
}

export function BillingStatusChip({ status }: { status: BillingStatus }) {
  const { t } = useApp()
  const Icon = status === 'verified' ? BadgeCheck : status === 'pending' ? Hourglass : AlertTriangle
  return (
    <span
      className={cn(
        'inline-flex w-fit items-center gap-1 rounded-sm px-2 py-0.5 text-[11px] font-semibold',
        status === 'verified' && 'bg-success/15 text-success',
        status === 'pending' && 'bg-warning/20 text-warning-foreground',
        (status === 'missing' || status === 'rejected') && 'bg-destructive/10 text-destructive',
      )}
    >
      <Icon className="size-3" aria-hidden="true" />
      {t[`billingStatus_${status}`]}
    </span>
  )
}

function fieldValue(field: (typeof BILLING_FIELDS)[number], value: string) {
  return field === 'taxId' ? formatBusinessNo(value) : value
}

function BillingTable({ data, highlight = [] }: { data: AgencyBillingFields; highlight?: string[] }) {
  const { t } = useApp()
  const label: Record<(typeof BILLING_FIELDS)[number], string> = {
    legalName: t.billingLegalName,
    taxId: t.billingTaxId,
    address: t.billingAddress,
    phone: t.billingPhone,
    billingEmail: t.billingEmail,
  }
  return (
    <dl className="grid grid-cols-[minmax(0,10rem)_1fr] gap-x-3 gap-y-1 text-xs">
      {BILLING_FIELDS.map((f) => (
        <div key={f} className="contents">
          <dt className="text-muted-foreground">{label[f]}</dt>
          <dd className={cn('break-words', highlight.includes(f) && 'font-semibold text-primary')}>
            {fieldValue(f, data[f]) || '—'}
            {highlight.includes(f) && <span className="ml-1 text-[10px] uppercase">({t.billingChanged})</span>}
          </dd>
        </div>
      ))}
    </dl>
  )
}

/** Agency: enter or update the company's billing details; operations check them before they are used. */
export function AgencyBillingDialog({ onClose }: { onClose: () => void }) {
  const { t, lang, agencies, currentAgencyId, submitAgencyBilling } = useApp()
  const agency = agencies.find((a) => a.id === currentAgencyId)
  const status = billingStatus(agency)
  const start = agency?.billingPending ?? agency?.billing ?? EMPTY
  const [form, setForm] = useState<AgencyBillingFields>({
    legalName: start.legalName,
    taxId: formatBusinessNo(start.taxId),
    address: start.address,
    phone: start.phone,
    billingEmail: start.billingEmail,
  })
  const [touched, setTouched] = useState(false)
  const [busy, setBusy] = useState(false)
  const problems = billingProblems(form)

  const fields: { key: keyof AgencyBillingFields; label: string; placeholder: string; type?: string; errors: string[] }[] = [
    { key: 'legalName', label: t.billingLegalName, placeholder: t.billingLegalNamePh, errors: ['legalName', 'legalNameLatin'] },
    { key: 'taxId', label: t.billingTaxId, placeholder: t.billingTaxIdPh, errors: ['taxId'] },
    { key: 'address', label: t.billingAddress, placeholder: t.billingAddressPh, errors: ['address', 'addressLatin'] },
    { key: 'phone', label: t.billingPhone, placeholder: t.billingPhonePh, type: 'tel', errors: ['phone'] },
    { key: 'billingEmail', label: t.billingEmail, placeholder: t.billingEmailPh, type: 'email', errors: ['billingEmail'] },
  ]

  async function submit() {
    setTouched(true)
    if (problems.length) return
    setBusy(true)
    const ok = await submitAgencyBilling({ ...form, taxId: normalizeTaxId(form.taxId) })
    setBusy(false)
    if (!ok) return
    toast.success(t.billingSubmitted)
    onClose()
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Building2 className="size-5" aria-hidden="true" />
            {t.billingTitle}
          </DialogTitle>
          <DialogDescription className="text-pretty">{t.billingDesc}</DialogDescription>
        </DialogHeader>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <BillingStatusChip status={status} />
          {status === 'pending' && agency?.billingPending && (
            <span className="text-muted-foreground">
              {t.billingSubmittedBy} {agency.billingPending.byName} · {stamp(agency.billingPending.at, lang)}
            </span>
          )}
        </div>
        {status === 'rejected' && agency?.billingPending?.rejected?.note && (
          <p className="rounded-md bg-destructive/10 px-3 py-2 text-xs text-destructive">
            <span className="font-semibold">{t.billingRejectedNote}:</span> {agency.billingPending.rejected.note}
          </p>
        )}
        {agency?.billing && status !== 'verified' && (
          <details className="rounded-md border px-3 py-2 text-xs">
            <summary className="cursor-pointer font-medium">{t.billingCurrent}</summary>
            <div className="mt-2">
              <BillingTable data={agency.billing} />
            </div>
          </details>
        )}

        <form
          className="flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault()
            void submit()
          }}
        >
          {fields.map((f) => {
            const error = touched ? problems.find((p) => f.errors.includes(p)) : undefined
            return (
              <div key={f.key} className="flex flex-col gap-1">
                <Label htmlFor={`billing-${f.key}`} className="text-xs">
                  {f.label} <span className="text-destructive">*</span>
                </Label>
                {f.key === 'address' ? (
                  <Textarea
                    id={`billing-${f.key}`}
                    value={form[f.key]}
                    placeholder={f.placeholder}
                    onChange={(e) => setForm((v) => ({ ...v, [f.key]: e.target.value }))}
                    aria-invalid={Boolean(error)}
                    className="min-h-16 text-sm"
                  />
                ) : (
                  <Input
                    id={`billing-${f.key}`}
                    type={f.type ?? 'text'}
                    value={form[f.key]}
                    placeholder={f.placeholder}
                    onChange={(e) => setForm((v) => ({ ...v, [f.key]: e.target.value }))}
                    onBlur={() => f.key === 'taxId' && setForm((v) => ({ ...v, taxId: formatBusinessNo(v.taxId) }))}
                    aria-invalid={Boolean(error)}
                  />
                )}
                {error && <p className="text-[11px] text-destructive">{t.billingErr[error]}</p>}
              </div>
            )
          })}
          <Button type="submit" disabled={busy} className="mt-1 self-end">
            {t.billingSubmit}
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  )
}

/** Agency portal: the button to the company details, and a banner while they are missing or sent back. */
export function AgencyBillingNotice() {
  const { t, agencies, currentAgencyId } = useApp()
  const [open, setOpen] = useState(false)
  const status = billingStatus(agencies.find((a) => a.id === currentAgencyId))
  return (
    <>
      {(status === 'missing' || status === 'rejected') && (
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="flex w-full items-start gap-3 border-l-2 border-destructive bg-destructive/5 px-4 py-3 text-left text-sm hover:bg-destructive/10"
        >
          <Building2 className="mt-0.5 size-4 shrink-0 text-destructive" aria-hidden="true" />
          <span className="flex flex-col gap-0.5">
            <span className="font-semibold text-destructive">
              {status === 'rejected' ? t.billingRejectedBanner : t.billingMissingBanner}
            </span>
            <span className="text-xs text-muted-foreground">{t.billingMissingBannerDesc}</span>
          </span>
        </button>
      )}
      {open && <AgencyBillingDialog onClose={() => setOpen(false)} />}
    </>
  )
}

export function AgencyBillingButton() {
  const { t, agencies, currentAgencyId } = useApp()
  const [open, setOpen] = useState(false)
  const status = billingStatus(agencies.find((a) => a.id === currentAgencyId))
  return (
    <>
      <Button variant="outline" onClick={() => setOpen(true)}>
        <Building2 aria-hidden="true" />
        {t.billingButton}
        {status !== 'verified' && (
          <span
            aria-hidden="true"
            className={cn('size-1.5 rounded-full', status === 'pending' ? 'bg-warning' : 'bg-destructive')}
          />
        )}
      </Button>
      {open && <AgencyBillingDialog onClose={() => setOpen(false)} />}
    </>
  )
}

function ReviewCard({ agency }: { agency: Agency }) {
  const { t, lang, agencyName, reviewAgencyBilling } = useApp()
  const [rejecting, setRejecting] = useState(false)
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const status = billingStatus(agency)
  const pending = agency.billingPending && !agency.billingPending.rejected ? agency.billingPending : undefined

  async function review(approve: boolean) {
    setBusy(true)
    const ok = await reviewAgencyBilling(agency.id, approve, approve ? undefined : note)
    setBusy(false)
    if (!ok) return
    toast.success(approve ? t.billingApprovedToast : t.billingRejectedToast, { description: agencyName(agency.id) })
    setRejecting(false)
    setNote('')
  }

  return (
    <li
      className={cn('flex flex-col gap-2 rounded-md border p-3', status === 'pending' && 'border-warning bg-warning/5')}
      data-testid={`billing-${agency.id}`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm font-semibold">
          {agencyName(agency.id)}
          <span className="ml-1.5 text-xs font-normal text-muted-foreground">{agency.nameEs}</span>
        </p>
        <BillingStatusChip status={status} />
      </div>

      {pending ? (
        <>
          <p className="text-[11px] text-muted-foreground">
            {t.billingSubmittedBy} {pending.byName} · {stamp(pending.at, lang)}
          </p>
          <BillingTable data={pending} highlight={agency.billing ? changedFields(agency.billing, pending) : []} />
          {!rejecting ? (
            <div className="flex flex-wrap gap-1.5">
              <Button size="xs" disabled={busy} onClick={() => review(true)}>
                <BadgeCheck aria-hidden="true" />
                {t.billingApprove}
              </Button>
              <Button size="xs" variant="ghost" className="text-destructive hover:bg-destructive/10" onClick={() => setRejecting(true)}>
                <Undo2 aria-hidden="true" />
                {t.billingReject}
              </Button>
            </div>
          ) : (
            <div className="flex flex-col gap-1.5">
              <Label htmlFor={`reject-${agency.id}`} className="text-xs">
                {t.billingRejectReason}
              </Label>
              <Textarea id={`reject-${agency.id}`} value={note} onChange={(e) => setNote(e.target.value)} className="min-h-14 text-sm" />
              <div className="flex gap-1.5">
                <Button size="xs" variant="destructive" disabled={busy || !note.trim()} onClick={() => review(false)}>
                  {t.billingReject}
                </Button>
                <Button size="xs" variant="ghost" onClick={() => setRejecting(false)}>
                  {t.cancel}
                </Button>
              </div>
            </div>
          )}
        </>
      ) : agency.billing ? (
        <>
          <BillingTable data={agency.billing} />
          <p className="text-[11px] text-muted-foreground">
            {t.billingVerifiedBy} {agency.billing.verifiedBy} · {stamp(agency.billing.verifiedAt, lang)}
          </p>
        </>
      ) : (
        agency.billingPending?.rejected?.note && (
          <p className="text-xs text-muted-foreground">
            {t.billingRejectedNote}: {agency.billingPending.rejected.note}
          </p>
        )
      )}
    </li>
  )
}

/** Operations: every agency's billing details; submissions waiting for a check come first. */
export function AgencyBillingReview() {
  const { t, agencies } = useApp()
  const order: Record<BillingStatus, number> = { pending: 0, rejected: 1, missing: 2, verified: 3 }
  const sorted = [...agencies].sort((a, b) => order[billingStatus(a)] - order[billingStatus(b)])
  return (
    <section className="flex flex-col gap-2">
      <h3 className="flex items-center gap-2 text-sm font-semibold">
        <Building2 className="size-4" aria-hidden="true" />
        {t.billingReviewTitle}
      </h3>
      <p className="text-xs text-muted-foreground">{t.billingReviewDesc}</p>
      {sorted.length === 0 ? (
        <p className="text-xs text-muted-foreground">{t.billingNone}</p>
      ) : (
        <ul className="grid gap-2 lg:grid-cols-2">
          {sorted.map((a) => (
            <ReviewCard key={a.id} agency={a} />
          ))}
        </ul>
      )}
    </section>
  )
}
