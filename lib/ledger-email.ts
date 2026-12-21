import { cityCurrency } from '@/lib/currency'
import type { HotelBalance, LedgerEntry } from '@/lib/ledger'

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!)
const date = (iso: string | null) => (iso ? iso.split('-').reverse().join('/') : '')

/**
 * The email that sends a bank receipt to the hotel's contacts (in Spanish). It names the group, the stay,
 * the amount transferred, any credit applied and the credit left with the hotel; nothing else.
 */
export function buildLedgerEmail(e: LedgerEntry, balance: HotelBalance | undefined, sender: string) {
  // In the hotel's own currency: a Moroccan hotel is paid in dirhams.
  const cur = cityCurrency(e.city)
  const eur = (n: number) =>
    new Intl.NumberFormat('es-ES', { style: 'currency', currency: cur, minimumFractionDigits: 2 }).format(n)
  const subject = `Justificante de pago · ${e.groupName ?? ''} · ${date(e.checkIn)} · ${e.hotelName}`
  const lines = [
    'Estimados señores:',
    '',
    `Adjuntamos el justificante de la transferencia correspondiente a la reserva del grupo ${e.groupName ?? ''} (entrada ${date(e.checkIn)}).`,
    '',
    `Importe transferido: ${eur(e.amount)}`,
    ...(e.creditUsed > 0 ? [`Crédito a nuestro favor aplicado: ${eur(e.creditUsed)}`, `Total liquidado: ${eur(e.amount + e.creditUsed)}`] : []),
    ...(balance ? [`Crédito restante a nuestro favor con su hotel: ${eur(Math.max(balance.credit, 0))}`] : []),
    ...(e.note ? ['', e.note] : []),
    '',
    'Les rogamos confirmen la recepción del pago.',
    '',
    'Un cordial saludo,',
    sender,
  ]
  const text = lines.join('\n')
  const html = `<div style="font-family:Arial,sans-serif;font-size:14px;line-height:1.5">${lines.map((l) => (l ? esc(l) : '&nbsp;')).join('<br>')}</div>`
  return { subject, text, html }
}
