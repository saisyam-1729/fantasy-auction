import { NextResponse, type NextRequest } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { pushConfigured, sendOnce, serviceClient } from '@/lib/push'
import { tradeMessage } from '@/lib/pushMessages'
import { teamLabel } from '@/lib/draft'

export const dynamic = 'force-dynamic'

/**
 * A trade was proposed or answered. The caller must be the team that proposed it (event
 * "proposed") or the team asked (event "answered"); the server reads the trade itself and
 * notifies the other team, once per trade and outcome.
 */
export async function POST(request: NextRequest) {
  if (!pushConfigured()) return NextResponse.json({ sent: 0, reason: 'push is not configured' })
  let tradeId = 0
  let event = ''
  try {
    const body = (await request.json()) as { tradeId?: unknown; event?: unknown }
    tradeId = Number(body.tradeId)
    event = String(body.event ?? '')
  } catch {
    return NextResponse.json({ error: 'bad request' }, { status: 400 })
  }
  if (!Number.isInteger(tradeId) || tradeId <= 0 || (event !== 'proposed' && event !== 'answered')) return NextResponse.json({ error: 'bad request' }, { status: 400 })

  const user = await createClient()
  const { data: auth } = await user.auth.getUser()
  if (!auth.user) return NextResponse.json({ error: 'not signed in' }, { status: 401 })
  // row security: only the two teams (and, once accepted, the draft) can read the trade
  const { data: trade } = await user.from('draft_trades').select('id, draft_id, from_member, to_member, give_player, get_player, status').eq('id', tradeId).maybeSingle()
  if (!trade) return NextResponse.json({ error: 'not found' }, { status: 404 })

  const db = serviceClient()
  if (!db) return NextResponse.json({ sent: 0, reason: 'server is not configured' })
  const [{ data: room }, { data: members }, { data: players }] = await Promise.all([
    db.from('draft_rooms').select('name').eq('id', trade.draft_id).maybeSingle(),
    db.from('draft_members').select('id, user_id, username, team_name, team_emoji').in('id', [trade.from_member, trade.to_member]),
    db.from('draft_pool_players').select('id, player_name').in('id', [trade.give_player, trade.get_player]),
  ])
  const from = members?.find((m) => m.id === trade.from_member)
  const to = members?.find((m) => m.id === trade.to_member)
  if (!room || !from || !to) return NextResponse.json({ sent: 0, reason: 'nothing to send' })
  const name = (id: number) => players?.find((p) => Number(p.id) === Number(id))?.player_name ?? 'a player'
  const base = { draftId: trade.draft_id as string, roomName: room.name as string, fromName: teamLabel(from), giveName: name(trade.give_player), getName: name(trade.get_player) }

  if (event === 'proposed') {
    if (from.user_id !== auth.user.id || trade.status !== 'PENDING') return NextResponse.json({ sent: 0, reason: 'nothing to send' })
    const sent = await sendOnce(db, to.user_id, 'waivers', `trade:${trade.id}:proposed`, tradeMessage({ ...base, event: 'proposed' }))
    return NextResponse.json({ sent })
  }
  if (to.user_id !== auth.user.id || (trade.status !== 'ACCEPTED' && trade.status !== 'REJECTED')) return NextResponse.json({ sent: 0, reason: 'nothing to send' })
  const sent = await sendOnce(db, from.user_id, 'waivers', `trade:${trade.id}:${trade.status}`, tradeMessage({ ...base, event: trade.status === 'ACCEPTED' ? 'accepted' : 'rejected' }))
  return NextResponse.json({ sent })
}
