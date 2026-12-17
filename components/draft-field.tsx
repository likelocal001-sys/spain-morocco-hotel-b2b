'use client'

import { useCallback, useEffect, useRef, useState, type ComponentProps } from 'react'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'

/** Typing pauses this long before what was typed is saved. */
const SAVE_AFTER_MS = 800

/**
 * Free text saved while typing, but once per pause (and on leaving the field) instead of on every key: each
 * save sends the whole booking, and a save per key made other changes to it (from this screen or another)
 * clash with them.
 */
function useDraft(value: string, commit: (next: string) => void) {
  const [draft, setDraft] = useState(value)
  const latest = useRef(value)
  const dirty = useRef(false)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const commitRef = useRef(commit)
  commitRef.current = commit

  // Changes made elsewhere show up while nothing typed here is waiting to be saved.
  useEffect(() => {
    if (dirty.current) return
    latest.current = value
    setDraft(value)
  }, [value])

  const flush = useCallback(() => {
    clearTimeout(timer.current)
    if (!dirty.current) return
    dirty.current = false
    commitRef.current(latest.current)
  }, [])

  // Leaving the screen saves what was typed.
  useEffect(() => flush, [flush])

  const change = (next: string) => {
    latest.current = next
    dirty.current = true
    setDraft(next)
    clearTimeout(timer.current)
    timer.current = setTimeout(flush, SAVE_AFTER_MS)
  }
  return { draft, change, flush }
}

export function DraftTextarea({
  value,
  onCommit,
  ...props
}: Omit<ComponentProps<typeof Textarea>, 'value' | 'onChange' | 'onBlur'> & { value: string; onCommit: (next: string) => void }) {
  const { draft, change, flush } = useDraft(value, onCommit)
  return <Textarea {...props} value={draft} onChange={(e) => change(e.target.value)} onBlur={flush} />
}

export function DraftInput({
  value,
  onCommit,
  ...props
}: Omit<ComponentProps<typeof Input>, 'value' | 'onChange' | 'onBlur'> & { value: string; onCommit: (next: string) => void }) {
  const { draft, change, flush } = useDraft(value, onCommit)
  return <Input {...props} value={draft} onChange={(e) => change(e.target.value)} onBlur={flush} />
}
