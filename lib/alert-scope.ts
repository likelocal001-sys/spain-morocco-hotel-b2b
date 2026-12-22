'use client'

import { useCallback } from 'react'
import useSWR from 'swr'
import { createClient } from '@/lib/supabase/client'
import { useApp } from '@/lib/store'
import type { Reservation } from '@/lib/types'

/**
 * Which bookings' hotel confirmations an agency member is alerted about: the booking team (예약팀) every group,
 * other members only the groups they are in charge of (고객사 담당). Same rule as the notices (notify_users).
 * While it loads nothing is alerted; if it cannot be read, every group is (as before).
 */
export function useAlertedReservation() {
  const { role, profile } = useApp()
  const { data: scope, error } = useSWR(role === 'client' ? 'my-alert-scope' : null, async () => {
    const { data, error } = await createClient().rpc('my_alert_scope')
    if (error) throw error
    return data as 'all' | 'mine'
  })
  const failed = Boolean(error)
  return useCallback(
    (r: Reservation) => {
      if (role !== 'client' || failed) return true
      if (!scope) return false
      return scope === 'all' || r.agencyContact?.id === profile.id
    },
    [role, failed, scope, profile.id],
  )
}
