/**
 * Head-to-head weeks in a league (data from league_weekly_points, supabase/league_h2h.sql).
 *
 * Every week (Monday to Sunday) the members who had joined before it began (or during the
 * league's first week) are paired with a fixed
 * rotating schedule (the circle method: over n-1 weeks everyone meets everyone once), counted
 * from the league's first week. With an odd number, one member has a bye. A member's score is
 * the fantasy points their teams gained across the league's rooms that week; more wins, equal
 * is a tie. The current week shows live scores and counts once it is over.
 */
export type WeeklyPointsData = {
  created_at: string
  latest_day: string | null
  members: { user_id: string; username: string; joined_at: string }[]
  weeks: { week: string; user_id: string; points: number }[]
  /** Monday the playoffs start (set by the league owner), or null: regular weeks stop there. */
  playoffs_start?: string | null
}

export type Matchup = { a: string; b: string | null; aPoints: number; bPoints: number; winner: string | null | 'tie' }
export type H2HWeek = { week: string; matchups: Matchup[]; final: boolean }
export type H2HRow = { user_id: string; username: string; won: number; lost: number; tied: number; pointsFor: number; pointsAgainst: number }

const DAY = 86_400_000
const utc = (d: string) => Date.parse(d.slice(0, 10) + 'T00:00:00Z')
/** Monday of the week containing this date (YYYY-MM-DD). */
export function mondayOf(date: string): string {
  const t = utc(date)
  const dow = (new Date(t).getUTCDay() + 6) % 7
  return new Date(t - dow * DAY).toISOString().slice(0, 10)
}

/** Round `round` of a round-robin among `ids` (circle method); null is a bye. */
export function roundRobin(ids: string[], round: number): [string, string | null][] {
  const list: (string | null)[] = ids.length % 2 ? [...ids, null] : [...ids]
  const n = list.length
  if (n < 2) return ids.length === 1 ? [[ids[0], null]] : []
  const r = ((round % (n - 1)) + (n - 1)) % (n - 1)
  // keep the first fixed, rotate the rest r steps
  const rest = list.slice(1)
  const rot = [...rest.slice(rest.length - r), ...rest.slice(0, rest.length - r)]
  const order = [list[0], ...rot]
  const pairs: [string, string | null][] = []
  for (let i = 0; i < n / 2; i++) {
    const x = order[i]
    const y = order[n - 1 - i]
    if (x == null && y == null) continue
    pairs.push(x == null ? [y as string, null] : [x, y])
  }
  return pairs
}

export function h2hSeason(data: WeeklyPointsData, today: string): { weeks: H2HWeek[]; table: H2HRow[] } {
  const pts = new Map<string, number>()
  for (const w of data.weeks) pts.set(`${w.week}|${w.user_id}`, Number(w.points))
  const cutoff = data.playoffs_start ?? null
  const weekDays = [...new Set(data.weeks.map((w) => w.week))].filter((w) => !cutoff || w < cutoff).sort()
  const names = new Map(data.members.map((m) => [m.user_id, m.username]))
  const table = new Map<string, H2HRow>(data.members.map((m) => [m.user_id, { user_id: m.user_id, username: m.username, won: 0, lost: 0, tied: 0, pointsFor: 0, pointsAgainst: 0 }]))
  if (weekDays.length === 0) return { weeks: [], table: [...table.values()] }

  const first = mondayOf(data.created_at) < weekDays[0] ? mondayOf(data.created_at) : weekDays[0]
  const thisWeek = mondayOf(today)
  const weeks: H2HWeek[] = []
  for (const week of weekDays) {
    const start = new Date(utc(week)).toISOString()
    const ids = data.members.filter((m) => m.joined_at < start || mondayOf(m.joined_at) === first).map((m) => m.user_id)
    const round = Math.round((utc(week) - utc(first)) / (7 * DAY))
    const final = week < thisWeek
    const matchups = roundRobin(ids, round).map(([a, b]): Matchup => {
      const aPoints = pts.get(`${week}|${a}`) ?? 0
      const bPoints = b ? (pts.get(`${week}|${b}`) ?? 0) : 0
      const winner = b == null ? null : aPoints > bPoints ? a : bPoints > aPoints ? b : 'tie'
      return { a, b, aPoints, bPoints, winner }
    })
    if (final)
      for (const m of matchups) {
        if (!m.b) continue
        const A = table.get(m.a)
        const B = table.get(m.b)
        if (!A || !B) continue
        A.pointsFor += m.aPoints
        A.pointsAgainst += m.bPoints
        B.pointsFor += m.bPoints
        B.pointsAgainst += m.aPoints
        if (m.winner === 'tie') {
          A.tied++
          B.tied++
        } else if (m.winner === m.a) {
          A.won++
          B.lost++
        } else {
          B.won++
          A.lost++
        }
      }
    weeks.push({ week, matchups, final })
  }
  const rows = [...table.values()].sort((x, y) => y.won + y.tied / 2 - (x.won + x.tied / 2) || y.pointsFor - x.pointsFor || (names.get(x.user_id) ?? '').localeCompare(names.get(y.user_id) ?? ''))
  return { weeks: weeks.reverse(), table: rows }
}

export type PlayoffGame = { round: 'semi' | 'final' | 'third'; a: string; b: string; aPoints: number; bPoints: number; winner: string | null }
export type Playoffs = {
  semisWeek: string | null
  finalWeek: string
  games: PlayoffGame[]
  /** set once the final week is over */
  champion: string | null
}

const addWeeks = (week: string, n: number) => new Date(utc(week) + n * 7 * DAY).toISOString().slice(0, 10)

/**
 * Playoffs after the regular weeks: with four or more members, semi-finals in the playoff week
 * (1st v 4th, 2nd v 3rd by the regular table), then the final and a third-place game the week
 * after. With two or three members, the top two meet in a final in the playoff week. A game's
 * winner is known once its week is over; a tie goes to the higher seed.
 */
export function h2hPlayoffs(data: WeeklyPointsData, table: H2HRow[], today: string): Playoffs | null {
  const start = data.playoffs_start
  if (!start || table.length < 2) return null
  const pts = (week: string, id: string) => Number(data.weeks.find((w) => w.week === week && w.user_id === id)?.points ?? 0)
  const over = (week: string) => week < mondayOf(today)
  const game = (round: PlayoffGame['round'], week: string, a: string, b: string): PlayoffGame => {
    // a is the higher seed
    const aPoints = pts(week, a)
    const bPoints = pts(week, b)
    return { round, a, b, aPoints, bPoints, winner: over(week) ? (bPoints > aPoints ? b : a) : null }
  }
  const seeds = table.map((r) => r.user_id)
  if (seeds.length < 4) {
    const f = game('final', start, seeds[0], seeds[1])
    return { semisWeek: null, finalWeek: start, games: [f], champion: f.winner }
  }
  const s1 = game('semi', start, seeds[0], seeds[3])
  const s2 = game('semi', start, seeds[1], seeds[2])
  const finalWeek = addWeeks(start, 1)
  const games = [s1, s2]
  let champion: string | null = null
  if (s1.winner && s2.winner) {
    const seedOf = (id: string) => seeds.indexOf(id)
    const [fa, fb] = [s1.winner, s2.winner].sort((x, y) => seedOf(x) - seedOf(y))
    const loser1 = s1.winner === s1.a ? s1.b : s1.a
    const loser2 = s2.winner === s2.a ? s2.b : s2.a
    const [ta, tb] = [loser1, loser2].sort((x, y) => seedOf(x) - seedOf(y))
    const f = game('final', finalWeek, fa, fb)
    games.push(f, game('third', finalWeek, ta, tb))
    champion = f.winner
  }
  return { semisWeek: start, finalWeek, games, champion }
}
