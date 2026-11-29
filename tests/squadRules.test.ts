import { describe, expect, it } from 'vitest'
import { describeRules, formFromRules, hasRules, roleCode, ruleViolation, rulesFromForm, stillNeeds, EMPTY_RULES_FORM, type SquadRules } from '@/lib/squadRules'

let id = 0
const p = (role: string | null, team = 'A') => ({ id: ++id, team, role })

describe('roleCode', () => {
  it('groups keepers and ignores unknown roles', () => {
    expect(roleCode('Wicketkeeper')).toBe('WK')
    expect(roleCode('WK-Batter')).toBe('WK')
    expect(roleCode('Batter')).toBe('BAT')
    expect(roleCode('All-rounder')).toBe('AR')
    expect(roleCode('Bowler')).toBe('BWL')
    expect(roleCode(null)).toBeNull()
    expect(roleCode('Coach')).toBeNull()
  })
})

describe('ruleViolation', () => {
  const rules: SquadRules = { min: { WK: 1, BAT: 1 }, max: { WK: 2 }, max_per_team: 2 }

  it('allows anything without rules', () => {
    expect(hasRules({})).toBe(false)
    expect(ruleViolation({}, 4, [p('Bowler')], p('Bowler'))).toBeNull()
  })

  it('refuses a pick that makes the minimums unreachable', () => {
    const squad = [p('All-rounder', 'A'), p('Bowler', 'B')]
    expect(ruleViolation(rules, 4, squad, p('Bowler', 'C'))).toBe('That would leave your squad short of: 1 wicketkeeper, 1 batter')
    expect(ruleViolation(rules, 4, squad, p('Wicketkeeper', 'C'))).toBeNull()
  })

  it('treats a player with no role as filling no need', () => {
    const squad = [p('All-rounder'), p('Bowler', 'B'), p('Wicketkeeper', 'C')]
    expect(ruleViolation(rules, 4, squad, p(null, 'D'))).toBe('That would leave your squad short of: 1 batter')
  })

  it('caps players from one real team', () => {
    const squad = [p('Batter', 'A'), p('Bowler', 'A')]
    expect(ruleViolation(rules, 6, squad, p('All-rounder', 'A'))).toBe('At most 2 players from one team (A already has 2)')
    expect(ruleViolation(rules, 6, squad, p('All-rounder', 'B'))).toBeNull()
  })

  it('caps a role', () => {
    const squad = [p('Wicketkeeper', 'A'), p('WK-Batter', 'B')]
    expect(ruleViolation(rules, 6, squad, p('Wicketkeeper', 'C'))).toBe('At most 2 wicketkeepers allowed in a squad')
  })

  it('judges a swap by the squad after it', () => {
    const keeper = p('Wicketkeeper', 'A')
    const batter = p('Batter', 'B')
    const squad = [keeper, batter, p('Bowler', 'C'), p('All-rounder', 'D')]
    expect(ruleViolation(rules, 4, squad, p('Bowler', 'E'), keeper.id)).toMatch(/short of: 1 wicketkeeper/)
    expect(ruleViolation(rules, 4, squad, p('Wicketkeeper', 'E'), keeper.id)).toBeNull()
  })
})

describe('needs and descriptions', () => {
  it('lists what a squad still needs', () => {
    expect(stillNeeds({ min: { WK: 1, BWL: 2 } }, [p('Wicketkeeper'), p('Bowler')])).toEqual(['1 bowler'])
    expect(stillNeeds({ min: { WK: 1, BWL: 2 } }, [])).toEqual(['1 wicketkeeper', '2 bowlers'])
    expect(stillNeeds(null, [])).toEqual([])
  })

  it('describes rules in one line', () => {
    expect(describeRules({ min: { WK: 1, BAT: 2 }, max_per_team: 4 })).toBe('At least 1 wicketkeeper · at least 2 batters · at most 4 from one team')
    expect(describeRules({})).toBe('No squad rules')
  })
})

describe('the rules form', () => {
  it('turns a form into rules and back', () => {
    const r = rulesFromForm({ WK: '1', BAT: '2', AR: '', BWL: '0', maxPerTeam: '4' }, 12)
    expect(r).toEqual({ ok: true, rules: { min: { WK: 1, BAT: 2 }, max_per_team: 4 } })
    expect(formFromRules((r as { rules: SquadRules }).rules)).toEqual({ WK: '1', BAT: '2', AR: '', BWL: '', maxPerTeam: '4' })
  })

  it('accepts an empty form as no rules', () => {
    expect(rulesFromForm(EMPTY_RULES_FORM, 12)).toEqual({ ok: true, rules: {} })
  })

  it('explains what is wrong', () => {
    expect(rulesFromForm({ ...EMPTY_RULES_FORM, WK: '2', BAT: '3' }, 4)).toEqual({ ok: false, error: 'The minimums add up to 5, but each team only gets 4 picks.' })
    expect((rulesFromForm({ ...EMPTY_RULES_FORM, WK: 'x' }, 12) as { error: string }).error).toMatch(/whole number/)
    expect((rulesFromForm({ ...EMPTY_RULES_FORM, maxPerTeam: '0' }, 12) as { error: string }).error).toMatch(/1 to 30/)
  })
})
