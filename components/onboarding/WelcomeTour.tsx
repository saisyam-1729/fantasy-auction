'use client'

import { useEffect, useRef, useState } from 'react'
import { useDialogFocus } from '@/hooks/useDialogFocus'
import { createPortal } from 'react-dom'
import { useRouter } from 'next/navigation'
import { Button, cx } from '@/components/ui'
import { useSession } from '@/components/shell/AppShell'
import { VAPID_PUBLIC_KEY, enablePush, isIos, isStandalone, pushSupported } from '@/lib/pushClient'

export const TOUR_KEY = 'welcome-tour-seen'

function seen(): boolean {
  try {
    return window.localStorage.getItem(TOUR_KEY) === '1'
  } catch {
    return false
  }
}

function markSeen() {
  try {
    window.localStorage.setItem(TOUR_KEY, '1')
  } catch {
    // storage blocked: the tour may show again next visit
  }
}

const SLIDES = [
  {
    kicker: 'Welcome',
    title: 'Fantasy cricket with your friends',
    text: 'Build a team of real players, then climb the leaderboard as they score in real matches.',
  },
  {
    kicker: 'Two ways to play',
    title: 'Draft or auction',
    text: 'In a draft you take turns picking players. In an auction everyone bids live from a budget. Either way, no two teams share a player.',
  },
  {
    kicker: 'How you score',
    title: 'Real matches, every night',
    text: 'Your players earn points in the actual matches. Standings update each night, and you can follow your rank on the Boards tab.',
  },
  {
    kicker: 'Stay in the game',
    title: 'Never miss your moment',
    text: 'Alerts tell you when you are outbid, when it is your pick, and when the daily recap lands.',
  },
] as const

/**
 * A short first-run walkthrough, shown once per device to someone with no rooms yet.
 * Skippable at any point; the last step offers alerts and the two ways to get into a room.
 */
export default function WelcomeTour() {
  const router = useRouter()
  const { supabase } = useSession()
  const [open, setOpen] = useState(() => !seen())
  const [step, setStep] = useState(0)
  const [alerts, setAlerts] = useState<'idle' | 'busy' | 'on' | string>('idle')
  const primary = useRef<HTMLButtonElement>(null)
  const dialog = useRef<HTMLDivElement>(null)
  useDialogFocus(dialog, open)

  useEffect(() => {
    if (!open) return
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        markSeen()
        setOpen(false)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => {
      document.body.style.overflow = prev
      window.removeEventListener('keydown', onKey)
    }
  }, [open])

  useEffect(() => {
    if (open) primary.current?.focus()
  }, [open, step])

  if (!open) return null

  const last = step === SLIDES.length - 1
  const slide = SLIDES[step]
  const canAlert = pushSupported() && Boolean(VAPID_PUBLIC_KEY) && !(isIos() && !isStandalone())

  function close(then?: string) {
    markSeen()
    setOpen(false)
    if (then) router.push(then)
  }

  async function turnOn() {
    setAlerts('busy')
    try {
      await enablePush(supabase)
      setAlerts('on')
    } catch (e) {
      setAlerts(e instanceof Error ? e.message : 'Could not turn on alerts.')
    }
  }

  // In a portal: the page's slide-in animation would otherwise become the "screen" that fixed positioning measures against
  return createPortal(
    <div ref={dialog} className="fixed inset-0 z-[60] flex items-end justify-center bg-black/70 p-0 backdrop-blur-sm sm:items-center sm:p-4" role="dialog" aria-modal="true" aria-label="Welcome tour">
      <div className="screen-in w-full max-w-md rounded-t-3xl border border-white/10 bg-slate-900 p-5 pb-[calc(1.25rem+env(safe-area-inset-bottom))] shadow-2xl sm:rounded-3xl sm:pb-5">
        <div className="mb-4 flex items-center justify-between">
          <div className="flex gap-1.5" role="img" aria-label={`Step ${step + 1} of ${SLIDES.length}`}>
            {SLIDES.map((s, i) => (
              <span key={s.kicker} className={cx('h-1.5 rounded-full transition-all', i === step ? 'w-6 bg-emerald-400' : 'w-1.5 bg-white/20')} />
            ))}
          </div>
          <button type="button" onClick={() => close()} className="rounded-lg px-2 py-1 text-sm font-semibold text-slate-400 hover:bg-white/10 hover:text-white">
            Skip
          </button>
        </div>

        <p className="font-display text-sm font-bold uppercase tracking-widest text-emerald-300">{slide.kicker}</p>
        <h2 className="mt-1 text-3xl leading-tight text-white">{slide.title}</h2>
        <p className="mt-3 min-h-[5.5rem] text-[15px] leading-relaxed text-slate-300">{slide.text}</p>

        {last && canAlert && (
          <div className="mb-3">
            <Button tone="ghost" className="w-full" disabled={alerts === 'busy' || alerts === 'on'} onClick={() => void turnOn()}>
              {alerts === 'on' ? 'Alerts are on' : alerts === 'busy' ? 'Turning on…' : 'Turn on alerts'}
            </Button>
            {alerts !== 'idle' && alerts !== 'busy' && alerts !== 'on' && <p className="mt-2 text-xs text-amber-300">{alerts}</p>}
          </div>
        )}
        {last && !canAlert && isIos() && !isStandalone() && (
          <p className="mb-3 rounded-xl bg-white/5 p-3 text-xs text-slate-300">On iPhone, add this site to your Home Screen (Share, then Add to Home Screen) to get alerts.</p>
        )}

        {last ? (
          <div className="grid grid-cols-2 gap-2">
            <Button ref={primary} tone="board" size="lg" onClick={() => close('/events')}>
              Create a room
            </Button>
            <Button tone="ghost" size="lg" onClick={() => close('/join')}>
              Join a room
            </Button>
          </div>
        ) : (
          <div className="flex gap-2">
            {step > 0 && (
              <Button tone="ghost" size="lg" onClick={() => setStep(step - 1)}>
                Back
              </Button>
            )}
            <Button ref={primary} tone="board" size="lg" className="flex-1" onClick={() => setStep(step + 1)}>
              Next
            </Button>
          </div>
        )}
      </div>
    </div>,
    document.body
  )
}
