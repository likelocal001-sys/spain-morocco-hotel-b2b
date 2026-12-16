// Test users shared by the stand-in Supabase server and the browser tests.

export const USERS = {
  admin: { id: '11111111-1111-4111-8111-111111111111', email: 'ops@test.local', full_name: 'Ops Uno', role: 'admin', agency_id: null },
  agency: { id: '22222222-2222-4222-8222-222222222222', email: 'agency@test.local', full_name: 'Agency Kim', role: 'client', agency_id: 'ag-1' },
  // A staff member: the manager can preview their screen, and they clock in and out.
  staff: { id: '33333333-3333-4333-8333-333333333333', email: 'said@test.local', full_name: 'Said', role: 'staff', agency_id: null },
}

const b64url = (obj) => Buffer.from(JSON.stringify(obj)).toString('base64url')
export function tokenFor(user) {
  return `${b64url({ alg: 'HS256', typ: 'JWT' })}.${b64url({ sub: user.id, email: user.email, role: 'authenticated', aud: 'authenticated', exp: 4102444800 })}.sig`
}
