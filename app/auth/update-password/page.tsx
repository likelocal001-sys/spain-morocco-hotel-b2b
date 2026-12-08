'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useEffect, useState } from 'react'
import { AuthCard } from '@/components/auth/auth-card'
import { Button, buttonVariants } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { createClient } from '@/lib/supabase/client'
import { authDictionaries } from '@/lib/auth-i18n'
import { useSavedLang } from '@/lib/lang'

type State = 'checking' | 'ready' | 'invalid' | 'done'

/**
 * Landing page of the reset email. The link carries the session in the URL fragment
 * (#access_token=…&refresh_token=…&type=recovery, see /auth/reset-request); we sign in with it,
 * clear it from the address bar, and let the member choose a new password.
 */
export default function UpdatePasswordPage() {
  const router = useRouter()
  const [lang, setLang] = useSavedLang()
  const t = authDictionaries[lang]
  const [state, setState] = useState<State>('checking')
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    const supabase = createClient()
    const params = new URLSearchParams(window.location.hash.slice(1))
    const accessToken = params.get('access_token')
    const refreshToken = params.get('refresh_token')
    if (window.location.hash) window.history.replaceState(null, '', window.location.pathname)
    const start = async () => {
      if (params.get('error') || params.get('error_code')) return setState('invalid')
      if (accessToken && refreshToken) {
        const { error: sessionError } = await supabase.auth.setSession({
          access_token: accessToken,
          refresh_token: refreshToken,
        })
        return setState(sessionError ? 'invalid' : 'ready')
      }
      const { data } = await supabase.auth.getUser()
      setState(data.user ? 'ready' : 'invalid')
    }
    void start()
  }, [])

  const onSubmit = async (event: React.FormEvent) => {
    event.preventDefault()
    if (password !== confirm) return setError(t.errMismatch)
    setSaving(true)
    setError(null)
    const { error: updateError } = await createClient().auth.updateUser({ password })
    setSaving(false)
    if (updateError) {
      if (updateError.code === 'weak_password') setError(t.errWeak)
      else if (updateError.code === 'same_password') setError(t.errSamePassword)
      else if (updateError.status === 429) setError(t.errTooMany)
      else setError(t.errReset)
      return
    }
    setState('done')
  }

  if (state === 'checking') {
    return (
      <AuthCard title={t.updateTitle} t={t} lang={lang} setLang={setLang}>
        <p className="text-sm text-muted-foreground">{t.processing}</p>
      </AuthCard>
    )
  }

  if (state === 'invalid') {
    return (
      <AuthCard title={t.authErrorTitle} t={t} lang={lang} setLang={setLang}>
        <p className="text-sm leading-relaxed text-pretty">{t.errResetExpired}</p>
        <Link href="/auth/forgot-password" className={buttonVariants()}>
          {t.requestNewLink}
        </Link>
        <Link href="/auth/login" className={buttonVariants({ variant: 'outline' })}>
          {t.backToLogin}
        </Link>
      </AuthCard>
    )
  }

  if (state === 'done') {
    return (
      <AuthCard title={t.passwordUpdatedTitle} t={t} lang={lang} setLang={setLang}>
        <p className="text-sm leading-relaxed text-pretty">{t.passwordUpdatedBody}</p>
        <Button
          type="button"
          onClick={() => {
            router.replace('/')
            router.refresh()
          }}
        >
          {t.continueToApp}
        </Button>
      </AuthCard>
    )
  }

  return (
    <AuthCard title={t.updateTitle} subtitle={t.updateSubtitle} t={t} lang={lang} setLang={setLang}>
      <form onSubmit={onSubmit} className="flex flex-col gap-4">
        <div className="flex flex-col gap-2">
          <Label htmlFor="password">{t.newPassword}</Label>
          <Input
            id="password"
            type="password"
            autoComplete="new-password"
            required
            minLength={6}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </div>
        <div className="flex flex-col gap-2">
          <Label htmlFor="confirm">{t.confirmPassword}</Label>
          <Input
            id="confirm"
            type="password"
            autoComplete="new-password"
            required
            minLength={6}
            value={confirm}
            onChange={(e) => setConfirm(e.target.value)}
          />
        </div>
        {error && (
          <p role="alert" className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">
            {error}
          </p>
        )}
        <Button type="submit" disabled={saving}>
          {saving ? t.processing : t.saveNewPassword}
        </Button>
      </form>
    </AuthCard>
  )
}
