import { describe, expect, it } from 'vitest'
import { describeActivity, reactionList } from '@/lib/feed'
import type { DraftMember, DraftPoolPlayer } from '@/lib/draft'

const member = (id: string, username: string, team_name: string | null = null) => ({ id, username, team_name }) as unknown as DraftMember
const player = (id: number, player_name: string, team = 'MI') => ({ id, player_name, team }) as unknown as DraftPoolPlayer
const members = new Map([['m1', member('m1', 'Bilal')], ['m2', member('m2', 'Sai', 'Sai XI')]])
const players = new Map([[1, player(1, 'Rohit', 'MI')], [2, player(2, 'Bumrah', 'MI')]])

describe('describeActivity', () => {
  it('says who swapped what', () => {
    const t = describeActivity({ kind: 'swap', payload: { member_id: 'm1', drop_player_id: 1, add_player_id: 2 } }, members, players, 3)
    expect(t.text).toBe('Bilal swapped Rohit for Bumrah')
  })
  it('describes a trade with both teams', () => {
    const t = describeActivity({ kind: 'trade', payload: { from_member: 'm1', to_member: 'm2', give_player: 1, get_player: 2 } }, members, players, 3)
    expect(t.text).toBe('Bilal traded Rohit to Sai XI for Bumrah')
  })
  it('describes a pick with its round', () => {
    const t = describeActivity({ kind: 'pick', payload: { pick_no: 4, member_id: 'm2', player_id: 2 } }, members, players, 3)
    expect(t.text).toBe('Sai XI picked Bumrah')
    expect(t.detail).toBe('R2.2 · MI')
  })
  it('copes with people and players it does not know', () => {
    expect(describeActivity({ kind: 'pick', payload: { pick_no: 0, member_id: 'x', player_id: 99 } }, members, players, 3).text).toBe('A team picked a player')
  })
  it('announces the start and the finish', () => {
    expect(describeActivity({ kind: 'started', payload: {} }, members, players, 3).text).toMatch(/started/)
    expect(describeActivity({ kind: 'finished', payload: {} }, members, players, 3).text).toMatch(/complete/)
  })
})

describe('reactionList', () => {
  it('lists only used emoji, in the given order', () => {
    expect(reactionList({ reactions: { '😂': 1, '🔥': 3 } }, ['🔥', '😂', '👏'])).toEqual([['🔥', 3], ['😂', 1]])
  })
})
