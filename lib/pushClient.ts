/**
 * Browser side of notifications: the service worker, the push subscription, and saving it
 * for the signed-in user. Everything here runs only in the browser.
 */
import type { SupabaseClient } from '@supabase/supabase-js'

export type PushPrefs = { turn: boolean; recap: boolean; waivers: boolean; auction: boolean }

export const VAPID_PUBLIC_KEY = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY ?? ''

export function pushSupported(): boolean {
  return typeof window !== 'undefined' && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window
}

/** Running as an installed app (home-screen icon) rather than in a browser tab. */
export function isStandalone(): boolean {
  if (typeof window === 'undefined') return false
  return window.matchMedia('(display-mode: standalone)').matches || (navigator as Navigator & { standalone?: boolean }).standalone === true
}

export function isIos(): boolean {
  return typeof navigator !== 'undefined' && /iphone|ipad|ipod/i.test(navigator.userAgent)
}

function toKey(base64Url: string): Uint8Array<ArrayBuffer> {
  const pad = '='.repeat((4 - (base64Url.length % 4)) % 4)
  const raw = atob((base64Url + pad).replace(/-/g, '+').replace(/_/g, '/'))
  const out = new Uint8Array(new ArrayBuffer(raw.length))
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i)
  return out
}

export async function registerServiceWorker(): Promise<ServiceWorkerRegistration | null> {
  if (!('serviceWorker' in navigator)) return null
  try {
    return await navigator.serviceWorker.register('/sw.js')
  } catch {
    return null
  }
}

/** This browser's current push subscription, if notifications are on. */
export async function currentSubscription(): Promise<PushSubscription | null> {
  if (!pushSupported()) return null
  const reg = await navigator.serviceWorker.getRegistration()
  return (await reg?.pushManager.getSubscription()) ?? null
}

/** Ask permission, subscribe this browser, and save it for the signed-in user. Throws a readable message on failure. */
export async function enablePush(supabase: SupabaseClient): Promise<PushSubscription> {
  if (!pushSupported()) throw new Error('This browser does not support notifications.')
  if (!VAPID_PUBLIC_KEY) throw new Error('Notifications are not set up on this server yet.')
  const permission = await Notification.requestPermission()
  if (permission !== 'granted') throw new Error('Notifications are blocked. Allow them in your browser’s site settings, then try again.')
  const reg = (await registerServiceWorker()) ?? (await navigator.serviceWorker.ready)
  await navigator.serviceWorker.ready
  const sub = (await reg.pushManager.getSubscription()) ?? (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: toKey(VAPID_PUBLIC_KEY) }))
  const json = sub.toJSON()
  const { error } = await supabase.rpc('push_save_subscription', {
    p_endpoint: sub.endpoint,
    p_p256dh: json.keys?.p256dh ?? '',
    p_auth: json.keys?.auth ?? '',
    p_user_agent: navigator.userAgent,
  })
  if (error) throw new Error(error.message)
  return sub
}

export async function disablePush(supabase: SupabaseClient): Promise<void> {
  const sub = await currentSubscription()
  if (!sub) return
  await supabase.rpc('push_remove_subscription', { p_endpoint: sub.endpoint })
  await sub.unsubscribe()
}

/** Tell the server a trade was proposed or answered, so it can notify the other team. Best effort. */
export function notifyTrade(tradeId: number, event: 'proposed' | 'answered'): void {
  if (!Number.isFinite(tradeId)) return
  void fetch('/api/push/trade', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ tradeId, event }), keepalive: true }).catch(() => {})
}

/** Tell the server a pick was made, so it can notify whoever is on the clock now. Best effort. */
export function notifyTurn(draftId: string): void {
  void fetch('/api/push/turn', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ draftId }), keepalive: true }).catch(() => {})
}

/** Tell the server about an auction moment (a bid, a sale, the start, a new lot) so it can notify the people affected. Best effort. */
export function notifyAuction(roomId: string, event: 'bid' | 'sold' | 'started' | 'lot'): void {
  void fetch('/api/push/auction', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ roomId, event }), keepalive: true }).catch(() => {})
}

/** A chat message you sent @mentioned someone: ask the server to tell them. Best effort. */
export function notifyMention(messageId: number): void {
  void fetch('/api/push/chat', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ messageId }), keepalive: true }).catch(() => {})
}
