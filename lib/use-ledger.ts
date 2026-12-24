'use client'

import { useCallback, useMemo } from 'react'
import useSWR from 'swr'
import { toast } from 'sonner'
import { hotelBalances, ledgerFromRow, type LedgerEntry } from '@/lib/ledger'
import { guardedFetch } from '@/lib/preview-guard'
import { useApp } from '@/lib/store'
import { createClient } from '@/lib/supabase/client'
import type { AttachedFile } from '@/lib/types'

const supabase = () => createClient()

/** Asks the server to send the proforma emails waiting in the queue (nothing happens until mail is set up). */
async function sendProformaMails() {
  try {
    await guardedFetch('/api/ledger/proforma-mail', { method: 'POST' })
  } catch {
    // The next final OK or the daily run sends it.
  }
}

async function fetchLedger(): Promise<LedgerEntry[]> {
  const { data, error } = await supabase().from('hotel_ledger').select('*').order('id', { ascending: false })
  if (error) throw error
  return (data ?? []).map(ledgerFromRow)
}

/** Who may see the hotel ledger: operations, and an agency's finance members. */
export function useCanSeeLedger() {
  const { role, profile } = useApp()
  return role !== 'client' || Boolean(profile.finance)
}

/** The hotel ledger the user may see (operations: all; an agency's finance members: their agency) and its actions. */
export function useLedger() {
  const { t, notifications, markNotificationsRead } = useApp()
  const allowed = useCanSeeLedger()
  const { data: entries = [], mutate, isLoading } = useSWR(allowed ? 'hotel-ledger' : null, fetchLedger, {
    refreshInterval: 60_000,
    refreshWhenHidden: true,
  })
  const balances = useMemo(() => hotelBalances(entries), [entries])

  const call = useCallback(
    async (fn: string, args: Record<string, unknown>, done?: string) => {
      const { error } = await supabase().rpc(fn, args)
      if (error) {
        const m = error.message ?? ''
        const known: [RegExp, string][] = [
          [/not enough credit/, t.fin.errNoCredit],
          [/more credit than this stay/, t.fin.errCreditOverDue],
          [/agreement/, t.fin.errAgreement],
          [/bank receipt|hotel invoice|evidence is required/, t.fin.errFiles],
          [/credit already used/, t.fin.errVoidUsed],
          [/already decided/, t.fin.errDecided],
          [/hotel not booked yet/, t.fin.errNotBooked],
          [/transfer date/, t.fin.errPaidOn],
        ]
        toast.error(known.find(([re]) => re.test(m))?.[1] ?? t.saveFailed, { duration: 10_000 })
        void mutate()
        return false
      }
      if (done) toast.success(done)
      await mutate()
      return true
    },
    [mutate, t],
  )

  return {
    entries,
    balances,
    isLoading,
    refresh: mutate,
    addCharge: (reservationId: string, stayId: string, amount: number, files: AttachedFile[], note?: string) =>
      call('ledger_add_charge', { p_reservation: reservationId, p_stay: stayId, p_amount: amount, p_files: files, p_note: note ?? null }, t.fin.chargeSent),
    decideCharge: async (id: number, ok: boolean, note?: string) => {
      const done = await call('ledger_decide_charge', { p_id: id, p_ok: ok, p_note: note ?? null }, ok ? t.fin.chargeConfirmed : t.fin.chargeDisputed)
      // Answered: its popup notice goes away by itself.
      const e = entries.find((x) => x.id === id)
      const ids = notifications
        .filter((n) => n.kind === 'ledger_charge' && !n.readAt && e && n.reservationId === e.reservationId && n.detail.stay === e.stayId)
        .map((n) => n.id)
      if (done && ids.length) markNotificationsRead(ids)
      // The final OK: the proforma goes to the finance team's mailbox (when mail is set up on the server).
      if (done && ok) sendProformaMails().then(() => mutate())
      return done
    },
    resendProforma: async (id: number) => {
      const done = await call('ledger_resend_proforma', { p_id: id }, t.fin.pmQueued)
      if (done) sendProformaMails().then(() => mutate())
      return done
    },
    setFinanceEmail: async (agencyId: string, email: string) => {
      const { error } = await supabase().rpc('ledger_set_finance_email', { p_agency: agencyId, p_email: email })
      if (error) {
        toast.error(error.message.includes('invalid email') ? t.fin.pmBadEmail : error.message)
        return false
      }
      toast.success(t.fin.pmEmailSaved)
      return true
    },
    addPayment: async (
      reservationId: string,
      stayId: string,
      amount: number,
      creditUsed: number,
      paidOn: string,
      agreementFiles: AttachedFile[],
      note?: string,
    ) =>
      call(
        'ledger_add_payment',
        {
          p_reservation: reservationId,
          p_stay: stayId,
          p_amount: amount,
          p_credit_used: creditUsed,
          p_paid_on: paidOn,
          p_agreement_files: agreementFiles,
          p_note: note ?? null,
        },
        t.fin.paymentSaved,
      ),
    addAdjust: (agencyId: string, hotelId: string, amount: number, files: AttachedFile[], note: string) =>
      call('ledger_add_adjust', { p_agency: agencyId, p_hotel: hotelId, p_amount: amount, p_files: files, p_note: note }, t.fin.adjustSaved),
    /** Operations answer finance's problem: the charge goes back to them to check. */
    answerDispute: async (id: number, note: string) => {
      const done = await call('ledger_answer_dispute', { p_id: id, p_note: note }, t.fin.sdSent)
      const e = entries.find((x) => x.id === id)
      const ids = notifications
        .filter((n) => n.kind === 'ledger_disputed' && !n.readAt && e && n.reservationId === e.reservationId && n.detail.stay === e.stayId)
        .map((n) => n.id)
      if (done && ids.length) markNotificationsRead(ids)
      return done
    },
    voidEntry: (id: number, note: string) => call('ledger_void', { p_id: id, p_note: note }, t.fin.voided),
  }
}
