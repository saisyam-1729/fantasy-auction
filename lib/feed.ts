import { teamLabel, roundOf, type DraftMember, type DraftPoolPlayer, type FeedItem } from '@/lib/draft'

/** The words for one item of the draft feed, e.g. "Bilal swapped A for B". Pure, so it is tested. */
export function describeActivity(
  item: Pick<FeedItem, 'kind' | 'payload'>,
  membersById: Map<string, DraftMember>,
  playersById: Map<number, DraftPoolPlayer>,
  teams: number
): { icon: string; text: string; detail?: string } {
  const who = (id: unknown) => {
    const m = membersById.get(String(id))
    return m ? teamLabel(m) : 'A team'
  }
  const pl = (id: unknown) => playersById.get(Number(id))
  const name = (id: unknown) => pl(id)?.player_name ?? 'a player'
  const p = item.payload
  switch (item.kind) {
    case 'started':
      return { icon: '🏁', text: 'The draft has started' }
    case 'finished':
      return { icon: '🎉', text: 'The draft is complete' }
    case 'pick': {
      const r = roundOf(Number(p.pick_no ?? 0), Math.max(teams, 1))
      const player = pl(p.player_id)
      return { icon: '🏏', text: `${who(p.member_id)} picked ${name(p.player_id)}`, detail: `R${r.round}.${r.pickInRound}${player?.team ? ' · ' + player.team : ''}` }
    }
    case 'swap':
      return { icon: '🔄', text: `${who(p.member_id)} swapped ${name(p.drop_player_id)} for ${name(p.add_player_id)}`, detail: 'Waiver claim' }
    case 'trade':
      return { icon: '🔁', text: `${who(p.from_member)} traded ${name(p.give_player)} to ${who(p.to_member)} for ${name(p.get_player)}` }
  }
}

/** Reactions in a stable order, as [emoji, count] pairs. */
export function reactionList(item: Pick<FeedItem, 'reactions'>, order: string[]): [string, number][] {
  return order.filter((e) => (item.reactions[e] ?? 0) > 0).map((e) => [e, item.reactions[e]])
}
