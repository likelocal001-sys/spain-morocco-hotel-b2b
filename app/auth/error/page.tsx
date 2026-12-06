'use client'

import Link from 'next/link'
import { AuthCard } from '@/components/auth/auth-card'
import { buttonVariants } from '@/components/ui/button'
import { authDictionaries } from '@/lib/auth-i18n'
import { useSavedLang } from '@/lib/lang'

export default function AuthErrorPage() {
  const [lang, setLang] = useSavedLang()
  const t = authDictionaries[lang]
  return (
    <AuthCard title={t.authErrorTitle} t={t} lang={lang} setLang={setLang}>
      <p className="text-sm text-pretty">{t.authErrorBody}</p>
      <Link href="/auth/login" className={buttonVariants()}>
        {t.backToLogin}
      </Link>
    </AuthCard>
  )
}
