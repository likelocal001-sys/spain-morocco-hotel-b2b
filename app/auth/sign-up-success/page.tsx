'use client'

import Link from 'next/link'
import { AuthCard } from '@/components/auth/auth-card'
import { buttonVariants } from '@/components/ui/button'
import { authDictionaries } from '@/lib/auth-i18n'
import { useSavedLang } from '@/lib/lang'

export default function SignUpSuccessPage() {
  const [lang, setLang] = useSavedLang()
  const t = authDictionaries[lang]
  return (
    <AuthCard title={t.checkEmailTitle} t={t} lang={lang} setLang={setLang}>
      <p className="text-sm leading-relaxed text-pretty">{t.checkEmailBody}</p>
      <Link href="/auth/login" className={buttonVariants({ variant: 'outline' })}>
        {t.backToLogin}
      </Link>
    </AuthCard>
  )
}
