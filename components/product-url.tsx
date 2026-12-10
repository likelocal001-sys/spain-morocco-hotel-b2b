import { ExternalLink } from 'lucide-react'
import { cn } from '@/lib/utils'

const URL_RE = /(https?:\/\/[^\s<>"']+)/i

/** Product link text with each http(s) address clickable (opens in a new tab). */
export function ProductUrlText({ value, className }: { value: string; className?: string }) {
  const parts = value.trim().split(URL_RE)
  return (
    <span className={cn('min-w-0 break-all', className)}>
      {parts.map((part, i) =>
        i % 2 === 1 ? (
          <a
            key={i}
            href={part}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-0.5 font-mono text-primary underline underline-offset-2"
          >
            {part}
            <ExternalLink className="size-3 shrink-0" aria-hidden="true" />
          </a>
        ) : (
          part
        ),
      )}
    </span>
  )
}
