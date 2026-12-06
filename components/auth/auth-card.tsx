'use client'

import { BrandLogo } from '@/components/brand-logo'
import { LANG_OPTIONS, LangSwitch } from '@/components/app-header'
import type { AuthDict } from '@/lib/auth-i18n'
import type { Lang } from '@/lib/types'

export function AuthCard({
  title,
  subtitle,
  t,
  lang,
  setLang,
  children,
}: {
  title: string
  subtitle?: string
  t: AuthDict
  lang: Lang
  setLang: (lang: Lang) => void
  children: React.ReactNode
}) {
  return (
    <main className="flex min-h-dvh items-center justify-center px-4 py-10">
      <div className="flex w-full max-w-sm flex-col gap-8">
        <div className="flex flex-col gap-3 border-b border-foreground/15 pb-4">
          <div className="flex justify-end">
            <LangSwitch label={t.langLabel} value={lang} onChange={setLang} options={LANG_OPTIONS} />
          </div>
          <div className="flex items-center gap-3">
            <BrandLogo className="h-9" />
            <div className="border-l border-foreground/15 pl-3 leading-tight">
              <p className="font-serif text-xl font-bold tracking-tight">
                SPAIN <span className="text-brand">HOTEL DESK</span>
              </p>
              <p className="mt-0.5 text-xs text-muted-foreground">{t.tagline}</p>
            </div>
          </div>
        </div>
        <section className="flex flex-col gap-5">
          <div className="flex flex-col gap-1">
            <h1 className="font-serif text-2xl font-bold text-balance">{title}</h1>
            {subtitle && <p className="text-sm text-muted-foreground text-pretty">{subtitle}</p>}
          </div>
          {children}
        </section>
      </div>
    </main>
  )
}

