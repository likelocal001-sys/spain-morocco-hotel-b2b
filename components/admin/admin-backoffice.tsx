'use client'

import { useEffect, useState } from 'react'
import { Eye, Landmark, X } from 'lucide-react'
import { useLedger } from '@/lib/use-ledger'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { setPreviewReadOnly } from '@/lib/preview-guard'
import { billingStatus } from '@/lib/agency-billing'
import { AttendanceTab } from './attendance-tab'
import { AttendanceReminder } from './attendance-reminder'
import { AgencyDecisionPopup, OPEN_FINANCE_EVENT } from './agency-decision-popup'
import { RoomChangeGate } from './room-change-gate'
import { ReleaseTermsBanner } from './release-terms-banner'
import { UrgentBanner, useUrgentItems, useUrgentWatcher, type UrgentFocus } from './urgent-alerts'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { showPreviewBlocked, useApp, ViewAsProvider } from '@/lib/store'
import { BillingTab } from './billing-tab'
import { HotelsTab } from './hotels-tab'
import { MembersTab } from './members-tab'
import { LedgerTab } from '@/components/finance/ledger-tab'
import { PipelineTab } from './pipeline-tab'
import { SpecialDatesTab, useSpecialDatesAutoCollect } from './special-dates'
import { InquiriesTab } from './inquiries-tab'
import { TodoTab, useMyTodos } from './todo-tab'
import { PerformanceTab } from './performance-tab'

const NONE = 'none'
const TAB_KEY = 'ops-tab'

/** Managers can look at the back office as one of their staff sees it (read only). */
export function AdminBackoffice() {
  const { t, members, role, profile } = useApp()
  const [viewAs, setViewAs] = useState<string | null>(null)
  useSpecialDatesAutoCollect()
  // Never leave the read-only switch on after the preview is gone.
  useEffect(() => () => setPreviewReadOnly(false), [])
  const staff = role === 'admin' ? members.filter((m) => m.role === 'staff' && m.id !== profile.id) : []
  const viewed = staff.find((m) => m.id === viewAs)
  const choose = (id: string | null) => {
    // Turned on before the preview renders, so nothing it does on mount can save.
    setPreviewReadOnly(Boolean(id), () => showPreviewBlocked(t.previewBlocked))
    setViewAs(id)
  }
  const items = [{ value: NONE, label: t.previewNone }, ...staff.map((m) => ({
      value: m.id,
      // Some names repeat (old and new accounts of one person): the email tells them apart.
      label: m.fullName ? `${m.fullName} · ${m.email}` : m.email,
    }))]

  return (
    <div className="flex flex-col gap-4">
      {/* Staff themselves (never the manager's preview of them) are asked to clock in and out. */}
      {role === 'staff' && <AttendanceReminder />}
      {staff.length > 0 && !viewed && (
        <div className="flex flex-wrap items-center justify-end gap-2 text-sm">
          <Eye className="size-4 text-muted-foreground" aria-hidden="true" />
          <span className="text-muted-foreground">{t.previewAs}</span>
          <Select items={items} value={NONE} onValueChange={(v) => v && v !== NONE && choose(v as string)}>
            <SelectTrigger aria-label={t.previewAs} className="h-8 w-72 max-w-full text-xs">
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
      )}
      {viewed ? (
        <>
          <div
            role="status"
            className="sticky top-2 z-30 flex flex-wrap items-center gap-3 rounded-md border border-warning bg-warning/15 px-3 py-2 text-sm"
          >
            <Eye className="size-4 shrink-0" aria-hidden="true" />
            <p className="min-w-0 flex-1">
              <strong>{t.previewBanner(viewed.fullName || viewed.email)}</strong>
              <span className="ml-1 text-muted-foreground">{t.previewBannerNote}</span>
            </p>
            <Button size="sm" variant="outline" onClick={() => choose(null)}>
              <X className="size-4" aria-hidden="true" />
              {t.previewExit}
            </Button>
          </div>
          <ViewAsProvider key={viewed.id} staff={viewed}>
            <Backoffice />
          </ViewAsProvider>
        </>
      ) : (
        <Backoffice />
      )}
    </div>
  )
}

function Backoffice() {
  const { t, members, role, agencies } = useApp()
  const isManager = role === 'admin'
  // New members waiting for an agency, and agencies' company details waiting for a check.
  const pendingCount =
    members.filter((m) => m.role === 'client' && !m.agencyId).length +
    agencies.filter((a) => billingStatus(a) === 'pending').length
  // Each sign-in starts on the person's own task list; a reload keeps the tab in use.
  const [tab, setTabState] = useState('todo')
  const setTab = (next: string) => {
    setTabState(next)
    try {
      sessionStorage.setItem(TAB_KEY, next)
    } catch {}
  }
  useEffect(() => {
    try {
      const saved = sessionStorage.getItem(TAB_KEY)
      if (saved) setTabState(saved)
    } catch {}
  }, [])
  const myTodos = useMyTodos()
  const [focus, setFocus] = useState<{ kind: UrgentFocus; nonce: number } | null>(null)
  const urgent = useUrgentItems()
  const open = (kind: UrgentFocus) => {
    setTab('pipeline')
    setFocus({ kind, nonce: Date.now() })
  }
  useUrgentWatcher(open)
  // Ledger items waiting for operations: a problem raised by an agency.
  const { entries: ledger } = useLedger()
  const ledgerTodo = ledger.filter((e) => e.kind === 'charge' && e.status === 'disputed').length
  const openLedger = () => {
    setTab('ledger')
    requestAnimationFrame(() => document.getElementById('admin-tabs')?.scrollIntoView({ behavior: 'smooth', block: 'start' }))
  }
  useEffect(() => {
    const show = () => setTab('ledger')
    window.addEventListener(OPEN_FINANCE_EVENT, show)
    return () => window.removeEventListener(OPEN_FINANCE_EVENT, show)
  }, [])
  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-xs tracking-wide text-muted-foreground uppercase">Morocco–Spain DMC Operations</p>
          <h1 className="mt-1 font-serif text-3xl font-bold text-balance">{t.adminTitle}</h1>
          <p className="mt-1 text-sm text-muted-foreground text-pretty">{t.adminSubtitle}</p>
        </div>
        <button
          type="button"
          onClick={openLedger}
          aria-pressed={tab === 'ledger'}
          className={cn(
            'flex items-center gap-3 rounded-lg border-2 px-5 py-3 text-left shadow-md transition-colors',
            ledgerTodo ? 'border-destructive bg-destructive text-white hover:bg-destructive/90' : 'border-primary bg-primary text-primary-foreground hover:bg-primary/90',
          )}
        >
          <Landmark className={cn('size-7 shrink-0', ledgerTodo && 'animate-pulse motion-reduce:animate-none')} aria-hidden="true" />
          <span className="flex flex-col leading-tight">
            <span className="text-lg font-bold">
              {t.fin.bigButton}
              {ledgerTodo > 0 && <span className="ml-2 rounded-full bg-white px-2 text-sm font-bold text-destructive">{ledgerTodo}</span>}
            </span>
            <span className="text-xs opacity-90">{t.fin.bigButtonHint(ledgerTodo)}</span>
          </span>
        </button>
      </div>
      <UrgentBanner onOpen={open} />
      <RoomChangeGate quietCorner={tab === 'todo'} />
      <ReleaseTermsBanner />
      {/* Bottom right: the lowered urgent warning (room-change-gate portals into it), then the agency's news. */}
      <div
        id="ops-corner"
        className="pointer-events-none fixed right-4 bottom-4 left-4 z-40 flex flex-col items-end gap-2 sm:left-auto sm:w-[400px] [&>*]:pointer-events-auto"
      >
        <AgencyDecisionPopup stacked />
      </div>
      <Tabs id="admin-tabs" value={tab} onValueChange={(v) => setTab(String(v))} className="scroll-mt-20 gap-6">
        <TabsList variant="line" className="h-10! w-full justify-start gap-3 overflow-x-auto border-b">
          <TabsTrigger value="todo" className="flex-none px-0.5 font-bold">
            {t.tabTodo}
            {myTodos.mine.length > 0 && (
              <span
                className={cn(
                  'rounded-sm px-1.5 font-mono text-[11px] font-bold',
                  myTodos.overdue ? 'animate-pulse bg-destructive text-white motion-reduce:animate-none' : 'bg-warning text-warning-foreground',
                )}
              >
                {myTodos.mine.length}
              </span>
            )}
          </TabsTrigger>
          <TabsTrigger value="pipeline" className="flex-none px-0.5">
            {t.tabPipeline}
            {urgent.total > 0 && (
              <span className="animate-pulse rounded-sm bg-destructive px-1.5 font-mono text-[11px] font-bold text-white motion-reduce:animate-none">
                {urgent.total}
              </span>
            )}
          </TabsTrigger>
          <TabsTrigger value="inquiries" className="flex-none px-0.5">
            {t.tabInquiries}
          </TabsTrigger>
          <TabsTrigger value="hotels" className="flex-none px-0.5">
            {t.tabHotels}
          </TabsTrigger>
          {isManager && (
            <TabsTrigger value="billing" className="flex-none px-0.5">
              {t.tabBilling}
            </TabsTrigger>
          )}
          {isManager && (
            <TabsTrigger value="members" className="flex-none px-0.5">
              {t.tabMembers}
              {pendingCount > 0 && (
                <span className="rounded-sm bg-warning px-1 font-mono text-[10px] font-semibold text-warning-foreground">
                  {pendingCount}
                </span>
              )}
            </TabsTrigger>
          )}
          <TabsTrigger value="ledger" className="flex-none px-0.5 font-bold">
            <Landmark className="size-4" aria-hidden="true" />
            {t.fin.tab}
            {ledgerTodo > 0 && (
              <span className="animate-pulse rounded-sm bg-destructive px-1.5 font-mono text-[11px] font-bold text-white motion-reduce:animate-none">{ledgerTodo}</span>
            )}
          </TabsTrigger>
          <TabsTrigger value="special" className="flex-none px-0.5">
            {t.tabSpecialDates}
          </TabsTrigger>
          <TabsTrigger value="attendance" className="flex-none px-0.5">
            {t.tabAttendance}
          </TabsTrigger>
          {isManager && (
            <TabsTrigger value="performance" className="flex-none px-0.5">
              {t.tabPerformance}
            </TabsTrigger>
          )}
        </TabsList>
        <TabsContent value="todo">
          <TodoTab />
        </TabsContent>
        <TabsContent value="pipeline">
          <PipelineTab focus={focus} />
        </TabsContent>
        <TabsContent value="inquiries">
          <InquiriesTab />
        </TabsContent>
        <TabsContent value="hotels">
          <HotelsTab />
        </TabsContent>
        {isManager && (
          <TabsContent value="billing">
            <BillingTab />
          </TabsContent>
        )}
        {isManager && (
          <TabsContent value="members">
            <MembersTab />
          </TabsContent>
        )}
        <TabsContent value="ledger">
          <LedgerTab />
        </TabsContent>
        <TabsContent value="special">
          <SpecialDatesTab />
        </TabsContent>
        <TabsContent value="attendance">
          <AttendanceTab />
        </TabsContent>
        {isManager && (
          <TabsContent value="performance">
            <PerformanceTab />
          </TabsContent>
        )}
      </Tabs>
    </div>
  )
}
