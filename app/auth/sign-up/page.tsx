'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useState } from 'react'
import { AuthCard } from '@/components/auth/auth-card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { createClient } from '@/lib/supabase/client'
import { authDictionaries } from '@/lib/auth-i18n'
import { useSavedLang } from '@/lib/lang'

export default function SignUpPage() {
  const router = useRouter()
  const [lang, setLang] = useSavedLang()
  const t = authDictionaries[lang]
  const [form, setForm] = useState({ fullName: '', company: '', email: '', password: '', confirm: '' })
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)

  const update = (key: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement>) =>
    setForm((prev) => ({ ...prev, [key]: e.target.value }))

  const onSubmit = async (event: React.FormEvent) => {
    event.preventDefault()
    if (form.password !== form.confirm) {
      setError(t.errMismatch)
      return
    }
    setLoading(true)
    setError(null)
    const { data, error: signUpError } = await createClient().auth.signUp({
      email: form.email,
      password: form.password,
      options: {
        emailRedirectTo:
          process.env.NODE_ENV === 'development' && process.env.NEXT_PUBLIC_DEV_SUPABASE_REDIRECT_URL
            ? process.env.NEXT_PUBLIC_DEV_SUPABASE_REDIRECT_URL
            : `${window.location.origin}/auth/callback`,
        data: { full_name: form.fullName.trim(), company: form.company.trim() },
      },
    })
    if (signUpError) {
      if (signUpError.code === 'weak_password') {
        setError(t.errWeak)
      } else if (signUpError.status === 429) {
        setError(t.errTooMany)
      } else if (signUpError.code === 'email_address_invalid') {
        setError(t.errEmailInvalid)
      } else {
        setError(t.errSignUp)
      }
      setLoading(false)
      return
    }
    // Supabase returns a user with no identities (and sends no email) when the address is already registered.
    if (data.user && data.user.identities?.length === 0) {
      setError(t.errRegistered)
      setLoading(false)
      return
    }
    router.push('/auth/sign-up-success')
  }

  return (
    <AuthCard title={t.signUpTitle} subtitle={t.signUpSubtitle} t={t} lang={lang} setLang={setLang}>
      <form onSubmit={onSubmit} className="flex flex-col gap-4">
        <div className="flex flex-col gap-2">
          <Label htmlFor="fullName">{t.fullName}</Label>
          <Input id="fullName" required autoComplete="name" value={form.fullName} onChange={update('fullName')} />
        </div>
        <div className="flex flex-col gap-2">
          <Label htmlFor="company">{t.company}</Label>
          <Input
            id="company"
            required
            autoComplete="organization"
            value={form.company}
            onChange={update('company')}
          />
        </div>
        <div className="flex flex-col gap-2">
          <Label htmlFor="email">{t.email}</Label>
          <Input id="email" type="email" required autoComplete="email" value={form.email} onChange={update('email')} />
        </div>
        <div className="flex flex-col gap-2">
          <Label htmlFor="password">{t.password}</Label>
          <Input
            id="password"
            type="password"
            required
            minLength={6}
            autoComplete="new-password"
            value={form.password}
            onChange={update('password')}
          />
        </div>
        <div className="flex flex-col gap-2">
          <Label htmlFor="confirm">{t.confirmPassword}</Label>
          <Input
            id="confirm"
            type="password"
            required
            minLength={6}
            autoComplete="new-password"
            value={form.confirm}
            onChange={update('confirm')}
          />
        </div>
        {error && (
          <p role="alert" className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">
            {error}
          </p>
        )}
        <Button type="submit" disabled={loading}>
          {loading ? t.processing : t.signUpButton}
        </Button>
      </form>
      <p className="text-center text-sm text-muted-foreground">
        {`${t.haveAccount} `}
        <Link href="/auth/login" className="font-medium text-primary underline-offset-4 hover:underline">
          {t.loginLink}
        </Link>
      </p>
    </AuthCard>
  )
}
