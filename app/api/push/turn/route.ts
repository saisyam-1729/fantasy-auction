import { NextResponse, type NextRequest } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { pushConfigured, sendOnce, serviceClient } from '@/lib/push'
import { turnMessage } from '@/lib/pushMessages'
import { memberOnClock, type DraftMember } from '@/lib/draft'
import { poolLabel } from '@/lib/events'

export const dynamic = 'force-dynamic'

/**
 * "It's your pick." Called by the screen that just made (or auto-made) a pick, or started
 * the draft. The caller must be a member of the draft. The server works out who is on the
 * clock now and notifies them, at most once per pick, and never the caller themselves.
 */
export async function POST(request: NextRequest) {
  if (!pushConfigured()) return NextResponse.json({ sent: 0, reason: 'push is not configured' })
  let draftId = ''
  try {
    draftId = String(((await request.json()) as { draftId?: unknown }).draftId ?? '')
  } catch {
    return NextResponse.json({ error: 'bad request' }, { status: 400 })
  }
  if (!/^[0-9a-f-]{36}$/i.test(draftId)) return NextResponse.json({ error: 'bad request' }, { status: 400 })

  // who is asking, and are they in this draft? (row security answers the second question)
  const user = await createClient()
  const { data: auth } = await user.auth.getUser()
  if (!auth.user) return NextResponse.json({ error: 'not signed in' }, { status: 401 })
  const { data: mine } = await user.from('draft_members').select('id').eq('draft_id', draftId).eq('user_id', auth.user.id).maybeSingle()
  if (!mine) return NextResponse.json({ error: 'not in this draft' }, { status: 403 })

  const db = serviceClient()
  if (!db) return NextResponse.json({ sent: 0, reason: 'server is not configured' })
  const [{ data: room }, { data: members }, { count }] = await Promise.all([
    db.from('draft_rooms').select('id, name, pool, status').eq('id', draftId).maybeSingle(),
    db.from('draft_members').select('id, user_id, username, order_pos, is_host, joined_at, draft_id').eq('draft_id', draftId),
    db.from('draft_picks').select('id', { count: 'exact', head: true }).eq('draft_id', draftId),
  ])
  if (!room || room.status !== 'DRAFTING' || !members) return NextResponse.json({ sent: 0, reason: 'not drafting' })

  const pickNo = count ?? 0
  const onClock = memberOnClock(members as DraftMember[], pickNo)
  if (!onClock || onClock.user_id === auth.user.id) return NextResponse.json({ sent: 0, reason: 'nothing to send' })

  const sent = await sendOnce(db, onClock.user_id, 'turn', `turn:${draftId}:${pickNo}`, turnMessage({ draftId, roomName: room.name, event: poolLabel(room.pool), pickNo }))
  return NextResponse.json({ sent })
}
