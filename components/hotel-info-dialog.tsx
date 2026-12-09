'use client'

import { useState } from 'react'
import useSWR from 'swr'
import { Hotel as HotelIcon, MessageSquare, Send, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { HotelMapButton } from '@/components/hotel-map'
import { hotelMealLines } from '@/lib/hotel-terms'
import { cityLabel } from '@/lib/i18n'
import { useApp } from '@/lib/store'
import { createClient } from '@/lib/supabase/client'
import type { Hotel } from '@/lib/types'
import { cn } from '@/lib/utils'

export interface HotelComment {
  id: number
  hotel_id: string
  agency_id: string
  author_id: string
  author_name: string
  from_ops: boolean
  body: string
  created_at: string
}

/** Comments on one hotel. Row-level security returns only the agency's own thread to an agency. */
function useHotelComments(hotelId: string) {
  return useSWR(['hotel_comments', hotelId], async () => {
    const { data, error } = await createClient()
      .from('hotel_comments')
      .select('*')
      .eq('hotel_id', hotelId)
      .order('created_at', { ascending: true })
    if (error) throw error
    return (data ?? []) as HotelComment[]
  })
}

function Thread({
  hotelId,
  agencyId,
  comments,
  onChanged,
}: {
  hotelId: string
  agencyId: string
  comments: HotelComment[]
  onChanged: () => void
}) {
  const { t, lang, role, profile, agencyName } = useApp()
  const isOps = role !== 'client'
  const [body, setBody] = useState('')
  const [busy, setBusy] = useState(false)

  async function send() {
    const text = body.trim()
    if (!text) return
    setBusy(true)
    const { error } = await createClient().from('hotel_comments').insert({ hotel_id: hotelId, agency_id: agencyId, body: text })
    setBusy(false)
    if (error) return toast.error(t.saveFailed)
    setBody('')
    onChanged()
  }

  async function remove(id: number) {
    const { error } = await createClient().from('hotel_comments').delete().eq('id', id)
    if (error) return toast.error(t.saveFailed)
    onChanged()
  }

  const inputId = `hc-${hotelId}-${agencyId}`
  return (
    <div className="flex flex-col gap-2">
      {isOps && <p className="text-xs font-semibold">{agencyName(agencyId)}</p>}
      {comments.length === 0 ? (
        <p className="text-xs text-muted-foreground">{t.hotelCommentsEmpty}</p>
      ) : (
        <ul className="flex flex-col gap-1.5">
          {comments.map((c) => (
            <li
              key={c.id}
              className={cn('flex flex-col gap-0.5 rounded-md px-2.5 py-1.5 text-sm', c.from_ops ? 'ml-6 bg-primary/5' : 'mr-6 bg-muted')}
            >
              <span className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
                <span className="font-semibold text-foreground">{c.from_ops ? t.hotelCommentOps : agencyName(c.agency_id)}</span>
                {c.author_name && <span>· {c.author_name}</span>}
                <span className="font-mono">· {new Date(c.created_at).toLocaleString(lang === 'ko' ? 'ko-KR' : 'es-ES', { dateStyle: 'short', timeStyle: 'short' })}</span>
                {(isOps || c.author_id === profile.id) && (
                  <button
                    type="button"
                    onClick={() => remove(c.id)}
                    aria-label={t.hotelCommentDelete}
                    className="ml-auto rounded p-0.5 hover:bg-destructive/10 hover:text-destructive"
                  >
                    <Trash2 className="size-3" aria-hidden="true" />
                  </button>
                )}
              </span>
              <span className="whitespace-pre-wrap [overflow-wrap:anywhere]">{c.body}</span>
            </li>
          ))}
        </ul>
      )}
      <Label htmlFor={inputId} className="sr-only">
        {t.hotelCommentPlaceholder}
      </Label>
      <div className="flex items-end gap-2">
        <Textarea
          id={inputId}
          rows={2}
          maxLength={2000}
          value={body}
          placeholder={isOps ? t.hotelCommentReplyPh : t.hotelCommentPlaceholder}
          onChange={(e) => setBody(e.target.value)}
        />
        <Button type="button" size="sm" disabled={busy || !body.trim()} onClick={send}>
          <Send aria-hidden="true" />
          {t.hotelCommentSend}
        </Button>
      </div>
    </div>
  )
}

/**
 * Agency comments on a hotel: an agency writes and reads only its own thread; operations see every
 * agency's thread and can answer in it. Nobody else sees them (enforced by the database).
 */
export function HotelComments({ hotel, agencyId }: { hotel: Hotel; agencyId?: string }) {
  const { t, role, currentAgencyId } = useApp()
  const isOps = role !== 'client'
  const { data: comments = [], mutate, isLoading } = useHotelComments(hotel.id)
  const own = isOps ? agencyId : currentAgencyId
  const agencyIds = isOps ? [...new Set([...(own ? [own] : []), ...comments.map((c) => c.agency_id)])] : own ? [own] : []

  return (
    <section className="flex flex-col gap-3 rounded-lg border p-3">
      <h3 className="flex items-center gap-1.5 text-sm font-semibold">
        <MessageSquare className="size-4" aria-hidden="true" />
        {t.hotelCommentsTitle}
        <span className="text-xs font-normal text-muted-foreground">· {isOps ? t.hotelCommentsOpsNote : t.hotelCommentsAgencyNote}</span>
      </h3>
      {isLoading ? (
        <p className="text-xs text-muted-foreground">…</p>
      ) : agencyIds.length === 0 ? (
        <p className="text-xs text-muted-foreground">{t.hotelCommentsEmpty}</p>
      ) : (
        agencyIds.map((id) => (
          <Thread
            key={id}
            hotelId={hotel.id}
            agencyId={id}
            comments={comments.filter((c) => c.agency_id === id)}
            onChanged={() => mutate()}
          />
        ))
      )}
    </section>
  )
}

/** What the agency and operations need to know about a hotel, and the agency's comments on it. */
export function HotelInfoDialog({ hotel, agencyId, onClose }: { hotel: Hotel; agencyId?: string; onClose: () => void }) {
  const { t, lang } = useApp()
  const meals = hotelMealLines(hotel, t, lang)
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <HotelIcon className="size-5" aria-hidden="true" />
            {hotel.nameEs}
            <span className="text-sm font-normal text-muted-foreground">
              {hotel.stars}★ · {cityLabel(hotel.city, lang)}
            </span>
          </DialogTitle>
          <DialogDescription className="sr-only">{t.hotelCommentsTitle}</DialogDescription>
        </DialogHeader>
        <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
          {hotel.address && (
            <>
              <dt className="text-muted-foreground">{t.addressShort}</dt>
              <dd className="flex items-center gap-1">
                {hotel.address}
                <HotelMapButton hotel={hotel} compact />
              </dd>
            </>
          )}
          {hotel.phone && (
            <>
              <dt className="text-muted-foreground">{t.phoneShort}</dt>
              <dd className="font-mono">{hotel.phone}</dd>
            </>
          )}
          {meals.length > 0 && (
            <>
              <dt className="text-muted-foreground">{t.hotelMeals}</dt>
              <dd>
                {meals.map((m) => (
                  <span key={m} className="block">
                    {m}
                  </span>
                ))}
              </dd>
            </>
          )}
        </dl>
        <HotelComments hotel={hotel} agencyId={agencyId} />
      </DialogContent>
    </Dialog>
  )
}
