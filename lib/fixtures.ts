/**
 * Upcoming matches, read from a competition page on Statz (every team row there has a
 * "next fixture" link with its start time), and helpers to show them.
 */

export type Fixture = { match_id: string; team_a: string; team_b: string; starts_at: string }

const slugify = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')

/**
 * Fixtures on the page: links like .../fixtures/71786/dubai-capitals-vs-gulf-giants with the
 * start time in a data-utc attribute inside the link. `teams` are the event's team names
 * (from the player pool); both sides must be known, otherwise the match is skipped.
 */
export function parseStatzFixtures(html: string, teams: string[]): Fixture[] {
  const bySlug = new Map(teams.map((t) => [slugify(t), t]))
  const out = new Map<string, Fixture>()
  const re = /<a[^>]*href="[^"]*\/fixtures\/(\d+)\/([a-z0-9-]+)"[^>]*>[\s\S]*?data-utc="([^"]+)"/g
  let m: RegExpExecArray | null
  while ((m = re.exec(html))) {
    const [, id, slug, utc] = m
    const [a, b] = slug.split('-vs-')
    const teamA = bySlug.get(a ?? '')
    const teamB = bySlug.get(b ?? '')
    const t = new Date(utc)
    if (!teamA || !teamB || Number.isNaN(t.getTime())) continue
    out.set(id, { match_id: id, team_a: teamA, team_b: teamB, starts_at: t.toISOString() })
  }
  return [...out.values()].sort((x, y) => x.starts_at.localeCompare(y.starts_at))
}

export async function fetchFixtures(url: string, teams: string[]): Promise<Fixture[]> {
  const res = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0 (compatible; FantasyAuctionPoints/1.0)', Accept: 'text/html' }, cache: 'no-store' })
  if (!res.ok) throw new Error(`Fixtures page returned HTTP ${res.status}`)
  return parseStatzFixtures(await res.text(), teams)
}

/** Matches that have not ended yet (started within the last 4 hours counts as live), soonest first. */
export function upcoming(fixtures: Fixture[], now: number, limit = 8): Fixture[] {
  return fixtures.filter((f) => new Date(f.starts_at).getTime() + 4 * 3600_000 > now).sort((a, b) => a.starts_at.localeCompare(b.starts_at)).slice(0, limit)
}

/** Whether two instants fall on the same calendar day in the viewer's time zone. */
export function sameLocalDay(a: number, b: number): boolean {
  const x = new Date(a)
  const y = new Date(b)
  return x.getFullYear() === y.getFullYear() && x.getMonth() === y.getMonth() && x.getDate() === y.getDate()
}

/** How many of `playerTeams` (one entry per player) play in the match. */
export function playersInMatch(f: Fixture, playerTeams: string[]): number {
  return playerTeams.filter((t) => t === f.team_a || t === f.team_b).length
}

/** "Today 8:00 pm", "Tomorrow 6:30 pm" or "Sat 8:00 pm", in the viewer's time zone. */
export function matchTimeLabel(iso: string, now: number): string {
  const t = new Date(iso)
  const time = t.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
  if (sameLocalDay(t.getTime(), now)) return `Today ${time}`
  if (sameLocalDay(t.getTime(), now + 86_400_000)) return `Tomorrow ${time}`
  return `${t.toLocaleDateString(undefined, { weekday: 'short' })} ${time}`
}
