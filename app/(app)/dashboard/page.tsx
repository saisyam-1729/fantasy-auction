'use client'

import { useCallback, useEffect } from 'react'
import { useCachedState } from '@/hooks/useCachedState'
import PullToRefresh from '@/components/ui/PullToRefresh'
import Link from 'next/link'
import { useSession } from '@/components/shell/AppShell'
import { Badge, Button, Card, LoadError, PageHeader, SkeletonList } from '@/components/ui'
import { EVENTS, auctionHasLeaderboard, eventForInventory, poolLabel } from '@/lib/events'
import { MEDALS, formatPoints, pointsGain, rankMove, type Leaderboard } from '@/lib/fantasyPoints'
import { teamLabel, type DraftStatus } from '@/lib/draft'
import { buildRecap, type Recap } from '@/lib/recap'
import RecapCard from '@/components/recap/RecapCard'
import GettingStarted from '@/components/onboarding/GettingStarted'
import WelcomeTour from '@/components/onboarding/WelcomeTour'
import FestiveBanner from '@/components/season/FestiveBanner'
import NotificationSettings from '@/components/settings/NotificationSettings'
import MatchDayCard, { type MyPlayersForEvent } from '@/components/matchday/MatchDayCard'
import type { Fixture } from '@/lib/fixtures'
import { useRouter } from 'next/navigation'

type RoomItem = {
  kind: 'draft' | 'auction'
  id: string
  code: string
  name: string
  event: string
  status: string
  tone: 'green' | 'yellow' | 'grey' | 'sky'
  at: string
}

type Standing = { draftId: string; href: string; event: string; name: string; rank: number; teams: number; points: number; move: number | null; gain: number | null }
type RecapItem = { draftId: string; href: string; event: string; recap: Recap; accent: string | undefined }

const DRAFT_STATUS: Record<DraftStatus, [string, RoomItem['tone']]> = {
  LOBBY: ['Lobby', 'yellow'],
  DRAFTING: ['Drafting', 'green'],
  DONE: ['Finished', 'grey'],
}

/** Home: everything you're part of, where you stand, and how to start something new. */
export default function HomePage() {
  const router = useRouter()
  const { supabase, user, username } = useSession()
  // remembered for this tab, so coming back to Home shows the last view at once while it refreshes
  const k = `home:${user.id}:`
  const [rooms, setRooms] = useCachedState<RoomItem[] | null>(k + 'rooms', null)
  const [standings, setStandings] = useCachedState<Standing[] | null>(k + 'standings', null)
  const [recaps, setRecaps] = useCachedState<RecapItem[]>(k + 'recaps', [])
  const [fixtures, setFixtures] = useCachedState<Fixture[]>(k + 'fixtures', [])
  const [mine, setMine] = useCachedState<MyPlayersForEvent[]>(k + 'mine', [])
  const [failed, setFailed] = useCachedState<boolean>(k + 'failed', false)

  const load = useCallback(
    async (alive: () => boolean) => {
      const [drafts, auctions] = await Promise.all([
        supabase.from('draft_rooms').select('id, room_code, name, pool, status, created_at').order('created_at', { ascending: false }).limit(30),
        supabase.from('rooms').select('id, room_id, room_name, player_inventory_type, created_at').order('created_at', { ascending: false }).limit(30),
      ])
      if (!alive()) return
      const broken = Boolean(drafts.error || auctions.error)
      setFailed(broken)
      if (broken) return
      const items: RoomItem[] = [
        ...(drafts.data ?? []).map((d) => {
          const [status, tone] = DRAFT_STATUS[d.status as DraftStatus] ?? ['', 'grey']
          return { kind: 'draft' as const, id: d.id, code: d.room_code, name: d.name, event: poolLabel(d.pool), status, tone, at: d.created_at }
        }),
        ...(auctions.data ?? []).map((r) => ({
          kind: 'auction' as const,
          id: r.id,
          code: r.room_id,
          name: r.room_name,
          event: eventForInventory(r.player_inventory_type)?.name ?? r.player_inventory_type,
          status: 'Auction',
          tone: 'sky' as const,
          at: r.created_at,
        })),
      ].sort((a, b) => (b.at ?? '').localeCompare(a.at ?? ''))
      setRooms(items)

      const started = (drafts.data ?? []).filter((d) => d.status !== 'LOBBY')
      const scoredAuctions = (auctions.data ?? []).filter((r) => auctionHasLeaderboard(r.player_inventory_type))
      const auctionBoards = await Promise.all(
        scoredAuctions.map(async (r) => {
          const { data } = await supabase.rpc('auction_leaderboard', { p_room_id: r.id })
          return { r, board: data as Leaderboard | null }
        })
      )
      const [boards, teamRows] = await Promise.all([
        Promise.all(
          started.map(async (d) => {
            const { data } = await supabase.rpc('draft_leaderboard', { p_draft_id: d.id })
            return { d, board: data as Leaderboard | null }
          })
        ),
        started.length
          ? supabase.from('draft_members').select('id, username, team_name, team_emoji, team_color').in('draft_id', started.map((d) => d.id))
          : Promise.resolve({ data: [] }),
      ])
      if (!alive()) return
      const identity = new Map(((teamRows.data ?? []) as { id: string; username: string; team_name: string | null; team_emoji: string | null; team_color: string | null }[]).map((t) => [t.id, t]))
      const label = (row: { member_id: string; username: string }) => {
        const t = identity.get(row.member_id)
        return t ? teamLabel(t) : row.username
      }
      const standing: Standing[] = []
      const recapItems: RecapItem[] = []
      const myPlayers: MyPlayersForEvent[] = []
      const fx = await supabase.from('fixtures').select('match_id, team_a, team_b, starts_at').order('starts_at').limit(40)
      if (!alive()) return
      setFixtures((fx.data ?? []) as Fixture[])
      for (const { d, board } of boards) {
        const me = board?.rows.find((r) => r.user_id === user.id)
        if (!board || !me) continue
        standing.push({
          draftId: d.id,
          href: `/leaderboard/${d.id}`,
          event: poolLabel(d.pool),
          name: d.name,
          rank: me.rank,
          teams: board.rows.length,
          points: Number(me.points),
          move: rankMove(me),
          gain: pointsGain(me),
        })
        myPlayers.push({ event: poolLabel(d.pool), playerTeams: me.players.map((p) => p.team) })
        const recap = buildRecap(board, user.id, label)
        if (recap) recapItems.push({ draftId: d.id, href: `/leaderboard/${d.id}`, event: poolLabel(d.pool), recap, accent: identity.get(me.member_id)?.team_color ?? undefined })
      }
      for (const { r, board } of auctionBoards) {
        const me = board?.rows.find((x) => x.user_id === user.id)
        // an auction with no squads yet has nothing to rank
        if (!board || !me || board.rows.every((x) => x.players.length === 0)) continue
        const event = eventForInventory(r.player_inventory_type)?.name ?? r.player_inventory_type
        standing.push({
          draftId: r.id,
          href: `/leaderboard/auction/${r.id}`,
          event: event + ' auction',
          name: r.room_name,
          rank: me.rank,
          teams: board.rows.length,
          points: Number(me.points),
          move: rankMove(me),
          gain: pointsGain(me),
        })
        myPlayers.push({ event: event + ' auction', playerTeams: me.players.map((p) => p.team) })
        const recap = buildRecap(board, user.id)
        if (recap) recapItems.push({ draftId: r.id, href: `/leaderboard/auction/${r.id}`, event: event + ' auction', recap, accent: undefined })
      }
      setStandings(standing)
      setRecaps(recapItems)
      setMine(myPlayers)
    },
    [supabase, user.id, setRooms, setStandings, setRecaps, setFixtures, setMine, setFailed]
  )

  useEffect(() => {
    let live = true
    void load(() => live)
    // coming back to the app (switching apps, unlocking the phone) brings Home up to date
    let last = Date.now()
    const onVisible = () => {
      if (document.visibilityState !== 'visible' || Date.now() - last < 30_000) return
      last = Date.now()
      void load(() => live)
    }
    document.addEventListener('visibilitychange', onVisible)
    // the connection came back: catch up at once
    const onOnline = () => void load(() => live)
    window.addEventListener('online', onOnline)
    return () => {
      live = false
      document.removeEventListener('visibilitychange', onVisible)
      window.removeEventListener('online', onOnline)
    }
  }, [load])

  const refresh = useCallback(() => load(() => true), [load])

  return (
    <PullToRefresh onRefresh={refresh}>
      <PageHeader
        title={`Hi, ${username}`}
        subtitle="Your rooms, your standings, and new events."
        actions={
          <>
            <Button tone="ghost" onClick={() => router.push('/join')}>
              Join a room
            </Button>
            <Button tone="board" onClick={() => router.push('/events')}>
              + New room
            </Button>
          </>
        }
      />

      {failed && rooms != null && <LoadError stale what="your rooms" onRetry={() => void refresh()} />}
      {rooms != null && <FestiveBanner />}
      {rooms != null && rooms.length === 0 && <WelcomeTour />}
      {rooms != null && <GettingStarted hasRoom={rooms.length > 0} />}

      {recaps.length > 0 && (
        <div className="mb-4 grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
          {recaps.map((r) => (
            <RecapCard key={r.draftId} recap={r.recap} event={r.event} href={r.href} accent={r.accent} />
          ))}
        </div>
      )}

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-2" as="section">
          <h2 className="mb-3 text-sm font-semibold uppercase tracking-wide text-slate-400">Your rooms</h2>
          {rooms == null && failed ? (
            <LoadError what="your rooms" onRetry={() => void refresh()} />
          ) : rooms == null ? (
            <SkeletonList />
          ) : rooms.length === 0 ? (
            <p className="text-sm text-slate-300">
              Nothing yet. <Link href="/events" className="text-sky-300 underline">Pick an event</Link> to create a room, or join one with a code.
            </p>
          ) : (
            <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {rooms.map((r) => (
                <li key={r.kind + r.id}>
                  <Link
                    href={r.kind === 'draft' ? `/draft/${r.id}` : `/room/${r.id}`}
                    className="flex h-full items-center justify-between gap-3 rounded-xl border border-slate-700 bg-slate-900/40 px-3 py-2.5 hover:bg-white/5"
                  >
                    <span className="min-w-0">
                      <span className="block truncate font-semibold text-white">{r.event}</span>
                      <span className="block truncate text-xs text-slate-400">
                        {r.kind === 'draft' ? 'Draft' : 'Auction'} · <span className="font-mono">{r.code}</span>
                      </span>
                    </span>
                    <Badge tone={r.tone}>{r.status}</Badge>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <div className="space-y-4">
          <MatchDayCard fixtures={fixtures} mine={mine} />

          <Card as="section">
            <div className="mb-3 flex items-center justify-between">
              <h2 className="text-sm font-semibold uppercase tracking-wide text-slate-400">Standings</h2>
              <Link href="/leaderboard" className="text-xs text-sky-300 hover:underline">
                All
              </Link>
            </div>
            {standings == null ? (
              <SkeletonList />
            ) : standings.length === 0 ? (
              <p className="text-sm text-slate-300">Leaderboards appear here once one of your drafts starts.</p>
            ) : (
              <ul className="space-y-2">
                {standings.map((s) => (
                  <li key={s.draftId}>
                    <Link href={s.href} className="flex items-center gap-3 rounded-xl border border-slate-700 bg-slate-900/40 px-3 py-2.5 hover:bg-white/5">
                      <span className="w-9 text-center text-xl">{s.points > 0 && MEDALS[s.rank] ? MEDALS[s.rank] : <span className="text-base font-bold text-slate-200">{s.rank}</span>}</span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-semibold text-white">{s.event}</span>
                        <span className="block text-xs text-slate-400">
                          {s.rank} of {s.teams} · {s.name}
                        </span>
                      </span>
                      <span className="text-right">
                        <span className="block font-bold text-white">{formatPoints(s.points)}</span>
                        <span className="block text-[11px]">
                          {s.move != null && s.move !== 0 && (
                            <span className={s.move > 0 ? 'text-emerald-400' : 'text-red-400'}>
                              {s.move > 0 ? '▲' : '▼'}
                              {Math.abs(s.move)}{' '}
                            </span>
                          )}
                          {s.gain != null && s.gain !== 0 && <span className="text-emerald-300">+{formatPoints(s.gain)}</span>}
                        </span>
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </Card>

          <NotificationSettings />

          <Card as="section">
            <h2 className="mb-3 text-sm font-semibold uppercase tracking-wide text-slate-400">Events</h2>
            <ul className="space-y-2">
              {EVENTS.filter((e) => !e.comingSoon).map((e) => (
                <li key={e.id}>
                  <Link href={`/events?e=${e.id}`} className="flex items-center justify-between gap-3 rounded-xl px-3 py-2 hover:bg-white/5">
                    <span className="font-semibold text-white">{e.name}</span>
                    <span className="text-xs text-slate-400">{e.formats.map((f) => (f === 'auction' ? 'Auction' : 'Draft')).join(' · ')}</span>
                  </Link>
                </li>
              ))}
            </ul>
          </Card>
        </div>
      </div>
    </PullToRefresh>
  )
}
