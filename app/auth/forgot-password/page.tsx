'use client'

import Link from 'next/link'
import { useState } from 'react'
import { AuthCard } from '@/components/auth/auth-card'
import { Button, buttonVariants } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { authDictionaries } from '@/lib/auth-i18n'
import { useSavedLang } from '@/lib/lang'

export default function ForgotPasswordPage() {
  const [lang, setLang] = useSavedLang()
  const t = authDictionaries[lang]
  const [email, setEmail] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const [sent, setSent] = useState(false)

  const onSubmit = async (event: React.FormEvent) => {
    event.preventDefault()
    setLoading(true)
    setError(null)
    const res = await fetch('/auth/reset-request', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email }),
    }).catch(() => null)
    setLoading(false)
    if (res?.ok) {
      setSent(true)
      return
    }
    setError(res?.status === 429 ? t.errTooMany : t.errReset)
  }

  if (sent) {
    return (
      <AuthCard title={t.checkEmailTitle} t={t} lang={lang} setLang={setLang}>
        <p className="text-sm leading-relaxed text-pretty">{t.resetSentBody}</p>
        <Link href="/auth/login" className={buttonVariants({ variant: 'outline' })}>
          {t.backToLogin}
        </Link>
      </AuthCard>
    )
  }

  return (
    <AuthCard title={t.forgotTitle} subtitle={t.forgotSubtitle} t={t} lang={lang} setLang={setLang}>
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
        {error && (
          <p role="alert" className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">
            {error}
          </p>
        )}
        <Button type="submit" disabled={loading}>
          {loading ? t.processing : t.sendResetLink}
        </Button>
      </form>
      <p className="text-center text-sm text-muted-foreground">
        <Link href="/auth/login" className="font-medium text-primary underline-offset-4 hover:underline">
          {t.backToLogin}
        </Link>
      </p>
    </AuthCard>
  )
}
