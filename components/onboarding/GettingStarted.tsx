'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { useSession } from '@/components/shell/AppShell'
import { Button, Card, cx } from '@/components/ui'
import { VAPID_PUBLIC_KEY, currentSubscription, enablePush, isIos, isStandalone, pushSupported } from '@/lib/pushClient'

const KEY = 'getting-started-dismissed'

function dismissed(): boolean {
  try {
    return window.localStorage.getItem(KEY) === '1'
  } catch {
    return false
  }
}

function Tick({ done }: { done: boolean }) {
  return (
    <span aria-hidden className={cx('grid h-6 w-6 shrink-0 place-items-center rounded-full border text-xs font-bold', done ? 'border-emerald-400 bg-emerald-400 text-slate-950' : 'border-white/25 text-transparent')}>
      ✓
    </span>
  )
}

/**
 * Home checklist for a new player: it ticks itself off as you go (a room joined, alerts on,
 * app installed) and goes away when everything is done or when it is dismissed on this device.
 */
export default function GettingStarted({ hasRoom }: { hasRoom: boolean }) {
  const { supabase } = useSession()
  // Home only renders this after its data has loaded in the browser, so reading storage here is safe.
  const [hidden, setHidden] = useState(dismissed)
  const [alertsOn, setAlertsOn] = useState<boolean | null>(null)
  const [installed, setInstalled] = useState(false)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')

  useEffect(() => {
    let live = true
    void (async () => {
      const sub = await currentSubscription()
      if (!live) return
      setAlertsOn(Boolean(sub))
      setInstalled(isStandalone())
    })()
    return () => {
      live = false
    }
  }, [])

  const alertsAvailable = pushSupported() && Boolean(VAPID_PUBLIC_KEY)
  const canAlert = alertsAvailable && !(isIos() && !isStandalone())
  const steps = [{ key: 'room', done: hasRoom }, ...(alertsAvailable ? [{ key: 'alerts', done: alertsOn === true }] : []), { key: 'install', done: installed }]
  const doneCount = steps.filter((s) => s.done).length
  if (hidden || alertsOn === null || doneCount === steps.length) return null

  async function turnOn() {
    setBusy(true)
    setMessage('')
    try {
      await enablePush(supabase)
      setAlertsOn(true)
    } catch (e) {
      setMessage(e instanceof Error ? e.message : 'Could not turn on alerts.')
    }
    setBusy(false)
  }

  const done = (k: string) => steps.find((s) => s.key === k)?.done ?? false
  const row = 'flex items-center gap-3 rounded-xl border border-white/10 bg-slate-900/40 p-3'
  const title = (k: string) => cx('block font-semibold', done(k) ? 'text-slate-400 line-through' : 'text-white')

  return (
    <Card as="section" className="mb-4 border-emerald-400/30">
      <div className="mb-3 flex items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold text-white">Welcome. Here’s how to get going</h2>
          <p className="text-sm text-slate-300">
            {doneCount} of {steps.length} done. The full guide is always under Help.
          </p>
        </div>
        <button
          type="button"
          onClick={() => {
            try {
              window.localStorage.setItem(KEY, '1')
            } catch {
              // storage blocked: it will just show again next time
            }
            setHidden(true)
          }}
          className="shrink-0 rounded-lg px-2 py-1 text-sm text-slate-300 hover:bg-white/10"
          aria-label="Dismiss the guide"
        >
          ✕
        </button>
      </div>
      <div className="mb-3 h-1.5 overflow-hidden rounded-full bg-white/10" role="progressbar" aria-label="Setup progress" aria-valuemin={0} aria-valuemax={steps.length} aria-valuenow={doneCount}>
        <div className="h-full rounded-full bg-emerald-400 transition-all" style={{ width: `${(doneCount / steps.length) * 100}%` }} />
      </div>

      <ol className="space-y-2">
        <li className={row}>
          <Tick done={done('room')} />
          <span className="min-w-0 flex-1">
            <span className={title('room')}>Play your first room</span>
            <span className="block text-xs text-slate-400">Pick an event and create a room, or join a friend’s with their code.</span>
          </span>
          {!done('room') && (
            <span className="flex shrink-0 gap-2">
              <Link href="/events">
                <Button size="sm" tone="board">
                  Create
                </Button>
              </Link>
              <Link href="/join">
                <Button size="sm">Join</Button>
              </Link>
            </span>
          )}
        </li>

        {alertsAvailable && (
          <li className={row}>
            <Tick done={done('alerts')} />
            <span className="min-w-0 flex-1">
              <span className={title('alerts')}>Turn on alerts</span>
              <span className="block text-xs text-slate-400">{isIos() && !isStandalone() ? 'On iPhone, add the app to your Home Screen first.' : 'Hear about it when you’re outbid or on the clock.'}</span>
              {message && <span className="mt-1 block text-xs text-amber-300">{message}</span>}
            </span>
            {!done('alerts') && canAlert && (
              <Button size="sm" tone="draft" disabled={busy} onClick={() => void turnOn()}>
                {busy ? '…' : 'Turn on'}
              </Button>
            )}
          </li>
        )}

        <li className={row}>
          <Tick done={done('install')} />
          <span className="min-w-0 flex-1">
            <span className={title('install')}>Add it to your home screen</span>
            <span className="block text-xs text-slate-400">{isIos() ? 'Share, then Add to Home Screen.' : 'Use the Install button further down this page.'}</span>
          </span>
        </li>
      </ol>
    </Card>
  )
}
