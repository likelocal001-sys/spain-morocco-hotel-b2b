// A small stand-in for Supabase (auth, REST, RPC, storage) used by the browser tests, so they run without
// touching the real database. It keeps the rules the app relies on: row versions, the agency's own rows only,
// and the server-stamped agency check. Test-only control endpoints start with /__.
import http from 'node:http'
import { USERS, tokenFor } from './fixtures.mjs'

const PORT = Number(process.env.MOCK_SUPABASE_PORT ?? 54329)

const evidence = { name: 'hotel-confirmation.png', size: 68, path: 'evidence/e2e-hotel.png' }
const hotel = {
  id: 'h-e2e',
  nameEs: 'Hotel Prueba',
  city: 'Madrid',
  stars: 4,
  address: 'Calle Mayor 1',
  phone: '+34 910 000 000',
  contacts: [{ id: 'c1', name: 'Reservas', email: 'reservas@hotel.test', phone: '' }],
  bank: { bankName: 'Banco', holder: 'Hotel Prueba SL', iban: 'ES91 2100 0418 4502 0005 1332', bic: '' },
  feeRate: 3,
  busParking: true,
  cancellationPolicy: 'Sin gastos hasta 15 dias antes',
  // The price terms a block needs (rates, breakfast, VAT, FOC, city tax).
  rates: { single: 95, twin: 120, triple: 150 },
  ratesIncludeBreakfast: true,
  ratesIncludeVat: true,
  focNone: true,
  cityTax: { amount: 0 },
  // Ours alone: never sent to an agency.
  notes: 'NOTA INTERNA SECRETA',
  bankHistory: [{ at: '2026-11-01T00:00:00Z', byName: 'Ops', before: null, after: null, phoneCheck: 'HISTORIAL SECRETO' }],
}

// A second complete Madrid hotel with its own prices, to switch to.
const hotel2 = {
  ...hotel,
  id: 'h-e2e-2',
  nameEs: 'Hotel Segundo',
  stars: 5,
  rates: { single: 90, twin: 110, triple: 130 },
  // Its VAT term is still to be chosen (the rate form asks for it).
  ratesIncludeVat: undefined,
  // Not allowed by KCT groups.
  bans: [{ brand: 'KCT' }],
}

function reservation(id, extra = {}) {
  return {
    id,
    agencyId: 'ag-1',
    groupName: `Group ${id}`,
    checkIn: '2027-03-10',
    checkOut: '2027-03-12',
    city: 'Madrid',
    stays: [{ id: `${id}-s1`, city: 'Madrid', checkIn: '2027-03-10', checkOut: '2027-03-12', stars: 4, hotelId: 'h-e2e' }],
    rooms: { single: 1, twin: 10, triple: 0 },
    breakfast: true,
    requestTags: [],
    requests: '',
    status: 'in_progress',
    paid: false,
    createdAt: '2026-12-01T09:00:00.000Z',
    ...extra,
  }
}

// Same as public.quote_key: the quote's capture paths.
const quoteKey = (q) => (q?.evidence?.path ? [q.evidence.path, ...(q.extra ?? []).map((f) => f.path).filter(Boolean)].join('|') : undefined)

function initialState() {
  const shared = (id) => ({
    [`${id}-s1`]: {
      steps: ['quoteRequested', 'optionHeld'],
      checks: { optionHeld: { at: '2026-12-02T10:00:00.000Z', byId: USERS.admin.id, byName: 'Ops Uno', evidence } },
      clientProof: { shareOriginal: true, sharedAt: '2026-12-02T11:00:00.000Z', sharedBy: 'Ops Uno' },
    },
  })
  const rows = [
    reservation('E2E-1', { groupName: 'Proof Group', negotiation: shared('E2E-1') }),
    reservation('E2E-2', { groupName: 'Claim Group', createdAt: '2026-12-01T08:00:00.000Z' }),
    reservation('E2E-3', { groupName: 'Conflict Group', createdAt: '2026-12-01T07:00:00.000Z' }),
  ]
  return {
    profiles: [...Object.values(USERS)].map((u) => ({ ...u, company: null, created_at: '2026-11-01T00:00:00Z' })),
    agencies: [{ id: 'ag-1', name_ko: '테스트여행사', name_es: 'Agencia Test', billing: null, billing_pending: null, billing_log: [] }],
    hotels: [
      { id: hotel.id, data: hotel, version: 0, updated_at: '2026-11-01T00:00:00Z' },
      { id: hotel2.id, data: hotel2, version: 0, updated_at: '2026-11-01T00:00:00Z' },
      // Imported from the hotel list with a name only: every field is still missing.
      { id: 'h-import', data: { id: 'h-import', nameEs: 'HOTEL IMPORTADO SOLO NOMBRE', city: 'Barcelona', stars: 3, contacts: [], feeRate: 3, busParking: true, notes: '', unverified: ['stars'] }, version: 0, updated_at: '2026-11-01T00:00:00Z' },
    ],
    // Another agency's thread on the test hotel: the test agency must never see it.
    hotel_comments: [
      { id: 1, hotel_id: 'h-e2e', agency_id: 'ag-2', author_id: 'x', author_name: 'Other', from_ops: false, body: 'OTHER AGENCY SECRET', created_at: '2026-12-01T00:00:00Z' },
    ],
    reservations: rows.map((data) => ({
      id: data.id,
      agency_id: data.agencyId,
      status: data.status,
      data,
      version: 0,
      created_at: data.createdAt,
    })),
    commission_settlements: [],
    special_dates: [],
    city_owners: [],
    hotel_inquiries: [],
    stay_quotes: [],
    // A fresh run, so the app does not look for holidays on the internet during tests.
    special_date_runs: [{ id: 1, ran_at: new Date().toISOString(), holidays: 0, candidates: 0, note: null }],
    notifications: [
      { id: 1, user_id: USERS.agency.id, reservation_id: 'E2E-1', kind: 'proof_shared', detail: { group: 'Proof Group', city: 'Madrid', stay: 'E2E-1-s1' }, created_at: new Date().toISOString(), read_at: null },
      { id: 2, user_id: USERS.agency.id, reservation_id: 'E2E-1', kind: 'assigned', detail: { group: 'Proof Group' }, created_at: '2026-12-01T00:00:00Z', read_at: '2026-12-01T01:00:00Z' },
      { id: 3, user_id: USERS.admin.id, reservation_id: 'E2E-2', kind: 'new_reservation', detail: { group: 'Claim Group' }, created_at: new Date().toISOString(), read_at: null },
    ],
    member_change_log: [],
    hotel_ledger: [],
    // Every day a workday, so the reminder shows whatever day the tests run.
    attendance_settings: [
      { id: 1, work_start: '00:00:00', work_end: '23:59:00', grace_minutes: 0, timezone: 'Africa/Casablanca', workdays: [0, 1, 2, 3, 4, 5, 6], allowed_networks: ['41.92.115.23/32'], require_device: true },
    ],
    ops_settings: [{ id: 1, invoice_ai: true, updated_at: '2026-12-01T00:00:00Z' }],
    attendance: [],
    attendance_devices: [],
    attendance_rejections: [],
    // The address the stand-in server "sees" for every request (Cloudflare's cf-connecting-ip).
    clientIp: '41.92.115.23',
    recoveries: [],
    passwordChanges: [],
    failNextPatch: null,
    calls: [],
  }
}

let state = initialState()

function notifyOps(row, kind, stayId, note, to = USERS.admin.id) {
  const stay = (row.data.stays ?? []).find((s) => s.id === stayId)
  const id = Math.max(0, ...state.notifications.map((n) => n.id)) + 1
  const detail = { group: row.data.groupName, city: stay?.city, checkIn: stay?.checkIn, stay: stayId, ...(note ? { note } : {}) }
  state.notifications.push({ id, user_id: to, reservation_id: row.id, kind, detail, created_at: new Date().toISOString(), read_at: null })
}

// As public.guard_hotel_talk: the chat log only grows, written by the server.
function talk(row, entry) {
  const at = new Date().toISOString()
  row.data = { ...row.data, hotelTalk: [...(row.data.hotelTalk ?? []), { id: `t${Math.random().toString(36).slice(2)}`, at, ...entry }] }
}

// 1x1 PNG
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64')

function userFromRequest(req) {
  const auth = req.headers.authorization ?? ''
  const token = auth.replace(/^Bearer /, '')
  try {
    const { sub } = JSON.parse(Buffer.from(token.split('.')[1] ?? '', 'base64url').toString())
    return Object.values(USERS).find((u) => u.id === sub) ?? null
  } catch {
    return null
  }
}

function cors(req, res) {
  res.setHeader('Access-Control-Allow-Origin', req.headers.origin ?? '*')
  res.setHeader('Access-Control-Allow-Credentials', 'true')
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PATCH,PUT,DELETE,OPTIONS')
  res.setHeader('Access-Control-Allow-Headers', req.headers['access-control-request-headers'] ?? '*')
  res.setHeader('Access-Control-Expose-Headers', 'Content-Range, Content-Disposition')
}

function send(res, status, body, headers = {}) {
  res.writeHead(status, { 'Content-Type': 'application/json', ...headers })
  res.end(body === undefined ? '' : JSON.stringify(body))
}

async function readBody(req) {
  let raw = ''
  for await (const chunk of req) raw += chunk
  return raw ? JSON.parse(raw) : {}
}

/** Rows a user may see (row-level security). */
function visible(table, user) {
  const rows = state[table] ?? []
  if (!user) return []
  if (table === 'notifications') return rows.filter((n) => n.user_id === user.id)
  if (user.role !== 'client') return rows
  if (table === 'hotel_ledger') return isFinance(user) ? rows.filter((e) => e.agency_id === user.agency_id) : []
  if (table === 'reservations') return rows.filter((r) => r.agency_id === user.agency_id)
  if (table === 'profiles') return rows.filter((p) => p.id === user.id)
  if (table === 'hotel_comments') return rows.filter((c) => c.agency_id === user.agency_id)
  if (table === 'hotels') return [] // agencies read hotels only through visible_hotels()
  if (table === 'stay_quotes') return [] // operations only
  return rows
}

/** PostgREST filters: only `col=eq.value` is needed. */
function filtersOf(url) {
  const out = []
  for (const [key, value] of url.searchParams) {
    if (['select', 'order', 'limit', 'offset'].includes(key)) continue
    if (value.startsWith('eq.')) out.push([key, value.slice(3)])
    if (value.startsWith('in.(')) out.push([key, value.slice(4, -1).split(',').map((v) => v.replace(/^"|"$/g, ''))])
  }
  return out
}
const matches = (row, filters) => filters.every(([k, v]) => (Array.isArray(v) ? v.includes(String(row[k])) : String(row[k]) === v))

function rowWithData(row) {
  return { ...row, data: { ...row.data, status: row.status } }
}

// As public.is_morocco_city / public.agency_view: an agency never gets what a Moroccan hotel costs.
const MOROCCO = new Set(['tanger', 'casablanca', 'rabat', 'fes', 'marrakech', 'chefchaouen', 'meknes', 'ouarzazate'])
const isMorocco = (city) => MOROCCO.has(String(city ?? '').toLowerCase())
function agencyView(data, user) {
  if (!user || user.role !== 'client' || !data) return data
  const out = { ...data }
  for (const s of data.stays ?? []) {
    if (!isMorocco(s.city)) continue
    const n = data.negotiation?.[s.id]
    if (n) out.negotiation = { ...out.negotiation, [s.id]: { steps: n.steps ?? [], paid: n.paid, paidAt: n.paidAt, requestSent: n.requestSent, requestReplies: n.requestReplies, hidden: true } }
    const a = data.hotelApprovals?.[s.id]
    if (a) out.hotelApprovals = { ...out.hotelApprovals, [s.id]: { hotelId: a.hotelId, at: a.at, byName: a.byName, internal: true, hidden: true } }
    if (out.hotelRejections?.[s.id]) {
      out.hotelRejections = { ...out.hotelRejections }
      delete out.hotelRejections[s.id]
    }
  }
  // Operations' room change work is theirs; Moroccan hotels' penalties are the manager's.
  delete out.roomWork
  if (Array.isArray(out.penalties)) out.penalties = out.penalties.filter((p) => !isMorocco(p.city))
  return out
}
const hasMoroccoStay = (row, ids) => (row.data.stays ?? []).some((s) => ids.includes(s.id) && isMorocco(s.city))

/** As public.is_finance(): a client marked as a finance member of its agency. */
// The members of an agency as agency_people() names them; one colleague besides the signed-in agency user.
const AGENCY_COLLEAGUE = { id: '44444444-4444-4444-8444-444444444444', name: 'Agency Lee' }
const agencyPeople = (agencyId) =>
  [...state.profiles.filter((p) => p.agency_id === agencyId && p.role === 'client').map((p) => ({ id: p.id, name: p.full_name })), ...(agencyId === 'ag-1' ? [AGENCY_COLLEAGUE] : [])]
const isFinance = (user) => user?.role === 'client' && Boolean(state.profiles.find((p) => p.id === user.id)?.finance)

/** As public.ledger_credit: the agency's credit with the hotel. */
function ledgerCredit(agency, hotel) {
  const rows = state.hotel_ledger.filter((e) => e.agency_id === agency && e.hotel_id === hotel && e.status !== 'void')
  const stays = new Map()
  let credit = 0
  for (const e of rows) {
    if (e.kind === 'adjust') {
      if (e.status === 'confirmed') credit += Number(e.amount)
      continue
    }
    const k = `${e.reservation_id}|${e.stay_id}`
    const s = stays.get(k) ?? { charged: 0, settled: false, paid: 0, applied: 0 }
    if (e.kind === 'charge' && e.status === 'confirmed') (s.charged += Number(e.amount)), (s.settled = true)
    if (e.kind === 'payment' && e.status === 'confirmed') (s.paid += Number(e.amount)), (s.applied += Number(e.credit_used))
    stays.set(k, s)
  }
  for (const s of stays.values()) credit += (s.settled ? Math.max(s.paid + s.applied - s.charged, 0) : 0) - s.applied
  return Math.round(credit * 100) / 100
}

function ledgerStay(reservation, stayId) {
  const row = state.reservations.find((r) => r.id === reservation)
  const stay = (row?.data.stays ?? []).find((s) => s.id === stayId)
  if (!stay?.hotelId || !(row.status === 'confirmed' || row.data.negotiation?.[stayId]?.steps?.includes('optionHeld'))) return null
  const hotel = state.hotels.find((h) => h.id === stay.hotelId)?.data
  return { row, stay, base: { agency_id: row.agency_id, hotel_id: stay.hotelId, hotel_name: hotel?.nameEs ?? '', reservation_id: row.id, stay_id: stayId, group_name: row.data.groupName, check_in: stay.checkIn, city: stay.city } }
}

/** Like public.ledger_invoice_charges: a checked invoice total becomes a pending charge for the agency's finance. */
function ledgerInvoiceCharges(row) {
  if (row.status === 'cancelled') return
  for (const stay of row.data.stays ?? []) {
    const neg = row.data.negotiation?.[stay.id]
    const chk = neg?.checks?.invoiceReceived
    const total = chk?.invoice?.total
    if (!stay.hotelId || isMorocco(stay.city) || !neg?.steps?.includes('invoiceReceived') || typeof total !== 'number' || total <= 0) continue
    const files = [chk.evidence, ...(chk.extra ?? [])].filter((f) => f?.path && f?.name)
    const old = state.hotel_ledger.filter((e) => e.reservation_id === row.id && e.stay_id === stay.id && e.kind === 'charge' && e.status !== 'void').at(-1)
    if (old) {
      // A newer invoice takes the place of the one finance has not confirmed yet.
      if (['pending', 'disputed'].includes(old.status) && old.created_by == null && (old.amount !== Math.round(total * 100) / 100 || JSON.stringify(old.files) !== JSON.stringify(files)))
        Object.assign(old, { amount: Math.round(total * 100) / 100, files, status: 'pending', note: chk.invoice?.note ?? null, created_by_name: chk.byName ?? null })
      continue
    }
    const st = ledgerStay(row.id, stay.id)
    if (!files.length || !st) continue
    ledgerInsert({ ...st.base, kind: 'charge', amount: Math.round(total * 100) / 100, status: 'pending', files, note: chk.invoice?.note ?? null, created_by_name: chk.byName ?? null }, { id: null, full_name: null })
    for (const p of state.profiles.filter((x) => x.agency_id === st.base.agency_id && x.finance))
      state.notifications.push({ id: state.notifications.length + 100, user_id: p.id, reservation_id: row.id, kind: 'ledger_charge', detail: { group: st.base.group_name, checkIn: st.base.check_in, stay: stay.id, city: st.base.city, amount: total }, created_at: new Date().toISOString(), read_at: null })
  }
}

function ledgerInsert(entry, user) {
  const row = {
    id: state.hotel_ledger.length + 1,
    reservation_id: null, stay_id: null, group_name: null, check_in: null, city: null,
    credit_used: 0, files: [], agreement_files: [], note: null, created_by: user.id, created_by_name: user.full_name,
    created_at: new Date().toISOString(), decided_by: null, decided_by_name: null, decided_at: null, decide_note: null,
    email_status: null, email_to: null, emailed_at: null,
    ...entry,
  }
  state.hotel_ledger.push(row)
  return row.id
}

async function handle(req, res) {
  cors(req, res)
  if (req.method === 'OPTIONS') return send(res, 204)
  const url = new URL(req.url, `http://localhost:${PORT}`)
  const path = url.pathname
  const user = userFromRequest(req)
  state.calls.push(`${req.method} ${path}${url.search}`)

  // --- test control ---
  if (path === '/__reset') {
    state = initialState()
    return send(res, 200, { ok: true })
  }
  if (path === '/__state') return send(res, 200, state)
  if (path === '/__set') {
    Object.assign(state, await readBody(req))
    return send(res, 200, { ok: true })
  }
  if (path === '/__failNextPatch') {
    state.failNextPatch = (await readBody(req)).message
    return send(res, 200, { ok: true })
  }
  if (path === '/__edit') {
    // Somebody else saves a reservation: version goes up.
    const { id, patch } = await readBody(req)
    const row = state.reservations.find((r) => r.id === id)
    row.data = { ...row.data, ...patch }
    if (patch.status) row.status = patch.status
    row.version += 1
    return send(res, 200, { version: row.version })
  }

  // --- auth ---
  if (path === '/auth/v1/user' && req.method === 'GET') return user ? send(res, 200, { id: user.id, email: user.email, aud: 'authenticated', role: 'authenticated', app_metadata: {}, user_metadata: {}, created_at: '2026-11-01T00:00:00Z' }) : send(res, 401, { message: 'invalid token' })
  if (path.startsWith('/auth/v1/logout')) return send(res, 204)
  if (path === '/auth/v1/recover' && req.method === 'POST') {
    const { email } = await readBody(req)
    state.recoveries.push({ email, redirectTo: url.searchParams.get('redirect_to') })
    return send(res, 200, {})
  }
  if (path === '/auth/v1/user' && req.method === 'PUT') {
    if (!user) return send(res, 401, { message: 'invalid token' })
    const { password } = await readBody(req)
    if (!password || password.length < 6) return send(res, 422, { code: 'weak_password', message: 'weak password' })
    state.passwordChanges.push({ id: user.id, password })
    return send(res, 200, { id: user.id, email: user.email, aud: 'authenticated', role: 'authenticated', app_metadata: {}, user_metadata: {} })
  }

  // --- storage ---
  const sign = path.match(/^\/storage\/v1\/object\/sign\/attachments\/(.+)$/)
  if (sign && req.method === 'POST') return send(res, 200, { signedURL: `/object/sign/attachments/${sign[1]}?token=t` })
  if (sign && req.method === 'GET') {
    // A file uploaded in this run is served back as it was (e.g. an order Excel to show in the page).
    const stored = state.files?.[decodeURIComponent(sign[1])]
    if (stored) {
      res.writeHead(200, { 'Content-Type': 'application/octet-stream' })
      return res.end(stored)
    }
    // As Supabase Storage: saved as a file only when the link asks for a download, otherwise shown in the browser.
    res.writeHead(200, { 'Content-Type': 'image/png', ...(url.searchParams.has('download') ? { 'Content-Disposition': 'attachment; filename="proof.png"' } : {}) })
    return res.end(PNG)
  }

  if (!user) return send(res, 401, { message: 'JWT required' })

  const upload = path.match(/^\/storage\/v1\/object\/attachments\/(.+)$/)
  if (upload && req.method === 'POST') {
    const chunks = []
    for await (const chunk of req) chunks.push(chunk)
    const raw = Buffer.concat(chunks)
    // Browsers send the file as multipart form data: keep the bytes of its file part.
    const boundary = (req.headers['content-type'] ?? '').match(/boundary=(.+)$/)?.[1]
    let file = raw
    if (boundary) {
      const sep = Buffer.from(`--${boundary}`)
      const parts = []
      for (let at = raw.indexOf(sep); at !== -1; ) {
        const next = raw.indexOf(sep, at + sep.length)
        if (next === -1) break
        parts.push(raw.subarray(at + sep.length + 2, next - 2))
        at = next
      }
      const part = parts.find((p) => /filename=/.test(p.subarray(0, 300).toString())) ?? parts.at(-1)
      if (part) file = part.subarray(part.indexOf('\r\n\r\n') + 4)
    }
    state.files = { ...(state.files ?? {}), [decodeURIComponent(upload[1])]: file }
    return send(res, 200, { Key: `attachments/${upload[1]}`, Id: upload[1] })
  }

  // --- rpc ---
  const rpc = path.match(/^\/rest\/v1\/rpc\/(\w+)$/)
  if (rpc) {
    const args = await readBody(req)
    if (rpc[1] === 'notify_departure_checks') return send(res, 200, 0)
    if (rpc[1] === 'clock_in' || rpc[1] === 'clock_out') {
      // Same rules as public.attendance_gate: office address, then a PC registered for this person.
      const settings = state.attendance_settings[0]
      const action = rpc[1] === 'clock_in' ? 'in' : 'out'
      const ip = state.clientIp
      const ua = req.headers['user-agent'] ?? ''
      const refuse = (reason, device_id = null) => {
        state.attendance_rejections.push({ id: Date.now() + Math.random(), user_id: user.id, at: new Date().toISOString(), action, reason, ip, user_agent: ua, device_id })
        return send(res, 200, { refused: reason })
      }
      if (settings.allowed_networks.length && !settings.allowed_networks.some((n) => (n.endsWith('.0/24') ? ip.startsWith(n.slice(0, -4)) : n.split('/')[0] === ip))) return refuse('network')
      if (settings.require_device) {
        const token = args.p_device
        if (!token || token.length < 20) return refuse('device')
        let device = state.attendance_devices.find((d) => d.token_hash === token)
        if (device && device.user_id !== user.id) return refuse('device', device.id)
        if (!device) {
          const first = !/android|iphone|ipad|ipod|mobile/i.test(ua) && !state.attendance_devices.some((d) => d.user_id === user.id && d.status === 'approved')
          device = { id: state.attendance_devices.length + 1, user_id: user.id, token_hash: token, user_agent: ua, ip, status: first ? 'approved' : 'pending', created_at: new Date().toISOString(), last_used_at: null }
          state.attendance_devices.push(device)
        }
        if (device.status !== 'approved') return refuse('device', device.id)
        device.last_used_at = new Date().toISOString()
      }
      const date = new Intl.DateTimeFormat('en-CA', { timeZone: settings.timezone }).format(new Date())
      let row = state.attendance.find((r) => r.user_id === user.id && r.work_date === date)
      const now = new Date().toISOString()
      if (action === 'in') {
        if (!row) {
          row = { id: state.attendance.length + 1, user_id: user.id, work_date: date, check_in: now, check_out: null, kind: 'work', note: null, edited_by_email: null, edited_at: null, check_in_ip: ip, check_out_ip: null }
          state.attendance.push(row)
        }
        row.check_in ??= now
      } else {
        if (!row?.check_in) return send(res, 400, { message: 'not clocked in', code: 'P0001' })
        row.check_out = now
        row.check_out_ip = ip
      }
      return send(res, 200, row)
    }
    if (rpc[1] === 'set_city_owner') {
      const body = args
      state.city_owners = state.city_owners.filter((c) => c.city.toLowerCase() !== body.p_city.toLowerCase())
      if (body.p_staff) state.city_owners.push({ city: body.p_city, staff_id: body.p_staff })
      return send(res, 200, 0)
    }
    if (rpc[1] === 'visible_reservations') {
      return send(res, 200, visible('reservations', user).map((r) => ({ ...rowWithData(r), data: agencyView(rowWithData(r).data, user) })))
    }
    if (rpc[1] === 'check_internal_hotel') {
      // Same rules as public.check_internal_hotel: the manager confirms or turns down a blocked Moroccan hotel with its quote.
      const row = state.reservations.find((r) => r.id === args.p_reservation)
      if (!row || user.role !== 'admin') return send(res, 400, { message: 'manager only', code: 'P0001' })
      const stay = (row.data.stays ?? []).find((s) => s.id === args.p_stay)
      const neg = row.data.negotiation?.[args.p_stay]
      if (!stay || !isMorocco(stay.city) || !stay.hotelId || !(row.status === 'confirmed' || neg?.steps?.includes('optionHeld')) || !neg?.quote)
        return send(res, 400, { message: 'not allowed', code: 'P0001' })
      const at = new Date().toISOString()
      const approvals = { ...(row.data.hotelApprovals ?? {}) }
      const rejections = { ...(row.data.hotelRejections ?? {}) }
      if (args.p_ok) {
        const hotel = state.hotels.find((h) => h.id === stay.hotelId)?.data
        approvals[args.p_stay] = {
          hotelId: stay.hotelId,
          single: neg.rates?.single ?? neg.rate ?? hotel?.rates?.single,
          twin: neg.rates?.twin ?? neg.rate ?? hotel?.rates?.twin,
          deposit: neg.deposit ?? 0,
          quotePath: quoteKey(neg.quote),
          internal: true,
          at,
          byId: user.id,
          byName: user.full_name,
        }
        delete rejections[args.p_stay]
        notifyOps(row, 'hotel_confirmed', args.p_stay)
      } else {
        if (!String(args.p_note ?? '').trim()) return send(res, 400, { message: 'a reason is required', code: 'P0001' })
        delete approvals[args.p_stay]
        rejections[args.p_stay] = { hotelId: stay.hotelId, quotePath: quoteKey(neg.quote), note: String(args.p_note).trim(), internal: true, at, byId: user.id, byName: user.full_name }
        notifyOps(row, 'hotel_rejected', args.p_stay, rejections[args.p_stay].note)
      }
      row.data = { ...row.data, hotelApprovals: approvals, hotelRejections: rejections }
      row.version += 1
      return send(res, 200, { ...rowWithData(row).data, rowVersion: row.version })
    }
    if (rpc[1] === 'visible_hotels') {
      // Same rules as public.visible_hotels: agencies never get notes, bank history, bans, rate proof, or the commission of hotels they have not booked.
      const booked = new Set(visible('reservations', user).flatMap((r) => [r.data.hotelId, ...(r.data.stays ?? []).map((s) => s.hotelId)]))
      return send(
        res,
        200,
        state.hotels.map((h) => {
          if (user.role !== 'client') return h
          const { notes: _n, bankHistory: _b, bans: _x, banHistory: _y, ratesEvidence: _e, termsEvidence: _te, ratesMailUrl: _m, ratesUpdatedBy: _u, feeRate, ...data } = h.data
          if (isMorocco(h.data.city)) {
            // A Moroccan hotel: its name, place and services only, never prices, terms or contacts.
            const { rates: _r, ratesValidFrom: _f, ratesValidTo: _t, ratesUpdatedAt: _a, breakfastPrice: _bp, dinnerPrice: _dp, dinnerMenu: _dm, cityTax: _c, foc: _o, bank: _k, paymentDaysBefore: _p, releaseDays: _rd, releaseSeasons: _rs, depositPercent: _dpc, cancellationPolicy: _cp, managedBy: _mb, ...rest } = data
            return { ...h, data: { ...rest, contacts: [] } }
          }
          return { ...h, data: booked.has(h.id) ? { ...data, feeRate } : data }
        }),
      )
    }
    if (rpc[1] === 'mark_notifications_read') {
      const now = new Date().toISOString()
      for (const n of state.notifications)
        if (n.user_id === user.id && !n.read_at && (!args.p_ids || args.p_ids.includes(n.id))) n.read_at = now
      return send(res, 200, null)
    }
    if (rpc[1] === 'mark_notifications_unread') {
      for (const n of state.notifications) if (n.user_id === user.id && n.read_at && (args.p_ids ?? []).includes(n.id)) n.read_at = null
      return send(res, 200, null)
    }
    if (rpc[1] === 'mark_revisions_seen') {
      // Same as public.mark_revisions_seen: operations only, every answered or plain revision marked seen.
      const row = state.reservations.find((r) => r.id === args.p_reservation)
      if (!row || user.role === 'client') return send(res, 400, { message: 'staff only', code: 'P0001' })
      row.data = { ...row.data, revisions: (row.data.revisions ?? []).map((v) => (v.status === 'pending' ? v : { ...v, seen: true })) }
      row.version += 1
      return send(res, 200, { revisions: row.data.revisions, version: row.version })
    }
    if (['ack_hotel_proof', 'approve_hotels', 'reject_hotel'].includes(rpc[1])) {
      // As the public wrappers: the agency does not confirm, turn down or look at a Moroccan hotel.
      const row = state.reservations.find((r) => r.id === args.p_reservation)
      if (row && hasMoroccoStay(row, args.p_stays ?? [args.p_stay])) return send(res, 400, { message: 'internal_check', code: 'P0001' })
    }
    if (rpc[1] === 'ack_hotel_proof') {
      const row = visible('reservations', user).find((r) => r.id === args.p_reservation)
      if (!row || user.role !== 'client') return send(res, 400, { message: 'not allowed', code: 'P0001' })
      const neg = row.data.negotiation?.[args.p_stay]
      const path = neg?.clientProof?.file?.path ?? (neg?.clientProof?.shareOriginal ? neg?.checks?.optionHeld?.evidence?.path : undefined)
      if (!path) return send(res, 400, { message: 'nothing shared for this stay', code: 'P0001' })
      const ack = { status: args.p_status, note: args.p_note ?? undefined, path, at: new Date().toISOString(), byId: user.id, byName: user.full_name }
      row.data = { ...row.data, proofAcks: { ...(row.data.proofAcks ?? {}), [args.p_stay]: ack } }
      row.version += 1
      return send(res, 200, { ...agencyView(rowWithData(row).data, user), rowVersion: row.version })
    }
    if (rpc[1] === 'approve_hotels') {
      // Same rules as public.approve_hotels: the agency approves booked hotels only; rates stamped by the server.
      const row = visible('reservations', user).find((r) => r.id === args.p_reservation)
      if (!row || user.role !== 'client') return send(res, 400, { message: 'not allowed', code: 'P0001' })
      const add = {}
      for (const stay of (row.data.stays ?? []).filter((s) => args.p_stays.includes(s.id))) {
        const neg = row.data.negotiation?.[stay.id]
        if (!stay.hotelId || !(row.status === 'confirmed' || neg?.steps?.includes('optionHeld')))
          return send(res, 400, { message: 'hotel not booked yet', code: 'P0001' })
        if (!neg?.quote) return send(res, 400, { message: 'no quote yet', code: 'P0001' })
        const hotel = state.hotels.find((h) => h.id === stay.hotelId)?.data
        const single = neg?.rates?.single ?? neg?.rate ?? hotel?.rates?.single
        const twin = neg?.rates?.twin ?? neg?.rate ?? hotel?.rates?.twin
        const quote = neg?.quote ? { deposit: neg.deposit ?? 0, quotePath: quoteKey(neg.quote) } : {}
        add[stay.id] = { hotelId: stay.hotelId, single, twin, ...quote, at: new Date().toISOString(), byId: user.id, byName: user.full_name }
      }
      if (!Object.keys(add).length) return send(res, 400, { message: 'nothing to approve', code: 'P0001' })
      const rejections = { ...(row.data.hotelRejections ?? {}) }
      for (const id of Object.keys(add)) delete rejections[id]
      row.data = { ...row.data, hotelApprovals: { ...(row.data.hotelApprovals ?? {}), ...add }, hotelRejections: rejections }
      // As reservations_notify_hotel_confirm: operations are told.
      for (const id of Object.keys(add)) notifyOps(row, 'hotel_confirmed', id)
      for (const [id, v] of Object.entries(add)) talk(row, { stay: id, hotelId: v.hotelId, kind: 'approve', side: 'agency', byId: user.id, byName: user.full_name })
      row.version += 1
      return send(res, 200, { ...agencyView(rowWithData(row).data, user), rowVersion: row.version })
    }
    if (rpc[1] === 'reject_hotel') {
      // Same rules as public.reject_hotel: a booked hotel with its quote, before the booking is confirmed, with a reason.
      const row = visible('reservations', user).find((r) => r.id === args.p_reservation)
      if (!row || user.role !== 'client' || ['cancelled', 'confirmed'].includes(row.status)) return send(res, 400, { message: 'not allowed', code: 'P0001' })
      const stay = (row.data.stays ?? []).find((s) => s.id === args.p_stay)
      const neg = row.data.negotiation?.[args.p_stay]
      if (!stay?.hotelId || !neg?.steps?.includes('optionHeld') || !neg.quote || !String(args.p_note ?? '').trim())
        return send(res, 400, { message: 'not allowed', code: 'P0001' })
      const approvals = { ...(row.data.hotelApprovals ?? {}) }
      delete approvals[args.p_stay]
      const rejection = { hotelId: stay.hotelId, quotePath: quoteKey(neg.quote), note: String(args.p_note).trim(), at: new Date().toISOString(), byId: user.id, byName: user.full_name }
      row.data = { ...row.data, hotelApprovals: approvals, hotelRejections: { ...(row.data.hotelRejections ?? {}), [args.p_stay]: rejection } }
      notifyOps(row, 'hotel_rejected', args.p_stay, rejection.note)
      talk(row, { stay: args.p_stay, hotelId: stay.hotelId, kind: 'reject', side: 'agency', text: rejection.note, byId: user.id, byName: user.full_name })
      row.version += 1
      return send(res, 200, { ...agencyView(rowWithData(row).data, user), rowVersion: row.version })
    }
    if (rpc[1] === 'post_hotel_talk') {
      const row = visible('reservations', user).find((r) => r.id === args.p_reservation)
      const text = String(args.p_text ?? '').trim()
      // Same rules as public.post_hotel_talk: files the sender uploaded to talk/ (here: uploaded in this run), at most 10.
      const files = Array.isArray(args.p_files) ? args.p_files : []
      if (files.length > 10 || files.some((f) => !/^talk\/[0-9a-f-]{36}\.[a-z0-9]{1,5}$/.test(f.path ?? '') || !state.files?.[f.path] || !f.name))
        return send(res, 400, { message: 'talk_files_invalid', code: 'P0001' })
      if (!row || (!text && !files.length)) return send(res, 400, { message: 'not allowed', code: 'P0001' })
      const ops = user.role !== 'client'
      const stay = (row.data.stays ?? []).find((s) => s.id === args.p_stay)
      const kept = files.map((f) => ({ name: f.name, path: f.path, size: f.size ?? 0 }))
      talk(row, {
        stay: args.p_stay ?? undefined,
        hotelId: stay?.hotelId,
        kind: 'message',
        side: ops ? 'ops' : 'agency',
        ...(text ? { text } : {}),
        ...(kept.length ? { files: kept } : {}),
        byId: user.id,
        byName: user.full_name,
      })
      notifyOps(row, 'hotel_talk', args.p_stay ?? undefined, text || `📎 ${kept.map((f) => f.name).join(', ')}`, ops ? USERS.agency.id : USERS.admin.id)
      row.version += 1
      return send(res, 200, { ...agencyView(rowWithData(row).data, user), rowVersion: row.version })
    }
    if (rpc[1] === 'release_block') {
      // Same rules as public.release_block: operations, a reason, a held block; chat entry and the agency told.
      const row = state.reservations.find((r) => r.id === args.p_reservation)
      const stay = (row?.data.stays ?? []).find((s) => s.id === args.p_stay)
      const neg = row?.data.negotiation?.[args.p_stay]
      const reason = String(args.p_reason ?? '').trim()
      if (user.role === 'client' || !stay || !neg?.steps?.includes('optionHeld')) return send(res, 400, { message: 'not blocked', code: 'P0001' })
      if (reason.length < 3) return send(res, 400, { message: 'a reason is required', code: 'P0001' })
      const { optionHeld: _held, ...checks } = neg.checks ?? {}
      row.data = { ...row.data, negotiation: { ...row.data.negotiation, [args.p_stay]: { ...neg, steps: neg.steps.filter((x) => x !== 'optionHeld'), checks } } }
      talk(row, { stay: args.p_stay, hotelId: stay.hotelId, kind: 'unblock', side: 'ops', text: reason, byId: user.id, byName: user.full_name })
      notifyOps(row, 'hotel_unblocked', args.p_stay, reason, USERS.agency.id)
      row.version += 1
      return send(res, 200, { ...agencyView(rowWithData(row).data, user), rowVersion: row.version })
    }
    if (rpc[1] === 'my_alert_scope') {
      // Same rule as public.my_alert_scope: the booking team, or an agency without one, sees every group.
      const me = state.profiles.find((p) => p.id === user.id)
      const team = state.profiles.some((p) => p.agency_id === me?.agency_id && p.role === 'client' && p.booking_team)
      return send(res, 200, me?.role !== 'client' || me?.booking_team || !team ? 'all' : 'mine')
    }
    if (rpc[1] === 'agency_people') {
      // Same rules as public.agency_people: the agency itself or operations; names only.
      if (user.role === 'client' && user.agency_id !== args.p_agency) return send(res, 400, { message: 'not allowed', code: 'P0001' })
      return send(res, 200, agencyPeople(args.p_agency))
    }
    if (rpc[1] === 'set_agency_contact') {
      // Same rules as public.set_agency_contact: a member of that agency, chosen by the agency or operations.
      const row = state.reservations.find((r) => r.id === args.p_reservation)
      if (!row || (user.role === 'client' && user.agency_id !== row.agency_id)) return send(res, 400, { message: 'not allowed', code: 'P0001' })
      const to = args.p_member ? agencyPeople(row.agency_id).find((p) => p.id === args.p_member) : null
      if (args.p_member && !to) return send(res, 400, { message: 'agency_contact_not_member', code: 'P0001' })
      const at = new Date().toISOString()
      const history = [...(row.data.agencyContactHistory ?? []), { at, from: row.data.agencyContact?.name, to: to?.name, byName: user.full_name }]
      const { agencyContact: _old, ...rest } = row.data
      row.data = { ...rest, agencyContactHistory: history, ...(to && { agencyContact: { ...to, at, byName: user.full_name } }) }
      row.version += 1
      return send(res, 200, { ...agencyView(rowWithData(row).data, user), rowVersion: row.version })
    }
    if (rpc[1] === 'reopen_rejected_hotel') {
      const row = state.reservations.find((r) => r.id === args.p_reservation)
      const stay = (row?.data.stays ?? []).find((s) => s.id === args.p_stay)
      const rej = row?.data.hotelRejections?.[args.p_stay]
      if (user.role === 'client' || !stay || !rej || rej.hotelId !== stay.hotelId) return send(res, 400, { message: 'not rejected', code: 'P0001' })
      const neg = row.data.negotiation?.[args.p_stay] ?? { steps: [] }
      const { optionHeld: _held, ...checks } = neg.checks ?? {}
      row.data = { ...row.data, negotiation: { ...row.data.negotiation, [args.p_stay]: { ...neg, steps: neg.steps.filter((x) => x !== 'optionHeld'), checks } } }
      talk(row, { stay: args.p_stay, hotelId: stay.hotelId, kind: 'reopen', side: 'ops', text: args.p_text ?? undefined, byId: user.id, byName: user.full_name })
      notifyOps(row, 'hotel_reopened', args.p_stay, args.p_text ?? undefined, USERS.agency.id)
      row.version += 1
      return send(res, 200, { ...agencyView(rowWithData(row).data, user), rowVersion: row.version })
    }
    if (rpc[1] === 'notify_hotel_confirm_due') return send(res, 200, 0)
    if (rpc[1] === 'run_confirm_schedule') return send(res, 200, 0)
    if (rpc[1] === 'answer_request') {
      // Same rules as public.answer_request: the agency answers the hotel's refusal of the current round.
      const row = visible('reservations', user).find((r) => r.id === args.p_reservation)
      if (!row || user.role !== 'client') return send(res, 400, { message: 'not allowed', code: 'P0001' })
      const stay = (row.data.stays ?? []).find((s) => s.id === args.p_stay)
      const list = row.data.requestFollowUps?.[args.p_stay]?.[args.p_key] ?? []
      const base =
        args.p_key === 'note' ? stay?.requestNote?.trim() : args.p_key === 'general' ? row.data.requests?.trim() : stay?.requestTags?.includes(args.p_key) ? args.p_key : undefined
      let sig = base ? `${stay.hotelId ?? ''}|${base}` : undefined
      for (const f of list) if (f.forSig === sig && f.status === 'retry') sig = `${sig}|retry:${f.at}`
      const reply = row.data.negotiation?.[args.p_stay]?.requestReplies?.[args.p_key]
      if (!sig || sig !== args.p_for_sig || reply?.sig !== sig || reply.status === 'accepted' || list.some((f) => f.forSig === sig))
        return send(res, 400, { message: 'nothing to answer for this request', code: 'P0001' })
      if (args.p_status === 'retry' && !args.p_note?.trim()) return send(res, 400, { message: 'note required', code: 'P0001' })
      const entry = { status: args.p_status, note: args.p_note ?? undefined, forSig: sig, at: new Date().toISOString(), byId: user.id, byName: user.full_name }
      const followUps = { ...(row.data.requestFollowUps ?? {}) }
      followUps[args.p_stay] = { ...(followUps[args.p_stay] ?? {}), [args.p_key]: [...list, entry] }
      row.data = { ...row.data, requestFollowUps: followUps }
      row.version += 1
      return send(res, 200, { ...agencyView(rowWithData(row).data, user), rowVersion: row.version })
    }
    if (rpc[1] === 'log_password_reset') {
      const target = state.profiles.find((p) => p.id === args.p_id)
      if (user.role !== 'admin' || !target) return send(res, 400, { message: 'manager only', code: 'P0001' })
      state.member_change_log.unshift({
        id: state.member_change_log.length + 1,
        member_email: target.email,
        changed_by_email: user.email,
        old_agency_id: target.agency_id,
        new_agency_id: target.agency_id,
        old_role: target.role,
        new_role: 'password_reset',
        changed_at: new Date().toISOString(),
      })
      return send(res, 200, target.email)
    }
    if (rpc[1] === 'submit_agency_billing') {
      const agency = state.agencies.find((x) => x.id === user.agency_id)
      if (!agency || user.role !== 'client') return send(res, 400, { message: 'not allowed', code: 'P0001' })
      const at = new Date().toISOString()
      const data = { ...args.p, taxId: String(args.p.taxId).replace(/\D/g, ''), billingEmail: String(args.p.billingEmail).toLowerCase() }
      agency.billing_pending = { ...data, at, byId: user.id, byName: user.full_name }
      agency.billing_log = [...agency.billing_log, { action: 'submitted', at, byName: user.full_name, data }]
      return send(res, 200, agency)
    }
    if (rpc[1] === 'review_agency_billing') {
      const agency = state.agencies.find((x) => x.id === args.p_agency)
      if (user.role === 'client' || !agency?.billing_pending) return send(res, 400, { message: 'not allowed', code: 'P0001' })
      const at = new Date().toISOString()
      if (args.p_approve) {
        const { at: submittedAt, byId: _, byName, ...fields } = agency.billing_pending
        agency.billing = { ...fields, submittedAt, submittedBy: byName, verifiedAt: at, verifiedBy: user.full_name }
        agency.billing_pending = null
      } else {
        agency.billing_pending = { ...agency.billing_pending, rejected: { at, byName: user.full_name, note: args.p_note } }
      }
      agency.billing_log = [...agency.billing_log, { action: args.p_approve ? 'approved' : 'rejected', at, byName: user.full_name, note: args.p_note }]
      return send(res, 200, agency)
    }
    if (rpc[1] === 'create_reservation') {
      const id = `SPM-E2E-${state.reservations.length + 1}`
      const data = { ...args.payload, id, agencyId: user.agency_id ?? 'ag-1', status: 'pending', paid: false, createdAt: new Date().toISOString() }
      const row = { id, agency_id: data.agencyId, status: 'pending', data, version: 0 }
      state.reservations.unshift(row)
      return send(res, 200, rowWithData(row).data)
    }
    if (rpc[1].startsWith('ledger_')) {
      const fail = (message) => send(res, 400, { message, code: 'P0001' })
      const ops = user && user.role !== 'client'
      const files = (v) => (Array.isArray(v) ? v : [])
      if (rpc[1] === 'ledger_add_charge') {
        if (!ops) return fail('operations only')
        const st = ledgerStay(args.p_reservation, args.p_stay)
        if (!st) return fail('hotel not booked yet')
        if (!files(args.p_files).length) return fail('hotel invoice is required')
        if (!(args.p_amount > 0)) return fail('amount')
        const id = ledgerInsert({ ...st.base, kind: 'charge', amount: args.p_amount, status: 'pending', files: args.p_files, note: args.p_note }, user)
        // As finance_recipients(): the agency's finance members are told.
        for (const p of state.profiles.filter((x) => x.agency_id === st.base.agency_id && x.finance))
          state.notifications.push({ id: state.notifications.length + 100, user_id: p.id, reservation_id: st.row.id, kind: 'ledger_charge', detail: { group: st.base.group_name, checkIn: st.base.check_in, stay: args.p_stay, city: st.base.city, amount: args.p_amount }, created_at: new Date().toISOString(), read_at: null })
        return send(res, 200, id)
      }
      const entry = state.hotel_ledger.find((e) => e.id === args.p_id)
      if (rpc[1] === 'ledger_decide_charge') {
        if (!isFinance(user) || entry?.agency_id !== user.agency_id) return fail('finance members only')
        if (entry.kind !== 'charge' || entry.status !== 'pending') return fail('already decided')
        if (!args.p_ok && !String(args.p_note ?? '').trim()) return fail('note required')
        Object.assign(entry, { status: args.p_ok ? 'confirmed' : 'disputed', decided_by: user.id, decided_by_name: user.full_name, decided_at: new Date().toISOString(), decide_note: args.p_note ?? null, email_status: args.p_ok ? 'pending' : null, email_to: null, emailed_at: null })
        return send(res, 200, null)
      }
      if (rpc[1] === 'ledger_resend_proforma') {
        if (!(ops || (isFinance(user) && entry?.agency_id === user.agency_id))) return fail('not allowed')
        if (entry?.kind !== 'charge' || entry.status !== 'confirmed') return fail('not found')
        entry.email_status = 'pending'
        return send(res, 200, null)
      }
      if (rpc[1] === 'ledger_set_finance_email') {
        if (!(user.role === 'admin' || (isFinance(user) && user.agency_id === args.p_agency))) return fail('finance members only')
        const v = String(args.p_email ?? '').trim().toLowerCase() || null
        if (v && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v)) return fail('invalid email')
        const agency = state.agencies.find((x) => x.id === args.p_agency)
        if (!agency) return fail('not found')
        agency.finance_email = v
        return send(res, 200, null)
      }
      if (rpc[1] === 'ledger_answer_dispute') {
        if (!ops) return fail('operations only')
        if (!String(args.p_note ?? '').trim()) return fail('an answer is required')
        if (entry?.kind !== 'charge' || entry.status !== 'disputed') return fail('not disputed')
        Object.assign(entry, { status: 'pending', note: String(args.p_note).trim() })
        return send(res, 200, null)
      }
      if (rpc[1] === 'ledger_add_payment') {
        if (!isFinance(user)) return fail('finance members only')
        const st = ledgerStay(args.p_reservation, args.p_stay)
        if (!st || st.row.agency_id !== user.agency_id) return fail('hotel not booked yet')
        if (!/^\d{4}-\d{2}-\d{2}$/.test(String(args.p_paid_on ?? ''))) return fail('transfer date out of range')
        const used = Number(args.p_credit_used ?? 0)
        if (used > 0 && !files(args.p_agreement_files).length) return fail('agreement with the hotel is required')
        if (used > ledgerCredit(st.base.agency_id, st.base.hotel_id)) return fail('not enough credit')
        return send(res, 200, ledgerInsert({ ...st.base, kind: 'payment', amount: args.p_amount, credit_used: used, status: 'confirmed', files: [], agreement_files: used > 0 ? args.p_agreement_files : [], note: args.p_note, paid_on: args.p_paid_on }, user))
      }
      if (rpc[1] === 'ledger_add_adjust') {
        if (user?.role !== 'admin') return fail('manager only')
        const hotel = state.hotels.find((h) => h.id === args.p_hotel)?.data
        return send(res, 200, ledgerInsert({ agency_id: args.p_agency, hotel_id: args.p_hotel, hotel_name: hotel?.nameEs ?? '', kind: 'adjust', amount: args.p_amount, status: 'confirmed', files: args.p_files, note: args.p_note }, user))
      }
      if (rpc[1] === 'ledger_void') {
        if (!ops || !entry) return fail('operations only')
        if (user.role !== 'admin' && !(entry.kind === 'charge' && ['pending', 'disputed'].includes(entry.status))) return fail('manager only')
        const before = entry.status
        entry.status = 'void'
        if (ledgerCredit(entry.agency_id, entry.hotel_id) < 0) {
          entry.status = before
          return fail('credit already used')
        }
        Object.assign(entry, { decide_note: args.p_note, decided_by_name: user.full_name, decided_at: new Date().toISOString() })
        return send(res, 200, null)
      }
    }
    return send(res, 404, { message: `rpc ${rpc[1]} not mocked` })
  }

  // --- tables ---
  const table = path.match(/^\/rest\/v1\/(\w+)$/)?.[1]
  if (!table || !(table in state)) return send(res, 404, { message: `table ${table} not mocked` })
  const filters = filtersOf(url)
  const single = (req.headers.accept ?? '').includes('vnd.pgrst.object')

  if (req.method === 'GET') {
    const rows = visible(table, user).filter((r) => matches(r, filters)).map((r) => (table === 'reservations' ? { ...rowWithData(r), data: agencyView(rowWithData(r).data, user) } : r))
    if (single) return rows.length === 1 ? send(res, 200, rows[0]) : send(res, 406, { message: 'not single' })
    return send(res, 200, rows)
  }

  if (req.method === 'PATCH') {
    const body = await readBody(req)
    if (state.failNextPatch) {
      const message = state.failNextPatch
      state.failNextPatch = null
      return send(res, 400, { message, code: 'P0001', details: null, hint: null })
    }
    const rows = visible(table, user).filter((r) => matches(r, filters))
    // Like require_release_terms: step 4 is secured only with the email's release days and cancellation terms.
    if (table === 'reservations' && body.data?.negotiation && user.role !== 'client') {
      for (const row of rows)
        for (const [id, n] of Object.entries(body.data.negotiation))
          if (n?.steps?.includes('optionHeld') && !row.data.negotiation?.[id]?.steps?.includes('optionHeld') && (typeof n.release?.days !== 'number' || (n.release?.policy ?? '').trim().length < 3))
            return send(res, 400, { message: 'release_terms_required', code: 'P0001', details: id, hint: null })
    }
    const staffBefore = table === 'reservations' && user.role !== 'client' ? new Map(rows.map((r) => [r.id, r.data.penalties ?? []])) : null
    for (const row of rows) {
      // Like guard_agency_contact: only set_agency_contact() writes the agency's person in charge.
      const kept = table === 'reservations' ? { agencyContact: row.data?.agencyContact, agencyContactHistory: row.data?.agencyContactHistory } : null
      // Like guard_reservation_update: an agency writes back its own copy; the server keeps the confirmations
      // and what it left out of the Moroccan stays.
      const before = table === 'reservations' && user.role === 'client' && body.data ? row.data : null
      Object.assign(row, body)
      if (kept && body.data) {
        delete row.data.agencyContact
        delete row.data.agencyContactHistory
        if (kept.agencyContact) row.data.agencyContact = kept.agencyContact
        if (kept.agencyContactHistory) row.data.agencyContactHistory = kept.agencyContactHistory
      }
      if (before) {
        // Like guard_room_work: operations' records stay as they were.
        for (const k of ['roomWork', 'penalties', 'roomsFinal']) {
          if (before[k] === undefined) delete row.data[k]
          else row.data[k] = before[k]
        }
        row.data.hotelApprovals = before.hotelApprovals
        row.data.hotelRejections = before.hotelRejections
        for (const st of before.stays ?? []) {
          if (!isMorocco(st.city) || !before.negotiation?.[st.id]) continue
          const mine = row.data.negotiation?.[st.id]
          row.data.negotiation = { ...row.data.negotiation, [st.id]: { ...before.negotiation[st.id], paid: mine?.paid, paidAt: mine?.paidAt } }
        }
      }
      if (body.data) {
        delete row.data.rowVersion
        if (table === 'reservations' && user.role !== 'client') row.status = body.data.status ?? row.status
      }
      if ('version' in row) row.version += 1
      if (table === 'reservations' && body.data?.negotiation) ledgerInvoiceCharges(row)
      // Like reservation_notify_penalty: a new penalty goes to the manager, and to the agency unless Moroccan.
      if (table === 'reservations' && staffBefore) {
        const known = new Set((staffBefore.get(row.id) ?? []).map((p) => p.id))
        for (const p of row.data.penalties ?? []) {
          if (known.has(p.id)) continue
          const detail = { group: row.data.groupName, checkIn: row.data.checkIn, city: p.city, stay: p.stayIds?.[0], hotel: p.hotelName, amount: p.amount, currency: p.currency, note: p.reason }
          for (const to of [USERS.admin.id, ...(isMorocco(p.city) ? [] : [USERS.agency.id])])
            state.notifications.push({ id: Math.max(0, ...state.notifications.map((n) => n.id)) + 1, user_id: to, reservation_id: row.id, kind: 'hotel_penalty', detail, created_at: new Date().toISOString(), read_at: null })
        }
      }
    }
    // Like hotel_inquiries_taken: once a hotel takes the stay, a hotel holding rooms is to be told, the rest close.
    if (table === 'hotel_inquiries' && body.status === 'accepted') {
      for (const row of rows)
        for (const other of state.hotel_inquiries)
          if (other.stay_id === row.stay_id && other.id !== row.id && ['asked', 'negotiating'].includes(other.status))
            other.status = other.status === 'negotiating' ? 'to_release' : 'closed'
    }
    const returning = (req.headers.prefer ?? '').includes('return=representation')
    return returning ? send(res, 200, rows.map((r) => ({ version: r.version, id: r.id }))) : send(res, 204)
  }

  if (req.method === 'POST') {
    const body = await readBody(req)
    const items = Array.isArray(body) ? body : [body]
    // Like the unique index on stay_quotes (stay, hotel).
    if (table === 'stay_quotes' && items.some((item) => state.stay_quotes.some((q) => q.stay_id === item.stay_id && q.hotel_id === item.hotel_id)))
      return send(res, 409, { code: '23505', message: 'duplicate key value violates unique constraint' })
    const added =
      table === 'hotel_comments'
        ? items.map((item) => ({
            ...item,
            // Stamped by the server, like the database trigger.
            id: Date.now() + Math.random(),
            author_id: user.id,
            author_name: user.full_name,
            from_ops: user.role !== 'client',
            agency_id: user.role === 'client' ? user.agency_id : item.agency_id,
            created_at: new Date().toISOString(),
          }))
        : table === 'stay_quotes'
          ? items.map((item, i) => {
              // Like the stamp trigger.
              const at = new Date().toISOString()
              return { rates: {}, board: null, vat_included: null, foc_every: null, foc_free: null, block_rooms: null, deposit: null, conditions: '', ...item, id: Date.now() + i, created_at: at, created_by_name: user.full_name, updated_at: at, updated_by_name: user.full_name }
            })
        : table === 'hotel_inquiries'
          ? items.map((item, i) => ({
              ...item,
              // Stamped by the server, like the database trigger.
              id: Date.now() + i,
              status: 'asked',
              asked_at: new Date().toISOString(),
              asked_by_name: user.full_name,
              answered_at: null,
            }))
          : items.map((item) => ({ version: 0, ...(item.id === undefined && { id: Date.now() + Math.random() }), ...item }))
    state[table].push(...added)
    return send(res, 201, added)
  }

  if (req.method === 'DELETE') {
    const gone = new Set(visible(table, user).filter((r) => matches(r, filters)))
    state[table] = state[table].filter((r) => !gone.has(r))
    return send(res, 204)
  }

  return send(res, 405, { message: 'method not mocked' })
}

http
  .createServer((req, res) => {
    handle(req, res).catch((error) => {
      console.error(error)
      send(res, 500, { message: String(error) })
    })
  })
  .listen(PORT, () => console.log(`mock supabase on http://localhost:${PORT}`))
