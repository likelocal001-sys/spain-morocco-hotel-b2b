'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useEffect, useState } from 'react'
import { AuthCard } from '@/components/auth/auth-card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { createClient } from '@/lib/supabase/client'
import { authDictionaries } from '@/lib/auth-i18n'
import { useSavedLang } from '@/lib/lang'

export default function LoginPage() {
  const router = useRouter()
  const [lang, setLang] = useSavedLang()
  const t = authDictionaries[lang]
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)

  // A reset link that fell back to the site root lands here (the proxy keeps the #fragment): finish it.
  useEffect(() => {
    if (/[#&]type=recovery/.test(window.location.hash)) router.replace(`/auth/update-password${window.location.hash}`)
  }, [router])

  const onSubmit = async (event: React.FormEvent) => {
    event.preventDefault()
    setLoading(true)
    setError(null)
    const { error: signInError } = await createClient().auth.signInWithPassword({ email, password })
    if (signInError) {
      if (signInError.code === 'email_not_confirmed') {
        setError(t.errNotConfirmed)
      } else if (signInError.status === 429) {
        setError(t.errTooMany)
      } else if (signInError.code === 'invalid_credentials') {
        setError(t.errBadCredentials)
      } else {
        setError(t.errLogin)
      }
      setLoading(false)
      return
    }
    router.replace('/')
    router.refresh()
  }

  return (
    <AuthCard title={t.loginTitle} subtitle={t.loginSubtitle} t={t} lang={lang} setLang={setLang}>
      <form onSubmit={onSubmit} className="flex flex-col gap-4">
        <div className="flex flex-col gap-2">
          <Label htmlFor="email">{t.email}</Label>
          <Input
            id="email"
            type="email"
            autoComplete="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
        </div>
        <div className="flex flex-col gap-2">
          <div className="flex items-center justify-between gap-2">
            <Label htmlFor="password">{t.password}</Label>
            <Link
              href="/auth/forgot-password"
              className="text-xs font-medium text-primary underline-offset-4 hover:underline"
            >
              {t.forgotLink}
            </Link>
          </div>
          <Input
            id="password"
            type="password"
            autoComplete="current-password"
            required
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </div>
        {error && (
          <p role="alert" className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">
            {error}
          </p>
        )}
        <Button type="submit" disabled={loading}>
          {loading ? t.loggingIn : t.loginButton}
        </Button>
      </form>
      <p className="text-center text-sm text-muted-foreground">
        {`${t.noAccount} `}
        <Link href="/auth/sign-up" className="font-medium text-primary underline-offset-4 hover:underline">
          {t.signUpLink}
        </Link>
      </p>
    </AuthCard>
  )
}
