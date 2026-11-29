/**
 * Squad rules for drafts. The database applies the same rules (supabase/squad_rules.sql);
 * this copy lets screens explain them and grey out picks that would be refused.
 */

export type RoleCode = 'WK' | 'BAT' | 'AR' | 'BWL'
export const ROLE_CODES: RoleCode[] = ['WK', 'BAT', 'AR', 'BWL']
export const ROLE_LABEL: Record<RoleCode, string> = { WK: 'wicketkeeper', BAT: 'batter', AR: 'all-rounder', BWL: 'bowler' }
export const ROLE_LABEL_PLURAL: Record<RoleCode, string> = { WK: 'wicketkeepers', BAT: 'batters', AR: 'all-rounders', BWL: 'bowlers' }

export type SquadRules = {
  min?: Partial<Record<RoleCode, number>>
  max?: Partial<Record<RoleCode, number>>
  max_per_team?: number
}

/** Wicketkeeper / WK-Batter = WK; players with no known role count toward none. */
export function roleCode(role: string | null | undefined): RoleCode | null {
  switch ((role ?? '').trim().toLowerCase()) {
    case 'wicketkeeper':
    case 'wk-batter':
    case 'wk':
      return 'WK'
    case 'batter':
      return 'BAT'
    case 'all-rounder':
      return 'AR'
    case 'bowler':
      return 'BWL'
    default:
      return null
  }
}

export function hasRules(rules: SquadRules | null | undefined): boolean {
  return Boolean(rules && (Object.keys(rules.min ?? {}).length || Object.keys(rules.max ?? {}).length || rules.max_per_team))
}

type P = { id: number; team: string; role: string | null }

/**
 * Why the squad (current players, minus `remove`, plus `add`) breaks the rules, or null.
 * Minimums are feasibility rules: the squad must still be able to reach them with the picks it has left.
 */
export function ruleViolation(rules: SquadRules | null | undefined, picksEach: number, squad: P[], add?: P | null, remove?: number | null): string | null {
  if (!hasRules(rules)) return null
  const r = rules as SquadRules
  const players = squad.filter((p) => p.id !== remove)
  if (add) players.push(add)
  const remaining = Math.max(picksEach - players.length, 0)

  for (const code of ROLE_CODES) {
    const max = r.max?.[code]
    if (max != null && players.filter((p) => roleCode(p.role) === code).length > max) {
      return `At most ${max} ${max === 1 ? ROLE_LABEL[code] : ROLE_LABEL_PLURAL[code]} allowed in a squad`
    }
  }
  if (r.max_per_team != null) {
    const byTeam = new Map<string, number>()
    for (const p of players) byTeam.set(p.team, (byTeam.get(p.team) ?? 0) + 1)
    for (const [team, n] of byTeam) if (n > r.max_per_team) return `At most ${r.max_per_team} players from one team (${team} already has ${n - 1})`
  }

  let deficit = 0
  const short: string[] = []
  for (const code of ROLE_CODES) {
    const min = r.min?.[code]
    if (min == null) continue
    const have = players.filter((p) => roleCode(p.role) === code).length
    if (have < min) {
      deficit += min - have
      short.push(`${min - have} ${ROLE_LABEL[code]}`)
    }
  }
  return deficit > remaining ? `That would leave your squad short of: ${short.join(', ')}` : null
}

/** What a squad still needs to reach the minimums, e.g. ["1 wicketkeeper", "2 bowlers"]. */
export function stillNeeds(rules: SquadRules | null | undefined, squad: P[]): string[] {
  if (!rules?.min) return []
  const out: string[] = []
  for (const code of ROLE_CODES) {
    const min = rules.min[code]
    if (!min) continue
    const have = squad.filter((p) => roleCode(p.role) === code).length
    if (have < min) out.push(`${min - have} ${min - have === 1 ? ROLE_LABEL[code] : ROLE_LABEL_PLURAL[code]}`)
  }
  return out
}

/** A one-line summary: "At least 1 wicketkeeper · at least 2 batters · at most 4 from one team". */
export function describeRules(rules: SquadRules | null | undefined): string {
  if (!hasRules(rules)) return 'No squad rules'
  const r = rules as SquadRules
  const parts: string[] = []
  for (const code of ROLE_CODES) {
    const min = r.min?.[code]
    if (min) parts.push(`at least ${min} ${min === 1 ? ROLE_LABEL[code] : ROLE_LABEL_PLURAL[code]}`)
  }
  for (const code of ROLE_CODES) {
    const max = r.max?.[code]
    if (max) parts.push(`at most ${max} ${max === 1 ? ROLE_LABEL[code] : ROLE_LABEL_PLURAL[code]}`)
  }
  if (r.max_per_team) parts.push(`at most ${r.max_per_team} from one team`)
  const text = parts.join(' · ')
  return text.charAt(0).toUpperCase() + text.slice(1)
}

// ---- the form the host fills in -------------------------------------------------

export type RulesForm = { WK: string; BAT: string; AR: string; BWL: string; maxPerTeam: string }
export const EMPTY_RULES_FORM: RulesForm = { WK: '', BAT: '', AR: '', BWL: '', maxPerTeam: '' }

export const RULE_PRESETS: { label: string; hint: string; form: RulesForm }[] = [
  { label: 'None', hint: 'Anyone goes', form: EMPTY_RULES_FORM },
  { label: 'Balanced', hint: '1 keeper, 2 batters, 1 all-rounder, 2 bowlers', form: { WK: '1', BAT: '2', AR: '1', BWL: '2', maxPerTeam: '' } },
  { label: 'Spread', hint: 'At most 4 from one team', form: { ...EMPTY_RULES_FORM, maxPerTeam: '4' } },
]

export function formFromRules(rules: SquadRules | null | undefined): RulesForm {
  const f = (n: number | undefined) => (n ? String(n) : '')
  return { WK: f(rules?.min?.WK), BAT: f(rules?.min?.BAT), AR: f(rules?.min?.AR), BWL: f(rules?.min?.BWL), maxPerTeam: f(rules?.max_per_team) }
}

/** The rules document for a form, or an error to show next to it. */
export function rulesFromForm(form: RulesForm, picksEach: number): { ok: true; rules: SquadRules } | { ok: false; error: string } {
  const rules: SquadRules = {}
  let total = 0
  for (const code of ROLE_CODES) {
    const raw = form[code].trim()
    if (raw === '') continue
    const n = Number(raw)
    if (!Number.isInteger(n) || n < 0 || n > 30) return { ok: false, error: `Minimum ${ROLE_LABEL_PLURAL[code]} must be a whole number from 0 to 30.` }
    if (n > 0) (rules.min ??= {})[code] = n
    total += n
  }
  if (total > picksEach) return { ok: false, error: `The minimums add up to ${total}, but each team only gets ${picksEach} picks.` }
  const cap = form.maxPerTeam.trim()
  if (cap !== '') {
    const n = Number(cap)
    if (!Number.isInteger(n) || n < 1 || n > 30) return { ok: false, error: 'Players from one team must be a whole number from 1 to 30.' }
    rules.max_per_team = n
  }
  return { ok: true, rules }
}
