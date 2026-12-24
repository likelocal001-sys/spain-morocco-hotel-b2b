'use client'

// Settings the manager sets for the whole operations team (one row in ops_settings).
import useSWR from 'swr'
import { createClient } from './supabase/client'

export interface OpsSettings {
  /** Step 5: the AI reads the hotel's invoice and fills the total (staff confirm it against the original). */
  invoiceAi: boolean
}

const DEFAULTS: OpsSettings = { invoiceAi: true }

async function fetchOpsSettings(): Promise<OpsSettings> {
  const { data } = await createClient().from('ops_settings').select('invoice_ai').eq('id', 1).maybeSingle()
  return { invoiceAi: data?.invoice_ai ?? DEFAULTS.invoiceAi }
}

export function useOpsSettings() {
  const { data, mutate } = useSWR('ops-settings', fetchOpsSettings)
  const settings = data ?? DEFAULTS
  async function setInvoiceAi(on: boolean) {
    const { error } = await createClient().from('ops_settings').update({ invoice_ai: on, updated_at: new Date().toISOString() }).eq('id', 1)
    if (error) throw error
    await mutate({ ...settings, invoiceAi: on }, { revalidate: false })
  }
  return { settings, setInvoiceAi }
}
