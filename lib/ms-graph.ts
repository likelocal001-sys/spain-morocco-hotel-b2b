/**
 * Sending email from an Outlook (Microsoft 365) mailbox through Microsoft Graph, with a Microsoft Entra app that
 * has the application permission Mail.Send. Server only.
 *
 *   MS_TENANT_ID, MS_CLIENT_ID, MS_CLIENT_SECRET – the Entra app
 */

export async function graphToken() {
  const { MS_TENANT_ID, MS_CLIENT_ID, MS_CLIENT_SECRET } = process.env
  if (!MS_TENANT_ID || !MS_CLIENT_ID || !MS_CLIENT_SECRET) return undefined
  const res = await fetch(`https://login.microsoftonline.com/${encodeURIComponent(MS_TENANT_ID)}/oauth2/v2.0/token`, {
    method: 'POST',
    body: new URLSearchParams({
      client_id: MS_CLIENT_ID,
      client_secret: MS_CLIENT_SECRET,
      scope: 'https://graph.microsoft.com/.default',
      grant_type: 'client_credentials',
    }),
  })
  if (!res.ok) throw new Error(`graph_token_${res.status}`)
  return ((await res.json()) as { access_token: string }).access_token
}

/** Graph refuses a sendMail request over 4 MB; attachments are base64 (×4/3), so keep the files well under. */
export const GRAPH_ATTACH_BYTES = 2.5 * 1024 * 1024

export async function graphSendMail(
  token: string,
  mail: {
    from: { address: string; name?: string }
    to: string[]
    subject: string
    html: string
    attachments?: { name: string; contentType?: string; base64: string }[]
  },
) {
  const res = await fetch(`https://graph.microsoft.com/v1.0/users/${encodeURIComponent(mail.from.address)}/sendMail`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      message: {
        subject: mail.subject,
        body: { contentType: 'HTML', content: mail.html },
        from: { emailAddress: { address: mail.from.address, name: mail.from.name } },
        toRecipients: mail.to.map((address) => ({ emailAddress: { address } })),
        attachments: (mail.attachments ?? []).map((a) => ({
          '@odata.type': '#microsoft.graph.fileAttachment',
          name: a.name,
          contentType: a.contentType ?? 'application/octet-stream',
          contentBytes: a.base64,
        })),
      },
      saveToSentItems: true,
    }),
  })
  if (!res.ok) throw new Error(`graph_send_${res.status}: ${(await res.text()).slice(0, 200)}`)
}
