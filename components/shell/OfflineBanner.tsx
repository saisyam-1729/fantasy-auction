'use client'

import { useEffect, useState } from 'react'
import { registerServiceWorker } from '@/lib/pushClient'

/**
 * Also registers the service worker, so a page opened with no connection shows a friendly
 * offline page instead of the browser's error.
 *
 * A slim bar under the header while the connection is gone, and a short "back online" once it
 * returns. Pages refresh themselves on the browser's own "online" event.
 */
export default function OfflineBanner() {
  const [state, setState] = useState<'online' | 'offline' | 'back'>('online')

  useEffect(() => {
    // the service worker also serves the offline page; in development it would only get in the way
    if (process.env.NODE_ENV === 'production') void registerServiceWorker()
    let timer = 0
    const onOffline = () => {
      window.clearTimeout(timer)
      setState('offline')
    }
    const onOnline = () => {
      setState((s) => (s === 'offline' ? 'back' : s))
      window.clearTimeout(timer)
      timer = window.setTimeout(() => setState('online'), 2500)
    }
    // already offline when the app opened (an installed app started without signal)
    if (!navigator.onLine) queueMicrotask(onOffline)
    window.addEventListener('offline', onOffline)
    window.addEventListener('online', onOnline)
    return () => {
      window.clearTimeout(timer)
      window.removeEventListener('offline', onOffline)
      window.removeEventListener('online', onOnline)
    }
  }, [])

  if (state === 'online') return null
  return (
    <div
      role="status"
      aria-live="polite"
      className={
        state === 'back'
          ? 'bg-emerald-500/90 px-4 py-1.5 text-center text-sm font-semibold text-slate-950'
          : 'bg-amber-400 px-4 py-1.5 text-center text-sm font-semibold text-slate-950'
      }
    >
      {state === 'back' ? 'Back online' : 'You’re offline. Showing what was last loaded; changes need a connection.'}
    </div>
  )
}
