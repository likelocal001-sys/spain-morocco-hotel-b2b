'use client'

import { Clock } from 'lucide-react'
import { AuthCard } from '@/components/auth/auth-card'
import { Button } from '@/components/ui/button'
import { createClient } from '@/lib/supabase/client'
import { authDictionaries } from '@/lib/auth-i18n'
import { useSavedLang } from '@/lib/lang'

export function PendingApproval({ email }: { email: string }) {
  const [lang, setLang] = useSavedLang()
  const t = authDictionaries[lang]
  const signOut = async () => {
    await createClient().auth.signOut()
    window.location.href = '/auth/login'
  }

  return (
    <AuthCard title={t.pendingTitle} t={t} lang={lang} setLang={setLang}>
      <div className="flex items-start gap-3 rounded-lg bg-warning/15 p-3 text-sm">
        <Clock className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
        <p className="text-pretty">
          <span className="font-medium">{email}</span> · {t.pendingBody}
        </p>
      </div>
      <div className="flex gap-2">
        <Button className="flex-1" onClick={() => window.location.reload()}>
          {t.reload}
        </Button>
        <Button variant="outline" className="flex-1" onClick={signOut}>
          {t.signOut}
        </Button>
      </div>
    </AuthCard>
  )
}
