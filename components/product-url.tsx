'use client'

import { ExternalLink, Languages } from 'lucide-react'
import { useApp } from '@/lib/store'
import { cn } from '@/lib/utils'

const URL_RE = /(https?:\/\/[^\s<>"'()]+[^\s<>"'().,;:!?])/i

/** The page through Google Translate, in French (for the Moroccan team). */
export function frenchTranslateUrl(url: string) {
  return `https://translate.google.com/translate?sl=auto&tl=fr&hl=fr&u=${encodeURIComponent(url)}`
}

/**
 * Text with each http(s) address clickable: the address opens the page in a new tab, the small
 * FR button opens it translated into French.
 */
export function LinkedText({ value, className, compact = false }: { value: string; className?: string; compact?: boolean }) {
  const { t, role } = useApp()
  // The French version is for the Moroccan team; agencies read the page as it is.
  const french = role !== 'client'
  const parts = value.split(URL_RE)
  return (
    <span className={cn('min-w-0 break-words', className)}>
      {parts.map((part, i) =>
        i % 2 === 1 ? (
          <span key={i} className="inline">
            <a
              href={part}
              target="_blank"
              rel="noopener noreferrer"
              title={t.linkOpen}
              className="inline font-mono break-all text-primary underline underline-offset-2"
            >
              {part}
              <ExternalLink className="ml-0.5 inline size-3 shrink-0 align-[-2px]" aria-hidden="true" />
            </a>
            {french && ' '}
            {french && (
            <a
              href={frenchTranslateUrl(part)}
              target="_blank"
              rel="noopener noreferrer"
              title={t.linkFrench}
              aria-label={`${t.linkFrench}: ${part}`}
              className={cn(
                'inline-flex items-center gap-0.5 rounded-sm border border-primary/40 bg-primary/5 px-1 align-baseline font-sans font-semibold text-primary no-underline hover:bg-primary/10',
                compact ? 'text-[9px]' : 'text-[10px]',
              )}
            >
              <Languages className="size-3" aria-hidden="true" />
              FR
            </a>
            )}
          </span>
        ) : (
          part
        ),
      )}
    </span>
  )
}

/** Product link line (title line of the order file). */
export function ProductUrlText({ value, className }: { value: string; className?: string }) {
  return <LinkedText value={value.trim()} className={className} />
}

/** Short link to the tour's product page (first address of the product line), for the booking list. */
export function ProductLinkChip({ value }: { value?: string }) {
  const { t, role } = useApp()
  const url = value?.match(URL_RE)?.[1]
  if (!url) return null
  return (
    <span className="mt-1 inline-flex w-fit flex-wrap items-center gap-1 text-[11px]">
      <a
        href={url}
        target="_blank"
        rel="noopener noreferrer"
        title={url}
        className="inline-flex items-center gap-1 rounded-sm border border-primary/40 px-1.5 py-0.5 font-semibold text-primary hover:bg-primary/10"
      >
        <ExternalLink className="size-3" aria-hidden="true" />
        {t.productPage}
      </a>
      {role !== 'client' && (
        <a
          href={frenchTranslateUrl(url)}
          target="_blank"
          rel="noopener noreferrer"
          title={t.linkFrench}
          aria-label={`${t.linkFrench}: ${url}`}
          className="inline-flex items-center gap-0.5 rounded-sm border border-primary/40 bg-primary/5 px-1 py-0.5 font-semibold text-primary hover:bg-primary/10"
        >
          <Languages className="size-3" aria-hidden="true" />
          FR
        </a>
      )}
    </span>
  )
}
