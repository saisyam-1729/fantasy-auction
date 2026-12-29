/**
 * Weekly awards for a draft or auction room, worked out from the nightly standings
 * (see draft_daily_gains / auction_daily_gains). The week is the 7 days ending on the
 * latest update that scored points (snapshots keep coming on days without matches).
 */
export type TeamDay = { day: string; member_id: string; points: number; gain: number }
export type PlayerDay = { day: string; player_id: number; name: string; team: string; gain: number }

export type Award = {
  key: 'team' | 'night' | 'climber' | 'star'
  title: string
  /** member id, for team awards */
  memberId?: string
  /** player name, for the star award */
  player?: string
  detail: string
  value: number
}

export type WeeklyAwards = { from: string; to: string; awards: Award[] }

const DAY_MS = 86_400_000
const toTime = (d: string) => Date.parse(d + 'T00:00:00Z')
const fmt = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1))

/** Rank teams by cumulative points on a day (1 = top); ties share the better rank. */
function ranksOn(rows: TeamDay[]): Map<string, number> {
  const sorted = [...rows].sort((a, b) => b.points - a.points)
  const out = new Map<string, number>()
  sorted.forEach((r, i) => out.set(r.member_id, i > 0 && r.points === sorted[i - 1].points ? out.get(sorted[i - 1].member_id)! : i + 1))
  return out
}

/** The 4 awards (fewer when there is no clear winner); null before the first update. */
export function weeklyAwards(teams: TeamDay[], myPlayers: PlayerDay[] = []): WeeklyAwards | null {
  if (teams.length === 0) return null
  const scored = teams.filter((t) => t.gain !== 0).map((t) => t.day).sort()
  const to = scored.length > 0 ? scored[scored.length - 1] : [...teams.map((t) => t.day)].sort().pop()!
  const days = [...new Set(teams.map((t) => t.day))].filter((d) => d <= to).sort()
  const start = toTime(to) - 6 * DAY_MS
  const inWeek = (d: string) => toTime(d) >= start && d <= to
  const weekDays = days.filter(inWeek)
  const awards: Award[] = []

  // Team of the week: most points gained across the week
  const weekGain = new Map<string, number>()
  for (const t of teams) if (inWeek(t.day)) weekGain.set(t.member_id, (weekGain.get(t.member_id) ?? 0) + t.gain)
  const byGain = [...weekGain.entries()].sort((a, b) => b[1] - a[1])
  if (byGain.length > 0 && byGain[0][1] > 0 && (byGain.length < 2 || byGain[0][1] > byGain[1][1]))
    awards.push({ key: 'team', title: 'Team of the week', memberId: byGain[0][0], detail: `+${fmt(byGain[0][1])} pts this week`, value: byGain[0][1] })

  // Best single night
  const nights = teams.filter((t) => inWeek(t.day) && t.gain > 0).sort((a, b) => b.gain - a.gain)
  if (nights.length > 0 && (nights.length < 2 || nights[0].gain > nights[1].gain)) {
    const n = nights[0]
    const when = new Date(n.day + 'T00:00:00').toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' })
    awards.push({ key: 'night', title: 'Best night', memberId: n.member_id, detail: `+${fmt(n.gain)} pts on ${when}`, value: n.gain })
  }

  // Climber of the week: most places gained since the last update before the week
  const before = days.filter((d) => !inWeek(d)).pop()
  if (before) {
    const was = ranksOn(teams.filter((t) => t.day === before))
    const now = ranksOn(teams.filter((t) => t.day === to))
    const climbs = [...now.entries()]
      .filter(([m]) => was.has(m))
      .map(([m, r]) => [m, was.get(m)! - r] as const)
      .sort((a, b) => b[1] - a[1])
    if (climbs.length > 0 && climbs[0][1] > 0 && (climbs.length < 2 || climbs[0][1] > climbs[1][1])) {
      const [m, up] = climbs[0]
      awards.push({ key: 'climber', title: 'Climber of the week', memberId: m, detail: `Up ${up} place${up === 1 ? '' : 's'} to #${now.get(m)}`, value: up })
    }
  }

  // Your star: your player who earned you the most this week
  const star = new Map<number, { name: string; gain: number }>()
  for (const p of myPlayers) if (inWeek(p.day)) star.set(p.player_id, { name: p.name, gain: (star.get(p.player_id)?.gain ?? 0) + p.gain })
  const best = [...star.values()].sort((a, b) => b.gain - a.gain)[0]
  if (best && best.gain > 0) awards.push({ key: 'star', title: 'Your star', player: best.name, detail: `+${fmt(best.gain)} pts for you this week`, value: best.gain })

  return { from: weekDays[0], to, awards }
}
