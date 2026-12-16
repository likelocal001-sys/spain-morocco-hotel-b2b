'use client'

const KEY = 'attendance-device'

/**
 * This browser's attendance key, kept on the PC. The server stores only its hash and lets a person clock
 * in or out only from a key registered for them. Clearing the browser's data makes a new key (a new
 * device for the manager to approve).
 */
export function deviceToken(): string | null {
  try {
    let token = localStorage.getItem(KEY)
    if (!token) {
      const bytes = crypto.getRandomValues(new Uint8Array(24))
      token = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
      localStorage.setItem(KEY, token)
    }
    return token
  } catch {
    return null
  }
}
