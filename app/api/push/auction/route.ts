import { NextResponse, type NextRequest } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { pushConfigured, sendOnce, serviceClient } from '@/lib/push'
import { auctionLiveMessage, outbidMessage, wishlistLotMessage, wonMessage } from '@/lib/pushMessages'
import { eventForInventory } from '@/lib/events'
import { formatMoney } from '@/lib/money'

export const dynamic = 'force-dynamic'

type Member = { id: string; user_id: string; display_name: string | null; username: string | null }

/**
 * Auction moments worth a notification when the phone is in a pocket:
 *   bid      the caller just took the lead: tell whoever they outbid
 *   sold     a lot was sold: tell the buyer
 *   started  the auction went live: tell the other members
 *   lot      a new lot is up: tell members who starred that player (auction_wishlist)
 * The caller must be a member of the room. Everything is worked out from the database, not
 * from what the caller says, and each message is sent at most once.
 */
export async function POST(request: NextRequest) {
  if (!pushConfigured()) return NextResponse.json({ sent: 0, reason: 'push is not configured' })
  let roomId = ''
  let event = ''
  try {
    const body = (await request.json()) as { roomId?: unknown; event?: unknown }
    roomId = String(body.roomId ?? '')
    event = String(body.event ?? '')
  } catch {
    return NextResponse.json({ error: 'bad request' }, { status: 400 })
  }
  if (!/^[0-9a-f-]{36}$/i.test(roomId) || !['bid', 'sold', 'started', 'lot'].includes(event)) return NextResponse.json({ error: 'bad request' }, { status: 400 })

  const user = await createClient()
  const { data: auth } = await user.auth.getUser()
  if (!auth.user) return NextResponse.json({ error: 'not signed in' }, { status: 401 })
  const { data: mine } = await user.from('room_users').select('id').eq('room_id', roomId).eq('user_id', auth.user.id).maybeSingle()
  if (!mine) return NextResponse.json({ error: 'not in this room' }, { status: 403 })

  const db = serviceClient()
  if (!db) return NextResponse.json({ sent: 0, reason: 'server is not configured' })

  const [{ data: room }, { data: members }] = await Promise.all([
    db.from('rooms').select('id, room_name, player_inventory_type').eq('id', roomId).maybeSingle(),
    db.from('room_users').select('id, user_id, display_name, username').eq('room_id', roomId),
  ])
  if (!room || !members) return NextResponse.json({ sent: 0, reason: 'no such room' })
  const people = members as Member[]
  const byId = new Map(people.map((m) => [m.id, m]))
  const nameOf = (m: Member | undefined) => m?.display_name || m?.username || 'someone'
  const roomName = String(room.room_name ?? 'your room')
  const playerName = async (roomPlayerId: string): Promise<string> => {
    const { data } = await db.from('room_players').select('player_inventory!inner(player_name)').eq('id', roomPlayerId).maybeSingle()
    const inv = (data as { player_inventory?: { player_name?: string } | { player_name?: string }[] } | null)?.player_inventory
    return (Array.isArray(inv) ? inv[0]?.player_name : inv?.player_name) ?? 'the lot'
  }

  if (event === 'bid') {
    const { data: state } = await db.from('live_auction_state').select('current_player_id, is_active').eq('room_id', roomId).maybeSingle()
    if (!state?.is_active || !state.current_player_id) return NextResponse.json({ sent: 0, reason: 'no live lot' })
    const { data: bids } = await db
      .from('bid_history')
      .select('id, user_id, amount')
      .eq('room_id', roomId)
      .eq('player_id', state.current_player_id)
      .order('created_at', { ascending: false })
      .limit(2)
    const [latest, previous] = (bids ?? []) as { id: string | number; user_id: string; amount: number }[]
    // only the person who holds the lead can announce it, and only if someone else held it before
    if (!latest || !previous || latest.user_id !== mine.id || previous.user_id === latest.user_id) return NextResponse.json({ sent: 0, reason: 'nobody outbid' })
    const target = byId.get(previous.user_id)
    if (!target) return NextResponse.json({ sent: 0, reason: 'nobody outbid' })
    const sent = await sendOnce(
      db,
      target.user_id,
      'auction',
      `outbid:${roomId}:${latest.id}`,
      outbidMessage({ roomId, roomName, playerName: await playerName(String(state.current_player_id)), amount: formatMoney(Number(latest.amount)), byName: nameOf(byId.get(latest.user_id)) })
    )
    return NextResponse.json({ sent })
  }

  if (event === 'sold') {
    const { data: last } = await db.from('bid_history').select('player_id, user_id, amount').eq('room_id', roomId).order('created_at', { ascending: false }).limit(1)
    const bid = (last ?? [])[0] as { player_id: string; user_id: string; amount: number } | undefined
    if (!bid) return NextResponse.json({ sent: 0, reason: 'no bids' })
    const { data: lot } = await db.from('room_players').select('id, status, sold_price, sold_to_user_id').eq('id', bid.player_id).maybeSingle()
    if (!lot || lot.status !== 'SOLD' || lot.sold_to_user_id !== bid.user_id) return NextResponse.json({ sent: 0, reason: 'not sold to the last bidder' })
    const buyer = byId.get(bid.user_id)
    if (!buyer || buyer.user_id === auth.user.id) return NextResponse.json({ sent: 0, reason: 'nothing to send' })
    const sent = await sendOnce(
      db,
      buyer.user_id,
      'auction',
      `won:${roomId}:${lot.id}`,
      wonMessage({ roomId, roomName, playerName: await playerName(String(lot.id)), amount: formatMoney(Number(lot.sold_price ?? bid.amount)) })
    )
    return NextResponse.json({ sent })
  }

  if (event === 'lot') {
    const { data: state } = await db.from('live_auction_state').select('current_player_id, is_active').eq('room_id', roomId).maybeSingle()
    if (!state?.is_active || !state.current_player_id) return NextResponse.json({ sent: 0, reason: 'no live lot' })
    const lotId = String(state.current_player_id)
    const { data: fans } = await db.from('auction_wishlist').select('user_id').eq('room_id', roomId).eq('room_player_id', lotId)
    if (!fans?.length) return NextResponse.json({ sent: 0 })
    const { data: lot } = await db.from('room_players').select('player_inventory!inner(player_name, base_price)').eq('id', lotId).maybeSingle()
    const raw = (lot as { player_inventory?: { player_name?: string; base_price?: number } | { player_name?: string; base_price?: number }[] } | null)?.player_inventory
    const inv = Array.isArray(raw) ? raw[0] : raw
    const memberIds = new Set(people.map((m) => m.user_id))
    let sent = 0
    for (const f of fans as { user_id: string }[]) {
      if (!memberIds.has(f.user_id)) continue
      sent += await sendOnce(db, f.user_id, 'auction', `wish:${roomId}:${lotId}`, wishlistLotMessage({ roomId, roomName, playerName: inv?.player_name ?? 'A player', base: formatMoney(Number(inv?.base_price ?? 0)) }))
    }
    return NextResponse.json({ sent })
  }

  // started
  const { data: state } = await db.from('live_auction_state').select('current_player_id, is_active, is_paused').eq('room_id', roomId).maybeSingle()
  if (!state?.is_active || state.is_paused || !state.current_player_id) return NextResponse.json({ sent: 0, reason: 'not live' })
  const eventName = eventForInventory(String(room.player_inventory_type ?? ''))?.name ?? 'Cricket'
  let sent = 0
  for (const m of people) {
    if (m.user_id === auth.user.id) continue
    sent += await sendOnce(db, m.user_id, 'auction', `live:${roomId}:${state.current_player_id}`, auctionLiveMessage({ roomId, roomName, event: eventName }))
  }
  return NextResponse.json({ sent })
}
