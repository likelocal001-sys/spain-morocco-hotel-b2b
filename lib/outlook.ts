/**
 * Outlook on the web compose links. Each staff member is signed in to their own mailbox in the
 * browser, so the draft opens there with recipients, subject and body already filled in.
 *
 * Outlook has changed which compose links it honours over time, and some setups (an installed Outlook
 * app catching the link, several signed-in accounts) land on the inbox instead. Staff can pick another
 * way of opening the draft; the choice is remembered in the browser.
 */
export const OUTLOOK_HOST = 'https://outlook.office.com'
export const OUTLOOK_COMPOSE = `${OUTLOOK_HOST}/mail/deeplink/compose`

export const OUTLOOK_METHODS = ['deeplink', 'mailtouri', 'mailbox0'] as const
export type OutlookMethod = (typeof OUTLOOK_METHODS)[number]

/** Longer links are cut off or refused by Outlook; above this the body is pasted by hand instead. */
export const OUTLOOK_MAX_URL = 7000

export interface OutlookDraft {
  to: string[]
  subject: string
  body: string
}

function query(params: Record<string, string>) {
  return Object.entries(params)
    .filter(([, v]) => v)
    .map(([k, v]) => `${k}=${encodeURIComponent(v)}`)
    .join('&')
}

function build(method: OutlookMethod, to: string, subject: string, body: string) {
  switch (method) {
    case 'mailtouri': {
      // The form Outlook itself registers as the browser's handler for email links.
      const mailto = `mailto:${to}?${query({ subject, body })}`
      return `${OUTLOOK_COMPOSE}?${query({ mailtouri: mailto })}`
    }
    case 'mailbox0':
      return `${OUTLOOK_HOST}/mail/0/deeplink/compose?${query({ to, subject, body })}`
    default:
      return `${OUTLOOK_COMPOSE}?${query({ to, subject, body })}`
  }
}

/**
 * The compose link for a draft. When the full link is too long, the body is left out
 * (`bodyIncluded: false`) and has to be pasted from the clipboard.
 */
export function outlookCompose(draft: OutlookDraft, method: OutlookMethod = 'deeplink'): { url: string; bodyIncluded: boolean } {
  const to = draft.to.map((x) => x.trim()).filter(Boolean).join(',')
  const body = draft.body.replace(/\r\n/g, '\n')
  const full = build(method, to, draft.subject, body)
  if (full.length <= OUTLOOK_MAX_URL) return { url: full, bodyIncluded: true }
  return { url: build(method, to, draft.subject, ''), bodyIncluded: false }
}

const KEY = 'outlook-method'

export function savedOutlookMethod(): OutlookMethod {
  try {
    const v = localStorage.getItem(KEY)
    return (OUTLOOK_METHODS as readonly string[]).includes(v ?? '') ? (v as OutlookMethod) : 'deeplink'
  } catch {
    return 'deeplink'
  }
}

export function saveOutlookMethod(method: OutlookMethod) {
  try {
    localStorage.setItem(KEY, method)
  } catch {
    // Storage blocked (private window): the choice lasts for this page only.
  }
}
