'use client'

import { createContext, useContext, useEffect, useState, type ReactNode } from 'react'
import InboxBell from '@/components/shell/InboxBell'
import Link from 'next/link'
import { usePathname, useRouter } from 'next/navigation'
import type { SupabaseClient, User } from '@supabase/supabase-js'
import { createClient } from '@/lib/supabase/client'
import { Skeleton, cx } from '@/components/ui'
import { BoardIcon, EventsIcon, HelpIcon, HomeIcon, LeaguesIcon } from '@/components/shell/icons'
import { FeedbackProvider } from '@/components/ui/feedback'
import { clearCachedState } from '@/hooks/useCachedState'
import OfflineBanner from '@/components/shell/OfflineBanner'

type Session = { user: User; supabase: SupabaseClient; username: string }

const SessionContext = createContext<Session | null>(null)

/** The signed-in user and a shared Supabase client. Only valid inside AppShell. */
export function useSession(): Session {
  const s = useContext(SessionContext)
  if (!s) throw new Error('useSession must be used inside AppShell')
  return s
}

const NAV = [
  { href: '/dashboard', label: 'Home', Icon: HomeIcon, match: (p: string) => p === '/dashboard' },
  { href: '/events', label: 'Events', Icon: EventsIcon, match: (p: string) => p.startsWith('/events') || p.startsWith('/draft') || p.startsWith('/room') },
  { href: '/leagues', label: 'Leagues', Icon: LeaguesIcon, match: (p: string) => p.startsWith('/leagues') },
  { href: '/leaderboard', label: 'Boards', Icon: BoardIcon, match: (p: string) => p.startsWith('/leaderboard') },
  { href: '/help', label: 'Help', Icon: HelpIcon, match: (p: string) => p.startsWith('/help') },
]

/**
 * Frame for every signed-in page: checks the session once, then renders the top
 * bar and a width that grows with the screen. Pages read the user with useSession.
 */
export default function AppShell({ children }: { children: ReactNode }) {
  const router = useRouter()
  const pathname = usePathname() ?? ''
  const [supabase] = useState(() => createClient())
  const [session, setSession] = useState<Session | null>(null)

  useEffect(() => {
    let live = true
    void supabase.auth.getUser().then(({ data }) => {
      if (!live) return
      if (!data.user) {
        const next = window.location.pathname + window.location.search + window.location.hash
        router.replace(`/auth?next=${encodeURIComponent(next)}`)
        return
      }
      const u = data.user
      setSession({ user: u, supabase, username: u.user_metadata?.username || u.email?.split('@')[0] || 'you' })
    })
    return () => {
      live = false
    }
  }, [supabase, router])

  // once signed in and idle, get the other tabs ready so switching to them is instant
  const signedIn = Boolean(session)
  useEffect(() => {
    if (!signedIn) return
    const go = () => {
      for (const href of [...NAV.map((n) => n.href), '/profile']) router.prefetch(href)
    }
    const w = window as Window & { requestIdleCallback?: (cb: () => void) => number; cancelIdleCallback?: (id: number) => void }
    if (w.requestIdleCallback) {
      const id = w.requestIdleCallback(go)
      return () => w.cancelIdleCallback?.(id)
    }
    const t = window.setTimeout(go, 1200)
    return () => window.clearTimeout(t)
  }, [signedIn, router])

  async function logout() {
    await supabase.auth.signOut()
    clearCachedState()
    router.push('/auth')
  }

  // Live rooms use the whole screen on a phone: the tab bar steps aside there
  const live = pathname.startsWith('/room/') || pathname.startsWith('/draft/')

  return (
    <div className="app-frame min-h-dvh bg-slate-950 text-slate-100">
      <header className="site-header sticky top-0 z-40 border-b border-white/10 bg-slate-950/95 pt-[env(safe-area-inset-top)] backdrop-blur">
        <div className="mx-auto flex h-14 max-w-[1600px] items-center gap-2 px-3 sm:px-4 lg:px-6">
          <Link href="/dashboard" className="mr-2 flex items-center gap-2 whitespace-nowrap sm:mr-6">
            <span className="brand-badge grid h-8 w-8 place-items-center rounded-lg bg-emerald-500 font-display text-lg font-extrabold text-slate-950">FC</span>
            <span className="sr-only font-display text-xl font-extrabold uppercase tracking-wide text-white sm:not-sr-only">Fantasy Cricket</span>
            <span className="sr-only"> home</span>
          </Link>
          <nav className="hidden flex-1 gap-1 md:flex" aria-label="Main">
            {NAV.map((n) => {
              const active = n.match(pathname)
              return (
                <Link
                  key={n.href}
                  href={n.href}
                  aria-current={active ? 'page' : undefined}
                  className={cx(
                    'flex items-center gap-2 rounded-lg px-3 py-2 font-display text-base font-bold uppercase tracking-wider transition',
                    active ? 'bg-white/10 text-emerald-300' : 'text-slate-300 hover:bg-white/10 hover:text-white'
                  )}
                >
                  <n.Icon />
                  {n.label}
                </Link>
              )
            })}
          </nav>
          <span className="flex-1 md:hidden" />
          {session && <InboxBell supabase={session.supabase} userId={session.user.id} />}
          {session && (
            <Link
              href="/profile"
              aria-current={pathname.startsWith('/profile') ? 'page' : undefined}
              className={cx(
                'flex items-center gap-2 rounded-lg px-1.5 py-1 transition hover:bg-white/10',
                pathname.startsWith('/profile') ? 'text-emerald-300' : 'text-slate-300 hover:text-white'
              )}
            >
              <span aria-hidden="true" className="grid h-8 w-8 place-items-center rounded-full border border-white/20 bg-white/10 font-display text-base font-bold uppercase text-white">
                {session.username.slice(0, 1)}
              </span>
              <span className="hidden max-w-[12rem] truncate text-sm md:block">{session.username}</span>
              <span className="sr-only">Your profile</span>
            </Link>
          )}
          <button
            type="button"
            onClick={() => void logout()}
            className="hidden rounded-lg px-3 py-2 font-display text-sm font-bold uppercase tracking-wider text-slate-300 hover:bg-white/10 hover:text-white md:block"
          >
            Log out
          </button>
        </div>
        {/* auction and draft rooms show their own connection banner */}
        {!pathname.startsWith('/room/') && !pathname.startsWith('/draft/') && <OfflineBanner />}
      </header>
      <main className={cx('screen-in mx-auto max-w-[1600px] px-3 py-4 sm:px-4 sm:py-6 lg:px-6', live ? 'pb-6' : 'pb-24 md:pb-6')}>
        {session ? (
          <SessionContext.Provider value={session}>
            <FeedbackProvider>{children}</FeedbackProvider>
          </SessionContext.Provider>
        ) : (
          <ShellSkeleton />
        )}
      </main>
      {!live && (
        <nav aria-label="Main" className="fixed inset-x-0 bottom-0 z-40 border-t border-white/10 bg-slate-950/95 pb-[env(safe-area-inset-bottom)] backdrop-blur md:hidden">
          <ul className="mx-auto grid max-w-xl grid-cols-5">
            {NAV.map((n) => {
              const active = n.match(pathname)
              return (
                <li key={n.href}>
                  <Link
                    href={n.href}
                    aria-current={active ? 'page' : undefined}
                    className={cx('relative flex min-h-14 flex-col items-center justify-center gap-0.5 text-[11px] font-bold uppercase tracking-wider transition', active ? 'text-emerald-300' : 'text-slate-400 active:text-white')}
                  >
                    {active && <span className="absolute inset-x-5 top-0 h-0.5 rounded-b bg-emerald-400" />}
                    <n.Icon />
                    {n.label}
                  </Link>
                </li>
              )
            })}
          </ul>
        </nav>
      )}
    </div>
  )
}

/** What shows while the session is checked: the page's rough shape, not a blank "Loading…". */
function ShellSkeleton() {
  return (
    <div aria-busy="true" aria-label="Loading" className="space-y-4">
      <Skeleton className="h-10 w-2/3 max-w-sm" />
      <Skeleton className="h-28" />
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <Skeleton className="h-40" />
        <Skeleton className="h-40" />
      </div>
    </div>
  )
}
