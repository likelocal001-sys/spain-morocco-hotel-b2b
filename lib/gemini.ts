// Server-only helpers for Google's Gemini API (key in GEMINI_API_KEY).
export const GEMINI = 'https://generativelanguage.googleapis.com/v1beta'

export class GeminiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message)
  }
}

/** Google's own reason (e.g. "RESOURCE_EXHAUSTED: quota exceeded"), short, for the run log. */
export async function geminiError(res: Response, what: string) {
  let reason = ''
  try {
    const body = (await res.json()) as { error?: { status?: string; message?: string } }
    reason = [body.error?.status, body.error?.message?.split('\n')[0]?.slice(0, 160)].filter(Boolean).join(': ')
  } catch {
    // No JSON body.
  }
  return new GeminiError(res.status, `${what} ${res.status}${reason ? ` ${reason}` : ''}`)
}

/**
 * Flash models this key can use, best first: GEMINI_MODEL if set, then stable ones newest first, then
 * previews and lite ones. A model that refuses (no free quota, retired) is skipped for the next one.
 */
export async function modelsToTry(key: string) {
  const res = await fetch(`${GEMINI}/models?pageSize=200`, { headers: { 'x-goog-api-key': key }, signal: AbortSignal.timeout(8000) })
  if (!res.ok) throw await geminiError(res, 'models')
  const { models = [] } = (await res.json()) as {
    models?: { name: string; supportedGenerationMethods?: string[] }[]
  }
  const names = models
    .filter((m) => m.supportedGenerationMethods?.includes('generateContent'))
    .map((m) => m.name.replace(/^models\//, ''))
    .filter((n) => /^gemini-[\d.]+-flash(-lite)?(-latest|-preview[\w-]*)?$/.test(n))
  const version = (n: string) => Number(n.match(/^gemini-([\d.]+)/)?.[1] ?? 0)
  const rank = (n: string) => (n.includes('preview') ? 2 : 0) + (n.includes('lite') ? 1 : 0)
  names.sort((a, b) => rank(a) - rank(b) || version(b) - version(a) || a.length - b.length)
  const preferred = process.env.GEMINI_MODEL
  return [...new Set([...(preferred ? [preferred] : []), ...names])].slice(0, 6)
}

/**
 * A time budget for one request to the AI: each call gets what is left (at most `perCall` ms), so a slow model is
 * abandoned for the next one and the route answers before the platform cuts it off.
 */
export function deadline(totalMs: number, perCall = 25_000) {
  const end = Date.now() + totalMs
  return {
    left: () => end - Date.now(),
    /** An abort signal for the next call, or undefined when the budget is spent. */
    signal: () => {
      const ms = Math.min(perCall, end - Date.now())
      return ms > 1000 ? AbortSignal.timeout(ms) : undefined
    },
  }
}
