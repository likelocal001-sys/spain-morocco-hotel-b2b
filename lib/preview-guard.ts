/**
 * Read-only switch for the manager's "view as staff" preview. While it is on, every request
 * that would change data is answered locally with an error and never reaches the server.
 */
let readOnly = false
let onBlocked: (() => void) | undefined

export function setPreviewReadOnly(on: boolean, blocked?: () => void) {
  readOnly = on
  onBlocked = on ? blocked : undefined
}

export const isPreviewReadOnly = () => readOnly

/** Requests that only read: plain reads, sign-in upkeep, download links and read-only functions. */
export function isReadRequest(url: string, method = 'GET') {
  const m = method.toUpperCase()
  if (m === 'GET' || m === 'HEAD' || m === 'OPTIONS') return true
  return (
    url.includes('/auth/v1/') ||
    url.includes('/storage/v1/object/sign/') ||
    /\/rest\/v1\/rpc\/visible_hotels(\?|$)/.test(url)
  )
}

const urlOf = (input: RequestInfo | URL) =>
  typeof input === 'string' ? input : input instanceof URL ? input.href : input.url

export const guardedFetch: typeof fetch = (input, init) => {
  const method = init?.method ?? (typeof input === 'object' && 'method' in input ? input.method : 'GET')
  if (readOnly && !isReadRequest(urlOf(input), method)) {
    onBlocked?.()
    return Promise.resolve(
      new Response(JSON.stringify({ message: 'Preview mode: read only', code: 'PREVIEW' }), {
        status: 403,
        headers: { 'content-type': 'application/json' },
      }),
    )
  }
  return fetch(input, init)
}
