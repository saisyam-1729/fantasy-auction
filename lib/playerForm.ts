/** A player's season form, as the player_form / auction_player_form functions return it. */
export type PlayerForm = {
  points: number
  matches: number
  /** nightly running totals, oldest first (at most 11) */
  days: { day: string; total: number }[]
}

export type DayGain = { day: string; gain: number }

/** Normalise what the database sends (numbers may arrive as strings). */
export function parsePlayerForm(raw: unknown): PlayerForm | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as { points?: unknown; matches?: unknown; days?: unknown }
  const days = Array.isArray(r.days)
    ? r.days
        .map((d) => d as { day?: unknown; total?: unknown })
        .filter((d) => typeof d.day === 'string')
        .map((d) => ({ day: String(d.day), total: Number(d.total) || 0 }))
    : []
  return { points: Number(r.points) || 0, matches: Number(r.matches) || 0, days }
}

/** Points gained each night: the difference between consecutive totals (never below zero for a reset). */
export function dailyGains(days: PlayerForm['days']): DayGain[] {
  const out: DayGain[] = []
  for (let i = 1; i < days.length; i++) {
    const gain = Math.round((days[i].total - days[i - 1].total) * 10) / 10
    out.push({ day: days[i].day, gain: Math.max(0, gain) })
  }
  return out
}

/** Average points per match, one decimal, or null before a first match. */
export function perMatch(form: PlayerForm): number | null {
  return form.matches > 0 ? Math.round((form.points / form.matches) * 10) / 10 : null
}

/** "Mon 8" style label for a yyyy-mm-dd day. */
export function shortDay(day: string): string {
  const d = new Date(day + 'T12:00:00Z')
  if (Number.isNaN(d.getTime())) return day
  return d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', timeZone: 'UTC' })
}

export type CompareRow = { label: string; a: number | null; b: number | null; better: 'a' | 'b' | null }

/**
 * Two players side by side: season points, matches, points per match, points over the last
 * five nights and their best night. `better` marks the higher number (null on a tie or a gap).
 */
export function compareForms(a: PlayerForm | null, b: PlayerForm | null): CompareRow[] {
  const recent = (f: PlayerForm | null) => (f ? dailyGains(f.days).slice(-5).reduce((s, g) => s + g.gain, 0) : null)
  const bestNight = (f: PlayerForm | null) => {
    if (!f) return null
    const g = dailyGains(f.days)
    return g.length ? Math.max(...g.map((x) => x.gain)) : 0
  }
  const rows: [string, number | null, number | null][] = [
    ['Season pts', a?.points ?? null, b?.points ?? null],
    ['Matches', a?.matches ?? null, b?.matches ?? null],
    ['Per match', a ? perMatch(a) : null, b ? perMatch(b) : null],
    ['Last 5 nights', recent(a), recent(b)],
    ['Best night', bestNight(a), bestNight(b)],
  ]
  return rows.map(([label, x, y]) => ({
    label,
    a: x == null ? null : Math.round(x * 10) / 10,
    b: y == null ? null : Math.round(y * 10) / 10,
    better: x == null || y == null || x === y ? null : x > y ? 'a' : 'b',
  }))
}
