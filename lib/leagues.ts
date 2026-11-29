/** Shapes and small helpers for season leagues (the database does the scoring: supabase/leagues.sql). */

export type LeagueListItem = { id: string; name: string; league_code: string; is_owner: boolean; members: number; rooms: number }

export type LeagueResult = { user_id: string; username: string; points: number; place: number; league_points: number }
export type LeagueRoom = { kind: 'draft' | 'auction'; room_id: string; name: string; event: string; frozen: boolean; counts: boolean; results: LeagueResult[] }
export type LeagueRow = { user_id: string; username: string; league_points: number; fantasy_points: number; wins: number; events: number; rank: number }
export type LeagueStandings = {
  league: { id: string; name: string; owner_id: string; code: string; key: string }
  scoring: number[]
  rooms: LeagueRoom[]
  table: LeagueRow[]
}

/** The champion: the leader once at least one room has counted, with everyone tied for the lead. */
export function champions(table: LeagueRow[]): LeagueRow[] {
  const played = table.some((r) => r.events > 0)
  return played ? table.filter((r) => r.rank === 1) : []
}

export function leagueInviteText(origin: string, name: string, code: string, key: string): string {
  return `Join my fantasy league "${name}"\n${origin}/leagues#code=${encodeURIComponent(code)}&key=${encodeURIComponent(key)}\n\nLeague code: ${code}\nLeague key: ${key}`
}

/** "25, 18, 15 ..." for the scoring line. */
export function scoringText(scoring: number[]): string {
  return scoring.join(', ')
}
