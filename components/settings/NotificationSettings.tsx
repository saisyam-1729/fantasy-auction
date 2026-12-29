'use client'

import { useCallback, useEffect, useState } from 'react'
import { useSession } from '@/components/shell/AppShell'
import { Button, Card, cx } from '@/components/ui'
import {
  VAPID_PUBLIC_KEY,
  currentSubscription,
  disablePush,
  enablePush,
  isIos,
  isStandalone,
  pushSupported,
  registerServiceWorker,
  type PushPrefs,
} from '@/lib/pushClient'

type InstallEvent = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: string }> }

const KINDS: { key: keyof PushPrefs; label: string; hint: string }[] = [
  { key: 'turn', label: 'It’s my pick', hint: 'When you’re on the clock in a draft, or someone @mentions you in draft chat' },
  { key: 'auction', label: 'Auction alerts', hint: 'When you’re outbid, win a lot, a player on your list comes up, an auction goes live, or someone @mentions you' },
  { key: 'recap', label: 'Daily recap', hint: 'Your rank and points after each nightly update' },
  { key: 'waivers', label: 'Waivers and trades', hint: 'Waiver results and trade offers' },
]

/** Home card: install the app, turn notifications on or off for this device, and choose which ones. */
export default function NotificationSettings() {
  const { supabase } = useSession()
  const [ready, setReady] = useState(false)
  const [endpoint, setEndpoint] = useState<string | null>(null)
  const [prefs, setPrefs] = useState<PushPrefs | null>(null)
  const [installEvent, setInstallEvent] = useState<InstallEvent | null>(null)
  const [installed, setInstalled] = useState(false)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')

  const load = useCallback(async () => {
    const sub = await currentSubscription()
    setEndpoint(sub?.endpoint ?? null)
    if (sub) {
      const { data } = await supabase.rpc('push_get_prefs', { p_endpoint: sub.endpoint })
      setPrefs((data as PushPrefs | null) ?? { turn: true, recap: true, waivers: true, auction: true })
    } else {
      setPrefs(null)
    }
  }, [supabase])

  useEffect(() => {
    let live = true
    void (async () => {
      await registerServiceWorker()
      await load()
      if (live) {
        setInstalled(isStandalone())
        setReady(true)
      }
    })()
    const onPrompt = (e: Event) => {
      e.preventDefault()
      setInstallEvent(e as InstallEvent)
    }
    const onInstalled = () => {
      setInstallEvent(null)
      setInstalled(true)
    }
    window.addEventListener('beforeinstallprompt', onPrompt)
    window.addEventListener('appinstalled', onInstalled)
    return () => {
      live = false
      window.removeEventListener('beforeinstallprompt', onPrompt)
      window.removeEventListener('appinstalled', onInstalled)
    }
  }, [load])

  if (!ready) return null

  const supported = pushSupported()
  const needsInstallFirst = isIos() && !installed // iPhones allow notifications only for apps on the Home Screen
  const canInstall = installEvent != null && !installed

  async function toggle() {
    setBusy(true)
    setMessage('')
    try {
      if (endpoint) await disablePush(supabase)
      else await enablePush(supabase)
      await load()
    } catch (e) {
      setMessage(e instanceof Error ? e.message : 'Something went wrong.')
    }
    setBusy(false)
  }

  async function setPref(key: keyof PushPrefs, on: boolean) {
    if (!endpoint || !prefs) return
    const next = { ...prefs, [key]: on }
    setPrefs(next)
    const { error } = await supabase.rpc('push_set_prefs', { p_endpoint: endpoint, p_turn: next.turn, p_recap: next.recap, p_waivers: next.waivers, p_auction: next.auction })
    if (error) setMessage(error.message)
  }

  return (
    <Card as="section">
      <h2 className="mb-3 text-sm font-semibold uppercase tracking-wide text-slate-400">App and notifications</h2>

      <div className="space-y-3 text-sm">
        {canInstall && (
          <div className="flex items-center justify-between gap-3">
            <span className="text-slate-200">Add it to your home screen</span>
            <Button
              size="sm"
              tone="board"
              onClick={() => {
                void installEvent!.prompt()
                setInstallEvent(null)
              }}
            >
              Install
            </Button>
          </div>
        )}
        {installed && <p className="text-xs text-emerald-300">✓ Installed on this device</p>}
        {!installed && !canInstall && isIos() && (
          <p className="text-xs text-slate-300">
            On iPhone: open this site in Safari, tap <b>Share</b>, then <b>Add to Home Screen</b>. Then open the app from there to turn on notifications.
          </p>
        )}

        {!supported || !VAPID_PUBLIC_KEY ? (
          <p className="text-xs text-slate-400">
            {!supported ? 'This browser can’t show notifications.' : 'Notifications aren’t set up on this server yet.'}
          </p>
        ) : needsInstallFirst ? null : (
          <>
            <div className="flex items-center justify-between gap-3">
              <span className="text-slate-200">Notifications on this device</span>
              <Button size="sm" tone={endpoint ? 'ghost' : 'draft'} disabled={busy} onClick={() => void toggle()}>
                {endpoint ? 'Turn off' : 'Turn on'}
              </Button>
            </div>
            {endpoint && prefs && (
              <ul className="space-y-2 rounded-xl border border-white/10 bg-white/5 p-3">
                {KINDS.map((k) => (
                  <li key={k.key}>
                    <label className="flex cursor-pointer items-start gap-3">
                      <input type="checkbox" checked={prefs[k.key]} onChange={(e) => void setPref(k.key, e.target.checked)} className="mt-1 h-4 w-4 accent-emerald-500" />
                      <span>
                        <span className="block text-slate-100">{k.label}</span>
                        <span className="block text-xs text-slate-400">{k.hint}</span>
                      </span>
                    </label>
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
        {message && <p className={cx('text-xs', 'text-red-300')}>{message}</p>}
      </div>
    </Card>
  )
}
