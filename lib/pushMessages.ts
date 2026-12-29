/**
 * The text of each notification. Pure functions, so they are tested and the server
 * routes only decide who gets what.
 */
export type PushPayload = {
  title: string
  body: string
  url: string
  tag: string
  /** Skip showing it when the app is already open on exactly this page (the screen shows it itself). */
  quietOnPage?: boolean
}

function ordinal(n: number): string {
  const v = n % 100
  const s = ['th', 'st', 'nd', 'rd']
  return n + (s[(v - 20) % 10] || s[v] || s[0])
}

export function turnMessage(args: { draftId: string; roomName: string; event: string; pickNo: number }): PushPayload {
  return {
    title: 'Your pick! 🏏',
    body: `${args.event} draft ${args.roomName}: you’re on the clock.`,
    url: `/draft/${args.draftId}`,
    tag: `turn-${args.draftId}`,
  }
}

export function recapMessage(args: {
  kind: 'draft' | 'auction'
  roomId: string
  event: string
  rank: number
  prevRank: number | null
  points: number
  prevPoints: number | null
  teams: number
}): PushPayload {
  const gain = args.prevPoints == null ? null : Math.round((args.points - args.prevPoints) * 10) / 10
  const move = args.prevRank == null ? 0 : args.prevRank - args.rank
  const parts = [`${ordinal(args.rank)} of ${args.teams}`]
  if (move !== 0) parts.push(`${move > 0 ? '▲' : '▼'}${Math.abs(move)}`)
  if (gain != null && gain !== 0) parts.push(`${gain > 0 ? '+' : ''}${gain} pts today`)
  else if (gain == null) parts.push(`${Math.round(args.points * 10) / 10} pts`)
  const medal = args.rank === 1 ? '🥇 ' : args.rank === 2 ? '🥈 ' : args.rank === 3 ? '🥉 ' : ''
  return {
    title: `${medal}${args.event}: your daily recap`,
    body: parts.join(' · '),
    url: args.kind === 'draft' ? `/leaderboard/${args.roomId}` : `/leaderboard/auction/${args.roomId}`,
    tag: `recap-${args.roomId}`,
  }
}

export function tradeMessage(args: { draftId: string; roomName: string; event: 'proposed' | 'accepted' | 'rejected'; fromName: string; giveName: string; getName: string }): PushPayload {
  const text =
    args.event === 'proposed'
      ? { title: 'Trade offer 🔁', body: `${args.roomName}: ${args.fromName} offers ${args.giveName} for your ${args.getName}.` }
      : args.event === 'accepted'
        ? { title: 'Trade accepted ✅', body: `${args.roomName}: your ${args.giveName} for ${args.getName} is done.` }
        : { title: 'Trade rejected', body: `${args.roomName}: your offer of ${args.giveName} for ${args.getName} was turned down.` }
  return { ...text, url: `/draft/${args.draftId}`, tag: `trade-${args.draftId}` }
}

export function waiverMessage(args: { draftId: string; roomName: string; status: 'WON' | 'LOST'; addName: string; dropName: string; note: string | null }): PushPayload {
  const won = args.status === 'WON'
  return {
    title: won ? 'Waiver claim granted ✅' : 'Waiver claim not granted',
    body: won ? `${args.roomName}: ${args.addName} joined your team in place of ${args.dropName}.` : `${args.roomName}: ${args.addName}. ${args.note ?? 'Not granted.'}`,
    url: `/draft/${args.draftId}`,
    tag: `waiver-${args.draftId}`,
  }
}

export function outbidMessage(args: { roomId: string; roomName: string; playerName: string; amount: string; byName: string }): PushPayload {
  return {
    title: 'You’ve been outbid',
    body: `${args.playerName} is now ${args.amount} (${args.byName}). Tap to bid again.`,
    url: `/room/${args.roomId}`,
    tag: `outbid-${args.roomId}`,
    quietOnPage: true,
  }
}

export function wonMessage(args: { roomId: string; roomName: string; playerName: string; amount: string }): PushPayload {
  return {
    title: 'You won the lot',
    body: `${args.playerName} is yours for ${args.amount} in ${args.roomName}.`,
    url: `/room/${args.roomId}`,
    tag: `won-${args.roomId}`,
    quietOnPage: true,
  }
}

/** A player the member starred (auction wishlist) is now up for bidding. */
export function wishlistLotMessage(args: { roomId: string; roomName: string; playerName: string; base: string }): PushPayload {
  return {
    title: `★ ${args.playerName} is up now`,
    body: `A player on your list is on the block in ${args.roomName}, from ${args.base}. Tap to bid.`,
    url: `/room/${args.roomId}`,
    tag: `wish-${args.roomId}`,
    quietOnPage: true,
  }
}

export function auctionLiveMessage(args: { roomId: string; roomName: string; event: string }): PushPayload {
  return {
    title: 'The auction is live',
    body: `${args.event} auction ${args.roomName} has started. Join in.`,
    url: `/room/${args.roomId}`,
    tag: `live-${args.roomId}`,
    quietOnPage: true,
  }
}

/** Someone @mentioned you in a room's chat. */
export function mentionMessage(args: { url: string; roomName: string; from: string; body: string; messageId: number }): PushPayload {
  const text = args.body.length > 120 ? args.body.slice(0, 119) + '…' : args.body
  return {
    title: `${args.from} mentioned you in ${args.roomName}`,
    body: text,
    url: args.url,
    tag: `chat-${args.messageId}`,
    quietOnPage: true,
  }
}
