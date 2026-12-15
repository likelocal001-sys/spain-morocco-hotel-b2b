import type { Agency, AgencyBilling, AgencyBillingFields } from './types'

export const BILLING_FIELDS = ['legalName', 'taxId', 'address', 'phone', 'billingEmail'] as const

export type BillingProblem = 'legalName' | 'legalNameLatin' | 'taxId' | 'address' | 'addressLatin' | 'phone' | 'billingEmail'

const HANGUL = /[가-힣ㄱ-ㅎㅏ-ㅣ]/

/** Korean business registration number (사업자등록번호): 10 digits, the last one a check digit. */
export function krBusinessNoValid(raw: string) {
  const d = (raw ?? '').replace(/\D/g, '')
  if (d.length !== 10) return false
  const w = [1, 3, 7, 1, 3, 7, 1, 3, 5]
  let sum = w.reduce((s, weight, i) => s + Number(d[i]) * weight, 0)
  sum += Math.floor((Number(d[8]) * 5) / 10)
  return (10 - (sum % 10)) % 10 === Number(d[9])
}

const NIF_LETTERS = 'TRWAGMYFPDXBNJZSQVHLCKE'

/** Spanish tax id: CIF (companies, e.g. B56729213), NIF (8 digits + letter) or NIE (X/Y/Z + 7 digits + letter), with their check character. */
export function esTaxIdValid(raw: string) {
  const v = (raw ?? '').toUpperCase().replace(/[^0-9A-Z]/g, '')
  if (/^\d{8}[A-Z]$/.test(v)) return NIF_LETTERS[Number(v.slice(0, 8)) % 23] === v[8]
  if (/^[XYZ]\d{7}[A-Z]$/.test(v)) return NIF_LETTERS[Number('XYZ'.indexOf(v[0]) + v.slice(1, 8)) % 23] === v[8]
  const m = /^([ABCDEFGHJNPQRSUVW])(\d{7})([0-9A-J])$/.exec(v)
  if (!m) return false
  let sum = 0
  for (let i = 0; i < 7; i++) {
    const n = Number(m[2][i])
    sum += i % 2 === 0 ? Math.floor((n * 2) / 10) + ((n * 2) % 10) : n
  }
  const c = (10 - (sum % 10)) % 10
  return m[3] === String(c) || m[3] === 'JABCDEFGHI'[c]
}

/** A Spanish company (CIF/NIF/NIE) rather than a Korean business registration number. */
export const isSpanishTaxId = (raw: string) => /[A-Za-z]/.test(raw ?? '')

/** Stored form: Korean numbers as digits only, Spanish ids as upper-case letters and digits. */
export const normalizeTaxId = (raw: string) =>
  isSpanishTaxId(raw) ? (raw ?? '').toUpperCase().replace(/[^0-9A-Z]/g, '') : (raw ?? '').replace(/\D/g, '')

export const taxIdValid = (raw: string) => (isSpanishTaxId(raw) ? esTaxIdValid(raw) : krBusinessNoValid(raw))

export const formatBusinessNo = (raw: string) => {
  if (isSpanishTaxId(raw)) return normalizeTaxId(raw)
  const d = (raw ?? '').replace(/\D/g, '')
  return d.length === 10 ? `${d.slice(0, 3)}-${d.slice(3, 5)}-${d.slice(5)}` : raw
}

/** Same rules as agency_billing_problems() in the database. Hotels in Spain must be able to read it: no Hangul. */
export function billingProblems(b: Partial<AgencyBillingFields>): BillingProblem[] {
  const out: BillingProblem[] = []
  const legalName = b.legalName?.trim() ?? ''
  if (!legalName) out.push('legalName')
  else if (HANGUL.test(legalName)) out.push('legalNameLatin')
  if (!taxIdValid(b.taxId ?? '')) out.push('taxId')
  const address = b.address?.trim() ?? ''
  if (!address) out.push('address')
  else if (HANGUL.test(address)) out.push('addressLatin')
  if ((b.phone ?? '').replace(/\D/g, '').length < 8) out.push('phone')
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(b.billingEmail?.trim() ?? '')) out.push('billingEmail')
  return out
}

export type BillingStatus = 'missing' | 'pending' | 'rejected' | 'verified'

/** Where the agency's details stand: checked by operations, waiting for them, sent back, or never given. */
export function billingStatus(a: Pick<Agency, 'billing' | 'billingPending'> | undefined): BillingStatus {
  if (a?.billingPending && !a.billingPending.rejected) return 'pending'
  if (a?.billing) return 'verified'
  if (a?.billingPending?.rejected) return 'rejected'
  return 'missing'
}

/** Fields that differ between the checked details and a new submission. */
export function changedFields(before: AgencyBilling | undefined, after: AgencyBillingFields) {
  return BILLING_FIELDS.filter((f) => (before?.[f] ?? '') !== after[f])
}
