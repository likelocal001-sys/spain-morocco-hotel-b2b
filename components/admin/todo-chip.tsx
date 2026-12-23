'use client'

import { useMemo, useState } from 'react'
import { ListTodo } from 'lucide-react'
import { useApp } from '@/lib/store'
import { buildTodos, todoLevel, todoTextKey } from '@/lib/todo'
import type { Reservation } from '@/lib/types'
import { cn } from '@/lib/utils'

/** One chip for everything left on a group, opened into who has what to do. */
export function TodoChip({ reservation: r }: { reservation: Reservation }) {
  const { t, hotelById } = useApp()
  const [open, setOpen] = useState(false)
  const now = useMemo(() => new Date(), [r])
  const todos = useMemo(() => buildTodos([r], hotelById, now), [r, hotelById, now])
  if (!todos.length) return null
  const late = todos.filter((x) => todoLevel(x, now) === 'overdue').length
  const byOwner = new Map<string, { name: string; items: string[]; late: number }>()
  for (const x of todos) {
    const id = x.owner?.id ?? ''
    const entry = byOwner.get(id) ?? { name: x.owner?.name ?? t.todo.nobody, items: [], late: 0 }
    const title = t.todo.k[todoTextKey(x)][0]
    entry.items.push(x.hotel ? `${title} (${x.hotel.nameEs})` : title)
    if (todoLevel(x, now) === 'overdue') entry.late++
    byOwner.set(id, entry)
  }
  return (
    <div className="mt-1 flex flex-col gap-1">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className={cn(
          'flex w-fit items-center gap-1 rounded-sm px-2 py-0.5 text-[11px] font-bold',
          late ? 'bg-destructive text-white' : 'bg-warning text-warning-foreground',
        )}
      >
        <ListTodo className="size-3" aria-hidden="true" />
        {t.todo.chip(todos.length)}
        {late > 0 && ` · ${t.todo.chipLate(late)}`}
      </button>
      {open && (
        <ul className="flex flex-col gap-0.5 rounded-sm border bg-background p-1.5 text-[11px]">
          {[...byOwner.values()].map((o) => (
            <li key={o.name}>
              <b className={cn(o.late > 0 && 'text-destructive')}>{o.name}</b> · {o.items.join(' · ')}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
