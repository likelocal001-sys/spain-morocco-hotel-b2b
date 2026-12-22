// Every file operations shared with the agency on a booking, in one place for the agency's "서류함".
// Only what the agency may already see elsewhere: the hotel's conditions email once the hotel is booked (or
// the older shared confirmation), the hotel's invoice and the voucher. Nothing internal.
import { sharedProof } from './client-proof'
import { getStays, hasInvoice } from './format'
import { hotelBooked, internalCheck, recordFiles } from './hotel-approval'
import type { AttachedFile, Hotel, Reservation, Stay } from './types'

export type AgencyDocKind = 'mail' | 'invoice' | 'voucher'

export interface AgencyDoc {
  kind: AgencyDocKind
  stay?: Stay
  hotel?: Hotel
  files: AttachedFile[]
}

export function agencyDocuments(r: Reservation, hotelById: (id?: string) => Hotel | undefined): AgencyDoc[] {
  if (r.status === 'cancelled') return []
  const docs: AgencyDoc[] = []
  for (const stay of getStays(r)) {
    // A Moroccan hotel's emails and invoice are internal (see internalCheck).
    if (!hotelBooked(r, stay) || internalCheck(stay)) continue
    const hotel = hotelById(stay.hotelId)
    const n = r.negotiation?.[stay.id]
    const quote = recordFiles(n?.quote).filter((f) => f.path)
    const mail = quote.length ? quote : [sharedProof(n)].filter((f): f is AttachedFile => Boolean(f?.path))
    if (mail.length) docs.push({ kind: 'mail', stay, hotel, files: mail })
    if (hasInvoice(r, stay.id)) {
      const invoice = recordFiles(n?.checks?.invoiceReceived).filter((f) => f.path)
      if (invoice.length) docs.push({ kind: 'invoice', stay, hotel, files: invoice })
    }
  }
  if (r.voucherFile?.path) docs.push({ kind: 'voucher', files: [r.voucherFile] })
  return docs
}
