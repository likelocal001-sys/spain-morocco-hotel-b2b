'use client'

import { useEffect, useMemo, useState } from 'react'
import { AlertTriangle, ListTodo } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { cityLabel } from '@/lib/i18n'
import { buildRoomUpdate } from '@/lib/room-change'
import { roomsShort, ruleDrift } from '@/lib/room-rule'
import { useApp } from '@/lib/store'
import { buildTodos, staffLoads, todoLevel, todoTextKey, todosOf, type Todo, type TodoLevel } from '@/lib/todo'
import type { Reservation, RoomSource } from '@/lib/types'
import { cn } from '@/lib/utils'
import { CancelRequestDialog } from './cancel-request-dialog'
import { ConfirmDialog } from './confirm-dialog'
import { NegotiationWorkspace } from './negotiation-workspace'
import { RoomChangeDialog } from './room-change-dialog'
import { SpanishEmailDialog } from './spanish-email-dialog'

/** Every task, refreshed every minute so "today" turns into "overdue" on its own. */
export function useTodos() {
  const { reservations, hotelById } = useApp()
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 60_000)
    return () => clearInterval(id)
  }, [])
  const todos = useMemo(() => buildTodos(reservations, hotelById, now), [reservations, hotelById, now])
  return { todos, now }
}

/** The tasks of the person signed in (the manager also gets those with nobody on them). */
export function useMyTodos() {
  const { profile } = useApp()
  const { todos, now } = useTodos()
  const mine = useMemo(() => todosOf(todos, profile), [todos, profile])
  return { mine, overdue: mine.filter((x) => todoLevel(x, now) === 'overdue').length, now }
}

type Filter = 'all' | TodoLevel | 'hotel' | 'group'
const LEVELS: TodoLevel[] = ['overdue', 'today', 'later']

export function TodoTab() {
  const { t, role, profile, members } = useApp()
  const { todos, now } = useTodos()
  const isManager = role === 'admin'
  // The manager can look at one person's list ('' = the tasks nobody is on); null = my own.
  const [viewing, setViewing] = useState<string | null>(null)
  const [filter, setFilter] = useState<Filter>('all')
  const [workspaceId, setWorkspaceId] = useState<string | null>(null)
  const [roomChangeId, setRoomChangeId] = useState<string | null>(null)
  const [cancelReqId, setCancelReqId] = useState<string | null>(null)
  const [confirming, setConfirming] = useState<Reservation | null>(null)
  const [emailing, setEmailing] = useState<Reservation | null>(null)

  const loads = useMemo(() => {
    const byId = new Map(staffLoads(todos, now).map((l) => [l.owner?.id ?? '', l]))
    // Everyone on the team is listed, those with nothing left too.
    for (const m of members.filter((m) => m.role !== 'client'))
      if (!byId.has(m.id)) byId.set(m.id, { owner: { id: m.id, name: m.fullName || m.email }, total: 0, overdue: 0, today: 0 })
    return [...byId.values()].sort((a, b) => b.overdue - a.overdue || b.total - a.total)
  }, [todos, now, members])

  const list =
    viewing === null ? todosOf(todos, profile) : todos.filter((x) => (viewing === '' ? !x.owner : x.owner?.id === viewing))
  const viewedName = viewing ? loads.find((l) => l.owner?.id === viewing)?.owner?.name ?? '' : ''
  const counts = {
    all: list.length,
    overdue: list.filter((x) => todoLevel(x, now) === 'overdue').length,
    today: list.filter((x) => todoLevel(x, now) === 'today').length,
    later: list.filter((x) => todoLevel(x, now) === 'later').length,
    hotel: list.filter((x) => x.scope === 'hotel').length,
    group: list.filter((x) => x.scope === 'group').length,
  }
  const shown = list.filter((x) => (filter === 'all' ? true : filter === 'hotel' || filter === 'group' ? x.scope === filter : todoLevel(x, now) === filter))
  const lateLoads = loads.filter((l) => l.overdue > 0)
  const lateTotal = lateLoads.reduce((n, l) => n + l.overdue, 0)

  return (
    <section aria-labelledby="todo-title" className="flex flex-col gap-4">
      {isManager && lateTotal > 0 && (
        <div role="alert" className="flex items-start gap-2 rounded-md border-2 border-destructive bg-destructive px-4 py-2.5 text-sm font-semibold text-white">
          <AlertTriangle className="mt-0.5 size-4 shrink-0 animate-pulse motion-reduce:animate-none" aria-hidden="true" />
          {t.todo.alarm(lateTotal, lateLoads.map((l) => `${l.owner?.name ?? t.todo.nobody} ${l.overdue}`).join(' · '))}
        </div>
      )}

      {isManager && (
        <div className="overflow-x-auto rounded-lg border bg-card">
          <table aria-label={t.todo.board} className="w-full text-sm">
            <thead>
              <tr className="border-b text-left text-xs text-muted-foreground">
                <th className="px-3 py-2 font-medium">{t.todo.boardWho}</th>
                <th className="px-3 py-2 font-medium">{t.todo.boardLeft}</th>
                <th className="px-3 py-2 font-medium">{t.todo.overdue}</th>
                <th className="px-3 py-2 font-medium">{t.todo.today}</th>
                <th className="px-3 py-2 font-medium">{t.todo.boardOldest}</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {loads.map((l) => {
                const id = l.owner?.id ?? ''
                return (
                  <tr key={id || 'nobody'} className={cn('border-b last:border-0', viewing === id && 'bg-secondary')}>
                    <td className={cn('px-3 py-2 font-semibold', !l.owner && 'text-destructive')}>{l.owner?.name ?? t.todo.nobody}</td>
                    <td className="px-3 py-2 font-mono">{l.total}</td>
                    <td className="px-3 py-2">
                      <span className={cn('rounded-sm px-1.5 font-mono font-bold', l.overdue ? 'bg-destructive text-white' : 'bg-success/15 text-success')}>{l.overdue}</span>
                    </td>
                    <td className="px-3 py-2">
                      <span className="rounded-sm bg-warning/25 px-1.5 font-mono font-bold text-warning-foreground">{l.today}</span>
                    </td>
                    <td className="px-3 py-2 text-xs">{l.oldest && `${l.oldest.r.groupName} · ${where(l.oldest, t)} · ${t.todo.k[todoTextKey(l.oldest)][0]}`}</td>
                    <td className="px-3 py-2 text-right">
                      {l.total > 0 && (
                        <Button size="xs" variant="outline" onClick={() => { setViewing(id); setFilter('all') }}>
                          {t.todo.boardView}
                        </Button>
                      )}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}

      <div className="rounded-lg border bg-card p-4">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h2 id="todo-title" className="flex items-center gap-2 text-lg font-bold">
            <ListTodo className="size-5" aria-hidden="true" />
            {viewing === null ? t.todo.title(list.length) : viewing === '' ? t.todo.titleNobody(list.length) : t.todo.titleOf(viewedName, list.length)}
          </h2>
          {viewing !== null ? (
            <Button size="sm" variant="ghost" onClick={() => setViewing(null)}>
              {t.todo.mine}
            </Button>
          ) : (
            <span className="text-xs text-muted-foreground">{t.todo.goal}</span>
          )}
        </div>
        <div role="group" aria-label={t.todo.all} className="mb-3 flex flex-wrap gap-1.5">
          {(['all', 'overdue', 'today', 'later', 'hotel', 'group'] as Filter[]).map((f) => (
            <button
              key={f}
              type="button"
              aria-pressed={filter === f}
              onClick={() => setFilter(f)}
              className={cn(
                'rounded-full border px-3 py-1 text-xs font-semibold',
                filter === f ? 'border-foreground bg-foreground text-background' : 'bg-background',
                filter !== f && f === 'overdue' && counts.overdue > 0 && 'border-destructive/50 text-destructive',
                filter !== f && f === 'today' && counts.today > 0 && 'border-warning text-warning-foreground',
              )}
            >
              {t.todo[f]} <span className="font-mono">{counts[f]}</span>
            </button>
          ))}
        </div>

        {!shown.length && <p className="py-6 text-center text-sm text-muted-foreground">{t.todo.empty}</p>}
        {LEVELS.map((level) => {
          const rows = shown.filter((x) => todoLevel(x, now) === level)
          if (!rows.length) return null
          return (
            <div key={level} className="mb-3">
              <h3 className="mb-1.5 flex items-center gap-1.5 text-xs font-bold">
                <span className={cn('size-2 rounded-full', level === 'overdue' ? 'bg-destructive' : level === 'today' ? 'bg-warning' : 'bg-muted-foreground/40')} aria-hidden="true" />
                {t.todo[level]} {rows.length}
              </h3>
              <ul aria-label={t.todo[level]} className="flex flex-col gap-1.5">
                {rows.map((x) => (
                  <TodoRow
                    key={x.key}
                    todo={x}
                    level={level}
                    now={now}
                    showOwner={viewing === null && isManager}
                    onOpen={() => {
                      if (x.kind === 'roomRequest' || x.kind === 'roomReply') setRoomChangeId(x.r.id)
                      else if (x.kind === 'cancelRequest') setCancelReqId(x.r.id)
                      else setWorkspaceId(x.r.id)
                    }}
                  />
                ))}
              </ul>
            </div>
          )
        })}
        <p className="mt-2 border-t border-dashed pt-2 text-[11px] text-muted-foreground">{t.todo.rule}</p>
      </div>

      {workspaceId && (
        <NegotiationWorkspace
          reservationId={workspaceId}
          onClose={() => setWorkspaceId(null)}
          onConfirm={(r) => {
            setWorkspaceId(null)
            setConfirming(r)
          }}
          onEmail={(r) => {
            setWorkspaceId(null)
            setEmailing(r)
          }}
        />
      )}
      {confirming && <ConfirmDialog reservation={confirming} onClose={() => setConfirming(null)} />}
      {emailing && <SpanishEmailDialog reservation={emailing} onClose={() => setEmailing(null)} />}
      {roomChangeId && <RoomChangeDialog reservationId={roomChangeId} onClose={() => setRoomChangeId(null)} />}
      {cancelReqId && (
        <CancelRequestDialog
          reservationId={cancelReqId}
          onClose={() => setCancelReqId(null)}
          onOpenConfirmed={(target) => {
            setCancelReqId(null)
            setConfirming(target)
          }}
        />
      )}
    </section>
  )
}

type T = ReturnType<typeof useApp>['t']

function where(x: Todo, t: T) {
  return x.scope === 'hotel' && x.hotel ? x.hotel.nameEs : t.todo.wholeTrip
}

function TodoRow({ todo: x, level, now, showOwner, onOpen }: { todo: Todo; level: TodoLevel; now: Date; showOwner: boolean; onOpen: () => void }) {
  const { t, lang, updateReservation } = useApp()
  const [title, hint, action] = t.todo.k[todoTextKey(x)]
  const hours = Math.floor((now.getTime() - x.due.getTime()) / 3_600_000)
  const due = x.due.toLocaleString(lang === 'ko' ? 'ko-KR' : 'es-ES', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })
  const reopen = () => {
    const drift = ruleDrift(x.r)
    if (!drift) return
    updateReservation(
      x.r.id,
      buildRoomUpdate(
        x.r,
        { rooms: drift.target, pax: drift.version.pax ?? x.r.pax, tc: drift.version.tc ?? x.r.tc, source: drift.version.source as RoomSource, fileName: drift.version.fileName },
        'ops',
      ),
    )
    toast.success(t.ruleDriftReopened, { description: x.r.groupName })
  }
  return (
    <li
      className={cn(
        'grid grid-cols-1 items-center gap-x-3 gap-y-1 rounded-md border border-l-[5px] bg-background px-3 py-2 sm:grid-cols-[150px_190px_1fr_120px_auto]',
        level === 'overdue' ? 'border-l-destructive bg-destructive/[0.05]' : level === 'today' ? 'border-l-warning bg-warning/[0.06]' : 'border-l-muted-foreground/30',
      )}
    >
      <div className="min-w-0">
        <p className="truncate text-sm font-bold">{x.r.groupName}</p>
        <p className="font-mono text-[11px] text-muted-foreground">
          {x.r.id} · D-{Math.max(0, Math.ceil((new Date(`${x.r.checkIn}T00:00:00`).getTime() - now.getTime()) / 86_400_000))}
        </p>
      </div>
      <div className="min-w-0 text-xs">
        <span className={cn('mr-1 rounded-sm px-1 py-px text-[10px] font-bold', x.scope === 'hotel' ? 'bg-success/15 text-success' : 'bg-brand/10 text-brand')}>
          {x.scope === 'hotel' ? t.todo.scopeHotel : t.todo.scopeGroup}
        </span>
        {x.scope === 'hotel' && x.stay ? cityLabel(x.stay.city, lang) : t.todo.wholeTrip}
        {x.hotel && <p className="truncate font-semibold">{x.hotel.nameEs}</p>}
        {showOwner && <p className="text-[11px] text-muted-foreground">{x.owner?.name ?? t.todo.nobody}</p>}
      </div>
      <div className="min-w-0">
        <p className="text-sm font-semibold">
          {title}
          {x.count != null && x.count > 0 && ` ${x.count}`}
          {x.from && x.to && <span className="ml-1 font-mono">· {roomsShort(x.from)} → {roomsShort(x.to)}</span>}
        </p>
        <p className="text-xs text-muted-foreground">{hint}</p>
      </div>
      <p className={cn('font-mono text-xs', level === 'overdue' ? 'font-bold text-destructive' : level === 'today' ? 'font-bold text-warning-foreground' : 'text-muted-foreground')}>
        {due}
        {level === 'overdue' && <span className="block">{t.todo.late(hours)}</span>}
      </p>
      <Button
        size="sm"
        variant={level === 'later' ? 'outline' : 'destructive'}
        className="justify-self-start sm:justify-self-end"
        onClick={x.kind === 'ruleDrift' ? reopen : onOpen}
      >
        {action}
      </Button>
    </li>
  )
}
