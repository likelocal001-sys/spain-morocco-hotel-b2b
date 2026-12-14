'use client'

import { useState } from 'react'
import { billingStatus } from '@/lib/agency-billing'
import { AttendanceTab } from './attendance-tab'
import { UrgentBanner, useUrgentItems, useUrgentWatcher, type UrgentFocus } from './urgent-alerts'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { useApp } from '@/lib/store'
import { BillingTab } from './billing-tab'
import { HotelsTab } from './hotels-tab'
import { MembersTab } from './members-tab'
import { PipelineTab } from './pipeline-tab'
import { SpecialDatesTab, useSpecialDatesAutoCollect } from './special-dates'
import { InquiriesTab } from './inquiries-tab'

export function AdminBackoffice() {
  const { t, members, role, agencies } = useApp()
  const isManager = role === 'admin'
  // New members waiting for an agency, and agencies' company details waiting for a check.
  const pendingCount =
    members.filter((m) => m.role === 'client' && !m.agencyId).length +
    agencies.filter((a) => billingStatus(a) === 'pending').length
  const [tab, setTab] = useState('pipeline')
  const [focus, setFocus] = useState<{ kind: UrgentFocus; nonce: number } | null>(null)
  const urgent = useUrgentItems()
  const open = (kind: UrgentFocus) => {
    setTab('pipeline')
    setFocus({ kind, nonce: Date.now() })
  }
  useUrgentWatcher(open)
  useSpecialDatesAutoCollect()
  return (
    <div className="flex flex-col gap-5">
      <div>
        <p className="text-xs tracking-wide text-muted-foreground uppercase">Morocco–Spain DMC Operations</p>
        <h1 className="mt-1 font-serif text-3xl font-bold text-balance">{t.adminTitle}</h1>
        <p className="mt-1 text-sm text-muted-foreground text-pretty">{t.adminSubtitle}</p>
      </div>
      <UrgentBanner onOpen={open} />
      <Tabs value={tab} onValueChange={(v) => setTab(String(v))} className="gap-6">
        <TabsList variant="line" className="h-10! w-full justify-start gap-4 overflow-x-auto border-b">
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
          <TabsTrigger value="special" className="flex-none px-0.5">
            {t.tabSpecialDates}
          </TabsTrigger>
          <TabsTrigger value="attendance" className="flex-none px-0.5">
            {t.tabAttendance}
          </TabsTrigger>
        </TabsList>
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
        <TabsContent value="special">
          <SpecialDatesTab />
        </TabsContent>
        <TabsContent value="attendance">
          <AttendanceTab />
        </TabsContent>
      </Tabs>
    </div>
  )
}
