/**
 * Shared building blocks, so pages don't restyle cards, buttons and tabs by hand.
 * Tailwind only; no state except Segmented's click handler.
 */
import type { ComponentProps, ReactNode } from 'react'

export function cx(...parts: (string | false | null | undefined)[]): string {
  return parts.filter(Boolean).join(' ')
}

export function Card({ children, className, as: Tag = 'div' }: { children: ReactNode; className?: string; as?: 'div' | 'section' }) {
  return <Tag className={cx('bg-slate-900 border border-white/10 rounded-2xl p-4 sm:p-5 shadow-[inset_0_1px_0_rgba(255,255,255,0.05)]', className)}>{children}</Tag>
}

type Tone = 'primary' | 'auction' | 'draft' | 'board' | 'ghost' | 'danger'
const TONES: Record<Tone, string> = {
  primary: 'bg-white text-slate-950 hover:bg-slate-200',
  auction: 'bg-amber-400 text-slate-950 hover:bg-amber-300',
  draft: 'bg-emerald-500 text-slate-950 hover:bg-emerald-400',
  board: 'bg-white text-slate-950 hover:bg-slate-200',
  ghost: 'bg-white/[0.06] text-slate-100 border border-white/15 hover:bg-white/[0.12]',
  danger: 'bg-red-500/15 text-red-200 border border-red-500/40 hover:bg-red-500/25',
}

export function Button({
  tone = 'ghost',
  size = 'md',
  className,
  ...rest
}: ComponentProps<'button'> & { tone?: Tone; size?: 'sm' | 'md' | 'lg' }) {
  const sizes = { sm: 'min-h-9 px-3.5 py-1.5 text-[13px]', md: 'min-h-11 px-4 py-2 text-[15px]', lg: 'min-h-12 px-5 py-3 text-base' }
  return (
    <button
      type="button"
      {...rest}
      className={cx(
        'rounded-xl font-display font-bold uppercase tracking-wider transition duration-150 disabled:opacity-45 disabled:cursor-not-allowed',
        sizes[size],
        TONES[tone],
        className
      )}
    />
  )
}

/** A row of mutually exclusive tabs. */
export function Segmented<T extends string>({
  value,
  options,
  onChange,
  tone = 'draft',
  className,
  label,
}: {
  value: T
  options: readonly (readonly [T, ReactNode])[]
  onChange: (v: T) => void
  tone?: 'draft' | 'auction' | 'board'
  className?: string
  label?: string
}) {
  const on = { draft: 'bg-emerald-500 text-slate-950', auction: 'bg-amber-400 text-slate-950', board: 'bg-white text-slate-950' }[tone]
  return (
    <div role="tablist" aria-label={label} className={cx('grid gap-1 rounded-xl border border-white/10 bg-slate-950 p-1', className)} style={{ gridTemplateColumns: `repeat(${options.length}, minmax(0, 1fr))` }}>
      {options.map(([v, text]) => (
        <button
          key={v}
          type="button"
          role="tab"
          aria-selected={value === v}
          onClick={() => onChange(v)}
          className={cx('min-h-10 rounded-lg px-2 py-2 font-display text-[15px] font-bold uppercase tracking-wider transition duration-150', value === v ? on : 'text-slate-300 hover:bg-white/10 hover:text-white')}
        >
          {text}
        </button>
      ))}
    </div>
  )
}

const BADGES = {
  green: 'bg-emerald-500/20 text-emerald-300',
  yellow: 'bg-amber-400/20 text-amber-300',
  sky: 'bg-sky-400/20 text-sky-300',
  grey: 'bg-white/10 text-slate-300',
  amber: 'bg-amber-400/20 text-amber-300',
}

export function Badge({ children, tone = 'grey', className }: { children: ReactNode; tone?: keyof typeof BADGES; className?: string }) {
  return <span className={cx('inline-flex items-center rounded-md px-2 py-0.5 text-[11px] font-bold uppercase tracking-wider whitespace-nowrap', BADGES[tone], className)}>{children}</span>
}

/** Page title row: title with an accent bar, optional subtitle and actions on the right. */
export function PageHeader({ title, subtitle, actions }: { title: ReactNode; subtitle?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
      <div className="min-w-0 border-l-4 border-emerald-500 pl-3">
        <h1 className="break-words text-3xl font-extrabold text-white sm:text-4xl">{title}</h1>
        {subtitle && <div className="mt-1 text-xs text-slate-400 sm:text-sm">{subtitle}</div>}
      </div>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </div>
  )
}

/** A shimmering placeholder block, shown while data loads. Size it with className (h-*, w-*). */
export function Skeleton({ className }: { className?: string }) {
  return <div aria-hidden className={cx('skeleton', className)} />
}

/** Rows of placeholder lines for a list that is loading. */
export function SkeletonList({ rows = 3 }: { rows?: number }) {
  return (
    <div aria-busy="true" aria-label="Loading" className="space-y-2">
      {Array.from({ length: rows }, (_, i) => (
        <Skeleton key={i} className="h-14" />
      ))}
    </div>
  )
}

/** A friendly empty state with an optional action. */
export function EmptyState({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="rounded-2xl border border-dashed border-white/15 px-4 py-8 text-center">
      <p className="font-display text-xl font-bold uppercase tracking-wide text-white">{title}</p>
      {children && <p className="mx-auto mt-1 max-w-sm text-sm text-slate-400">{children}</p>}
      {action && <div className="mt-4 flex justify-center">{action}</div>}
    </div>
  )
}

/** A link that looks like a primary button (for navigation that is not a <button>). */
export const linkButtonClass =
  'inline-flex min-h-9 items-center rounded-xl bg-white px-3.5 py-1.5 font-display text-[13px] font-bold uppercase tracking-wider text-slate-950 transition hover:bg-slate-200'

export const inputClass =
  'w-full min-h-11 px-4 py-3 bg-slate-950 border border-slate-700 rounded-xl text-base text-white placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-emerald-500 focus:border-transparent transition'

/**
 * A load that failed. With nothing to show yet it fills the space with a retry; with an older
 * copy on screen (stale) it is a slim notice above it, so the old view stays usable.
 */
export function LoadError({ onRetry, stale = false, what = 'this' }: { onRetry: () => void; stale?: boolean; what?: string }) {
  if (stale) {
    return (
      <div role="alert" className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-sm text-amber-100">
        <span>Couldn’t refresh {what}. Showing what was last loaded.</span>
        <Button size="sm" tone="ghost" onClick={onRetry}>
          Try again
        </Button>
      </div>
    )
  }
  return (
    <div role="alert" className="rounded-2xl border border-dashed border-amber-500/40 px-4 py-8 text-center">
      <p className="font-display text-xl font-bold uppercase tracking-wide text-white">Couldn’t load {what}</p>
      <p className="mx-auto mt-1 max-w-sm text-sm text-slate-300">Check your connection and try again.</p>
      <div className="mt-4 flex justify-center">
        <Button onClick={onRetry}>Try again</Button>
      </div>
    </div>
  )
}
