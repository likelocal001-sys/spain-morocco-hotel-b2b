'use client'

import { useCallback, useEffect, useState } from 'react'
import type { Lang } from './types'

/** Spanish unless this browser chose otherwise (the team works in Spanish). */
export const DEFAULT_LANG: Lang = 'es'
const KEY = 'lang'

export function readSavedLang(): Lang | null {
  try {
    const saved = localStorage.getItem(KEY)
    return saved === 'ko' || saved === 'es' ? saved : null
  } catch {
    return null
  }
}

export function saveLang(lang: Lang) {
  try {
    localStorage.setItem(KEY, lang)
  } catch {
    // Storage blocked: the choice lasts until reload.
  }
}

/** Language for screens outside the signed-in app (login, sign-up…), shared with it. */
export function useSavedLang() {
  const [lang, setLangState] = useState<Lang>(DEFAULT_LANG)
  useEffect(() => {
    const saved = readSavedLang()
    if (saved) setLangState(saved)
  }, [])
  useEffect(() => {
    document.documentElement.lang = lang
  }, [lang])
  const setLang = useCallback((next: Lang) => {
    setLangState(next)
    saveLang(next)
  }, [])
  return [lang, setLang] as const
}
