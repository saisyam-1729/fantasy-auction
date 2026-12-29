import { NextResponse, type NextRequest } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { pushConfigured, sendOnce, serviceClient } from '@/lib/push'
import { mentionMessage } from '@/lib/pushMessages'

export const dynamic = 'force-dynamic'

/**
 * A chat message @mentioned people: tell them. Only the author can ask, and the mentions come
 * from the message row (worked out by chat_send), not from the request. Mentions in auction
 * rooms follow the "Auction alerts" switch; in drafts, "It's my pick".
 */
export async function POST(request: NextRequest) {
  if (!pushConfigured()) return NextResponse.json({ sent: 0, reason: 'push is not configured' })
  let messageId = 0
  try {
    messageId = Number(((await request.json()) as { messageId?: unknown }).messageId)
  } catch {
    return NextResponse.json({ error: 'bad request' }, { status: 400 })
  }
  if (!Number.isSafeInteger(messageId) || messageId <= 0) return NextResponse.json({ error: 'bad request' }, { status: 400 })

  const user = await createClient()
  const { data: auth } = await user.auth.getUser()
  if (!auth.user) return NextResponse.json({ error: 'not signed in' }, { status: 401 })
  const db = serviceClient()
  if (!db) return NextResponse.json({ sent: 0, reason: 'server is not configured' })

  const { data: msg } = await db.from('room_chat').select('id, user_id, name, body, mentions, draft_id, auction_room_id, deleted_at, created_at').eq('id', messageId).maybeSingle()
  if (!msg || msg.user_id !== auth.user.id) return NextResponse.json({ error: 'not your message' }, { status: 403 })
  const mentions = (msg.mentions ?? []) as string[]
  if (msg.deleted_at || mentions.length === 0 || Date.parse(msg.created_at) < Date.now() - 10 * 60_000) return NextResponse.json({ sent: 0 })

  let roomName = 'your room'
  let url = '/dashboard'
  if (msg.draft_id) {
    const { data: d } = await db.from('draft_rooms').select('name').eq('id', msg.draft_id).maybeSingle()
    roomName = String(d?.name ?? 'your draft')
    url = `/draft/${msg.draft_id}`
  } else if (msg.auction_room_id) {
    const { data: r } = await db.from('rooms').select('room_name').eq('id', msg.auction_room_id).maybeSingle()
    roomName = String(r?.room_name ?? 'your auction')
    url = `/room/${msg.auction_room_id}`
  }
  const payload = mentionMessage({ url, roomName, from: String(msg.name), body: String(msg.body), messageId })
  let sent = 0
  for (const id of mentions) sent += await sendOnce(db, id, msg.draft_id ? 'turn' : 'auction', `chat:${messageId}:${id}`, payload)
  return NextResponse.json({ sent })
}
