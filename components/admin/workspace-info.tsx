'use client'

// The booking's details that used to crowd the pipeline row: shown once, at the top of the workspace.
import { useState } from 'react'
import { FileSpreadsheet } from 'lucide-react'
import { AgencyContactControl } from '@/components/agency-contact'
import { ProofStatusChip } from '@/components/client-proof'
import { DepartureBadge } from '@/components/departure-badge'
import { DepartureCheckChip } from '@/components/departure-check'
import { useOrderSheetViewer } from '@/components/order-sheet-viewer'
import { SpecialRequestsSummary } from '@/components/special-requests-summary'
import { ScheduleButton, SchedulePanel } from '@/components/transport'
import { useAttachmentDownload } from '@/hooks/use-attachment-download'
import { useApp } from '@/lib/store'
import type { Reservation } from '@/lib/types'
import { StayOwnersLine } from './assignee'
import { SpecialDateChip } from './special-dates'

const NO_PEOPLE: never[] = []
const noop = () => {}

export function WorkspaceInfo({ reservation: r }: { reservation: Reservation }) {
  const { t } = useApp()
  const download = useAttachmentDownload()
  const orderSheet = useOrderSheetViewer()
  const [schedule, setSchedule] = useState(false)
  return (
    <div aria-label={t.workspaceInfo} className="flex flex-col gap-1.5 rounded-lg border px-3 py-2">
      {orderSheet.dialog}
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 [&>*]:mt-0!">
        <DepartureBadge reservation={r} />
        <DepartureCheckChip reservation={r} />
        <SpecialDateChip reservation={r} />
        <ProofStatusChip reservation={r} onClick={noop} />
        <AgencyContactControl reservation={r} people={NO_PEOPLE} />
        {r.orderFile && (
          <button
            type="button"
            onClick={() => orderSheet.show(r)}
            title={r.orderFile.name}
            className="inline-flex w-fit items-center gap-1 rounded-sm border border-brand/40 bg-brand/5 px-1.5 py-0.5 text-[11px] font-semibold text-brand hover:bg-brand/10"
          >
            <FileSpreadsheet className="size-3 shrink-0" aria-hidden="true" />
            {t.orderFileBtn}
            {r.orderSheet && <span className="font-mono font-normal">· {t.importSheet} {r.orderSheet}</span>}
          </button>
        )}
        {r.roomingList && (
          <button
            type="button"
            onClick={() => r.roomingList && download(r.roomingList)}
            className="inline-flex items-center gap-1 text-[11px] text-brand hover:underline"
          >
            <FileSpreadsheet className="size-3 shrink-0" aria-hidden="true" />
            {r.roomingList.name}
          </button>
        )}
        <ScheduleButton reservation={r} open={schedule} onToggle={() => setSchedule((v) => !v)} />
      </div>
      <StayOwnersLine reservation={r} />
      <SpecialRequestsSummary reservation={r} />
      {schedule && <SchedulePanel reservation={r} />}
    </div>
  )
}
