// The agency's 서류함 lists only files the agency may see. Run: pnpm test:unit
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { agencyDocuments } from '@/lib/agency-docs'
import type { Hotel, Reservation } from '@/lib/types'

const file = (path: string) => ({ name: path, size: 1, path })
const hotel = { id: 'h1', nameEs: 'Hotel Uno', city: 'Madrid', stars: 4 } as Hotel
const stay = (id: string) => ({ id, city: 'Madrid', checkIn: '2027-03-10', checkOut: '2027-03-11', stars: 4, hotelId: 'h1' })

const booking = (patch: Partial<Reservation>) =>
  ({
    id: 'R1',
    status: 'in_progress',
    checkIn: '2027-03-10',
    stays: [stay('s1'), stay('s2')],
    ...patch,
  }) as Reservation

test('agency docs: a hotel still negotiated shows nothing; a booked one its email and invoice; the voucher', () => {
  const quote = (p: string) => ({ at: '2026-12-01T00:00:00Z', byId: 'x', byName: 'Ops', evidence: file(p), extra: [file(`${p}-2`)] })
  const r = booking({
    negotiation: {
      s1: {
        steps: ['quoteRequested', 'quoteReceived', 'optionHeld', 'invoiceReceived'],
        quote: quote('q1'),
        checks: { invoiceReceived: { at: '', byId: 'x', byName: 'Ops', evidence: file('inv1') } },
      },
      // Quote saved but step 4 not ticked: the agency must not see the hotel or its email yet.
      s2: { steps: ['quoteRequested'], quote: quote('q2') },
    },
    voucherFile: file('voucher'),
  })
  const docs = agencyDocuments(r, () => hotel)
  assert.deepEqual(
    docs.map((d) => [d.kind, d.stay?.id, d.files.map((f) => f.path)]),
    [
      ['mail', 's1', ['q1', 'q1-2']],
      ['invoice', 's1', ['inv1']],
      ['voucher', undefined, ['voucher']],
    ],
  )
  assert.deepEqual(agencyDocuments({ ...r, status: 'cancelled' }, () => hotel), [])
})
