/**
 * Sending web push from the server. Needs, on the host: NEXT_PUBLIC_VAPID_PUBLIC_KEY,
 * VAPID_PRIVATE_KEY, VAPID_SUBJECT and SUPABASE_SERVICE_ROLE_KEY. Without the keys,
 * nothing is sent and the app simply hides the notification switch.
 */
import * as webpush from 'web-push'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import type { PushPayload } from '@/lib/pushMessages'

export type PushKind = 'turn' | 'recap' | 'waivers' | 'auction'

export function pushConfigured(): boolean {
  return Boolean(process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY && process.env.VAPID_SUBJECT)
}

let vapidSet = false
function ensureVapid() {
  if (vapidSet) return
  webpush.setVapidDetails(process.env.VAPID_SUBJECT!, process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY!, process.env.VAPID_PRIVATE_KEY!)
  vapidSet = true
}

/** A Supabase client with the service role, for reading targets and recording sends. */
export function serviceClient(): SupabaseClient | null {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim()
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim()
  return url && key ? createClient(url, key, { auth: { persistSession: false } }) : null
}

type Target = { user_id: string; endpoint: string; p256dh: string; auth: string }

/**
 * Send `payload` to the devices of `userId` that want `kind`, once per `key` (so a retried
 * request or a second screen never sends it twice), and keep it in their inbox. Returns how
 * many devices were reached.
 */
export async function sendOnce(db: SupabaseClient, userId: string, kind: PushKind, key: string, payload: PushPayload): Promise<number> {
  // every alert also goes to the person's inbox (the bell), push or not
  const { error: inboxError } = await db.rpc('inbox_add', { p_user_id: userId, p_kind: kind, p_key: key, p_title: payload.title, p_body: payload.body, p_url: payload.url ?? null })
  if (inboxError) console.error('[inbox] add failed', inboxError.message)
  if (!pushConfigured()) return 0
  const { data: targets } = await db.rpc('push_targets', { p_user_ids: [userId], p_kind: kind })
  if (!targets || (targets as Target[]).length === 0) return 0
  const { data: fresh } = await db.rpc('push_claim', { p_user_id: userId, p_key: key })
  if (fresh !== true) return 0
  ensureVapid()
  let reached = 0
  for (const t of targets as Target[]) {
    try {
      await webpush.sendNotification({ endpoint: t.endpoint, keys: { p256dh: t.p256dh, auth: t.auth } }, JSON.stringify(payload), { TTL: 60 * 60 * 12 })
      reached++
    } catch (e) {
      const status = (e as { statusCode?: number }).statusCode
      // 404 / 410: the device unsubscribed or was uninstalled
      if (status === 404 || status === 410) await db.rpc('push_drop', { p_endpoint: t.endpoint })
      else console.error('[push] send failed', status ?? '', e instanceof Error ? e.message : String(e))
    }
  }
  return reached
}
