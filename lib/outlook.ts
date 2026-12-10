/**
 * Outlook on the web compose links. Each staff member is signed in to their own mailbox in the
 * browser, so the draft opens there with recipients, subject and body already filled in.
 */
export const OUTLOOK_COMPOSE = 'https://outlook.office.com/mail/deeplink/compose'

/** Longer links are cut off or refused by Outlook; above this the body is pasted by hand instead. */
export const OUTLOOK_MAX_URL = 7000

export interface OutlookDraft {
  to: string[]
  subject: string
  body: string
}

function composeUrl(params: Record<string, string>) {
  const query = Object.entries(params)
    .filter(([, v]) => v)
    .map(([k, v]) => `${k}=${encodeURIComponent(v)}`)
    .join('&')
  return query ? `${OUTLOOK_COMPOSE}?${query}` : OUTLOOK_COMPOSE
}

/**
 * The compose link for a draft. When the full link is too long, the body is left out
 * (`bodyIncluded: false`) and has to be copied to the clipboard for pasting.
 */
export function outlookCompose(draft: OutlookDraft): { url: string; bodyIncluded: boolean } {
  const to = draft.to.map((x) => x.trim()).filter(Boolean).join(',')
  const full = composeUrl({ to, subject: draft.subject, body: draft.body.replace(/\r\n/g, '\n') })
  if (full.length <= OUTLOOK_MAX_URL) return { url: full, bodyIncluded: true }
  return { url: composeUrl({ to, subject: draft.subject }), bodyIncluded: false }
}
