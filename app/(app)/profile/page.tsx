'use client'

import { useEffect, useState } from 'react'
import { clearCachedState, useCachedState } from '@/hooks/useCachedState'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useSession } from '@/components/shell/AppShell'
import { Badge, Button, Card, EmptyState, LoadError, PageHeader, SkeletonList, cx, linkButtonClass } from '@/components/ui'
import { auctionHasLeaderboard, eventForInventory, poolLabel } from '@/lib/events'
import { MEDALS, formatPoints, type Leaderboard } from '@/lib/fantasyPoints'
import { ordinal } from '@/lib/draft'
import { formatMoney } from '@/lib/money'
import { useFestiveLook } from '@/components/season/Festive'
import { FESTIVE_UNTIL } from '@/lib/season'
import { bestBuys, bestTrade, careerPoints, pointsPerCrore, profileStats, topPlayers, type MyPlayer, type MyTrade, type RoomRecord } from '@/lib/profile'
import { leagueHistory } from '@/lib/leagueHistory'
import type { LeagueStandings } from '@/lib/leagues'

type Loaded = { records: RoomRecord[]; players: MyPlayer[]; trades?: MyTrade[]; leagueTitles?: number }

/** Your record: every room you have played, how you finished, and your best players and buys. */
export default function ProfilePage() {
  const router = useRouter()
  const { supabase, user, username } = useSession()
  const [data, setData] = useCachedState<Loaded | null>(`profile:${user.id}`, null)
  const [failed, setFailed] = useCachedState<boolean>(`profile:${user.id}:failed`, false)
  const [attempt, setAttempt] = useState(0)
  const festive = useFestiveLook()
  const [isOwner, setIsOwner] = useState(false)
  useEffect(() => {
    let live = true
    void supabase.rpc('is_app_admin').then(({ data: v }) => live && setIsOwner(v === true))
    return () => {
      live = false
    }
  }, [supabase])

  useEffect(() => {
    let live = true
    void (async () => {
      const [drafts, auctions] = await Promise.all([
        supabase.from('draft_rooms').select('id, name, pool, status, created_at').order('created_at', { ascending: false }).limit(50),
        supabase.from('rooms').select('id, room_name, player_inventory_type, created_at').order('created_at', { ascending: false }).limit(50),
      ])
      const broken = Boolean(drafts.error || auctions.error)
      if (live) setFailed(broken)
      if (broken) return
      const records: RoomRecord[] = []
      const players: MyPlayer[] = []

      const draftBoards = await Promise.all(
        (drafts.data ?? []).map(async (d) => ({
          d,
          board: d.status === 'LOBBY' ? null : ((await supabase.rpc('draft_leaderboard', { p_draft_id: d.id })).data as Leaderboard | null),
        }))
      )
      for (const { d, board } of draftBoards) {
        const me = board?.rows.find((r) => r.user_id === user.id)
        records.push({
          kind: 'draft',
          id: d.id,
          href: d.status === 'LOBBY' ? `/draft/${d.id}` : `/leaderboard/${d.id}`,
          name: d.name,
          event: poolLabel(d.pool) + ' draft',
          rank: me ? me.rank : null,
          teams: board?.rows.length ?? 0,
          points: me ? Number(me.points) : null,
          at: d.created_at,
        })
        for (const p of me?.players ?? []) players.push({ name: p.name, team: p.team, points: Number(p.points), room: d.name, kind: 'draft' })
      }

      // auctions: the board, plus what I paid for each player
      const auctionRows = auctions.data ?? []
      const { data: mine } = auctionRows.length
        ? await supabase.from('room_users').select('id, room_id').eq('user_id', user.id).in('room_id', auctionRows.map((r) => r.id))
        : { data: [] as { id: string; room_id: string }[] }
      const myIds = (mine ?? []).map((m) => m.id)
      const { data: bought } = myIds.length
        ? await supabase.from('room_players').select('room_id, sold_price, player_inventory!inner(player_name, team)').eq('status', 'SOLD').in('sold_to_user_id', myIds)
        : { data: [] }
      const priceOf = new Map<string, number>()
      for (const b of (bought ?? []) as { room_id: string; sold_price: number | null; player_inventory: { player_name: string; team: string | null } | { player_name: string; team: string | null }[] }[]) {
        const inv = Array.isArray(b.player_inventory) ? b.player_inventory[0] : b.player_inventory
        if (inv) priceOf.set(`${b.room_id}|${inv.player_name.toLowerCase()}`, Number(b.sold_price ?? 0))
      }
      const auctionBoards = await Promise.all(
        auctionRows.map(async (r) => ({
          r,
          board: auctionHasLeaderboard(r.player_inventory_type) ? ((await supabase.rpc('auction_leaderboard', { p_room_id: r.id })).data as Leaderboard | null) : null,
        }))
      )
      for (const { r, board } of auctionBoards) {
        const me = board?.rows.find((x) => x.user_id === user.id)
        const scored = Boolean(board && me && !board.rows.every((x) => x.players.length === 0))
        records.push({
          kind: 'auction',
          id: r.id,
          href: scored ? `/leaderboard/auction/${r.id}` : `/room/${r.id}`,
          name: r.room_name,
          event: (eventForInventory(r.player_inventory_type)?.name ?? r.player_inventory_type) + ' auction',
          rank: scored && me ? me.rank : null,
          teams: board?.rows.length ?? 0,
          points: scored && me ? Number(me.points) : null,
          at: r.created_at,
        })
        for (const p of me?.players ?? [])
          players.push({ name: p.name, team: p.team, points: Number(p.points), room: r.room_name, kind: 'auction', price: priceOf.get(`${r.id}|${p.name.toLowerCase()}`) ?? null })
      }

      records.sort((a, b) => (b.at ?? '').localeCompare(a.at ?? ''))
      // trades and league titles (best effort: the page works without them)
      const trades = ((await supabase.rpc('my_trades')).data ?? []) as MyTrade[]
      let leagueTitles = 0
      const { data: leagues } = await supabase.rpc('my_leagues')
      const today = new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10)
      for (const l of (leagues ?? []) as { id: string }[]) {
        const { data: st } = await supabase.rpc('league_standings', { p_league_id: l.id })
        if (st) leagueTitles += leagueHistory(st as LeagueStandings, today).allTime.find((r) => r.user_id === user.id)?.titles ?? 0
      }
      if (live) setData({ records, players, trades, leagueTitles })
    })()
    return () => {
      live = false
    }
  }, [supabase, user.id, setData, setFailed, attempt])

  async function logout() {
    await supabase.auth.signOut()
    clearCachedState()
    router.push('/auth')
  }

  const stats = data ? profileStats(data.records) : null
  const top = data ? topPlayers(data.players) : []
  const buys = data ? bestBuys(data.players) : []
  const trade = data ? bestTrade(data.trades ?? []) : null
  const since = user.created_at ? new Date(user.created_at).toLocaleDateString('en-GB', { month: 'long', year: 'numeric' }) : null

  return (
    <div>
      <PageHeader
        title={username}
        subtitle={[user.email, since && `Playing since ${since}`].filter(Boolean).join(' · ')}
        actions={
          <>
            {isOwner && (
              <Link href="/admin" className={linkButtonClass}>
                Owner dashboard
              </Link>
            )}
            <Button tone="ghost" onClick={() => void logout()}>
              Log out
            </Button>
          </>
        }
      />

      {festive.inSeason && (
        <Card as="section" className="mb-4 flex flex-wrap items-center gap-3">
          <span className="min-w-0 flex-1">
            <span className="block font-semibold text-white">Festive look</span>
            <span className="block text-xs text-slate-400">
              Holiday colours and a little snow, until {new Date(FESTIVE_UNTIL + 'T12:00:00').toLocaleDateString('en-GB', { day: 'numeric', month: 'long' })}. Just for this device.
            </span>
          </span>
          <Button size="sm" tone={festive.on ? 'ghost' : 'draft'} aria-pressed={festive.on} onClick={() => festive.setOn(!festive.on)}>
            {festive.on ? 'Turn off' : 'Turn on'}
          </Button>
        </Card>
      )}

      {failed && data && <LoadError stale what="your profile" onRetry={() => setAttempt((a) => a + 1)} />}
      {!data && failed ? (
        <LoadError what="your profile" onRetry={() => setAttempt((a) => a + 1)} />
      ) : !data || !stats ? (
        <SkeletonList rows={4} />
      ) : data.records.length === 0 ? (
        <EmptyState
          title="No rooms yet"
          action={
            <Link href="/events" className={linkButtonClass}>
              Find an event
            </Link>
          }
        >
          Your record builds up here as you play drafts and auctions.
        </EmptyState>
      ) : (
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 sm:gap-3">
            <Tile label="Rooms" value={String(stats.rooms)} />
            <Tile label="Titles" value={String(stats.titles)} accent={stats.titles > 0} />
            <Tile label="Podiums" value={String(stats.podiums)} />
            <Tile label="Best finish" value={stats.best ? `${ordinal(stats.best.rank)}` : '–'} hint={stats.best ? `of ${stats.best.teams} · ${stats.best.name}` : 'Nothing ranked yet'} />
            <Tile label="Career points" value={formatPoints(careerPoints(data.records))} hint="Across every ranked room" />
            <Tile label="League titles" value={String(data.leagueTitles ?? 0)} accent={(data.leagueTitles ?? 0) > 0} hint="Season wins in your leagues" />
            <Tile label="Trades" value={String(data.trades?.length ?? 0)} hint={trade ? `Best: +${formatPoints(trade.gain)} pts` : 'Accepted swaps'} />
          </div>

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
            <Card as="section" className="lg:col-span-2">
              <h2 className="mb-3 text-sm font-semibold uppercase tracking-wide text-slate-400">Your rooms</h2>
              <ul className="space-y-2">
                {data.records.map((r) => (
                  <li key={`${r.kind}-${r.id}`}>
                    <Link href={r.href} className="flex items-center gap-3 rounded-xl border border-white/10 bg-white/[0.03] px-3 py-3 hover:border-white/25">
                      <span className="min-w-0 flex-1">
                        <span className="block truncate font-semibold text-white">{r.name}</span>
                        <span className="block truncate text-xs text-slate-400">{r.event}</span>
                      </span>
                      {r.rank != null ? (
                        <span className="shrink-0 text-right">
                          <span className="block font-display text-lg font-bold text-white tnum">
                            {MEDALS[r.rank] ? `${MEDALS[r.rank]} ` : ''}
                            {ordinal(r.rank)}
                            <span className="text-sm font-semibold text-slate-400"> of {r.teams}</span>
                          </span>
                          {r.points != null && <span className="block text-xs text-slate-400 tnum">{formatPoints(r.points)} pts</span>}
                        </span>
                      ) : (
                        <Badge tone="grey">Not ranked yet</Badge>
                      )}
                    </Link>
                  </li>
                ))}
              </ul>
            </Card>

            <div className="space-y-4">
              <Card as="section">
                <h2 className="mb-3 text-sm font-semibold uppercase tracking-wide text-slate-400">Your top scorers</h2>
                {top.length === 0 ? (
                  <p className="text-sm text-slate-400">Points show up here after your players’ first matches.</p>
                ) : (
                  <ol className="space-y-2">
                    {top.map((p, i) => (
                      <li key={`${p.name}-${p.team}`} className="flex items-center gap-3">
                        <span className="w-5 shrink-0 text-center text-xs font-bold text-slate-500">{i + 1}</span>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-sm font-semibold text-white">{p.name}</span>
                          <span className="block truncate text-xs text-slate-400">
                            {p.team} · {p.room}
                          </span>
                        </span>
                        <span className="shrink-0 font-display text-lg font-bold text-emerald-300 tnum">{formatPoints(p.points)}</span>
                      </li>
                    ))}
                  </ol>
                )}
              </Card>

              {trade && (
                <Card as="section">
                  <h2 className="mb-1 text-sm font-semibold uppercase tracking-wide text-slate-400">Best trade</h2>
                  <p className="text-sm text-white">
                    <span className="text-emerald-300">+ {trade.got}</span> <span className="text-slate-400">for</span> <span className="text-red-300">− {trade.gave}</span>
                  </p>
                  <p className="mt-1 text-xs text-slate-400">
                    {trade.room_name} · since the swap {formatPoints(trade.got_points)} v {formatPoints(trade.gave_points)} pts
                  </p>
                  <p className="mt-2 font-display text-2xl font-bold text-emerald-300 tnum">+{formatPoints(trade.gain)} pts</p>
                </Card>
              )}

              {buys.length > 0 && (
                <Card as="section">
                  <h2 className="mb-1 text-sm font-semibold uppercase tracking-wide text-slate-400">Best buys</h2>
                  <p className="mb-3 text-xs text-slate-500">Points for every crore you paid.</p>
                  <ol className="space-y-2">
                    {buys.map((p) => (
                      <li key={`${p.room}-${p.name}`} className="flex items-center gap-3">
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-sm font-semibold text-white">{p.name}</span>
                          <span className="block truncate text-xs text-slate-400">
                            {formatMoney(p.price ?? 0)} · {formatPoints(p.points)} pts · {p.room}
                          </span>
                        </span>
                        <span className="shrink-0 text-right">
                          <span className="block font-display text-lg font-bold text-amber-300 tnum">{formatPoints(pointsPerCrore(p) ?? 0)}</span>
                          <span className="block text-[10px] uppercase tracking-wider text-slate-500">pts / Cr</span>
                        </span>
                      </li>
                    ))}
                  </ol>
                </Card>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

function Tile({ label, value, hint, accent = false }: { label: string; value: string; hint?: string; accent?: boolean }) {
  return (
    <Card className="!p-3 sm:!p-4">
      <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">{label}</p>
      <p className={cx('mt-1 font-display text-3xl font-extrabold tnum', accent ? 'text-emerald-300' : 'text-white')}>{value}</p>
      {hint && <p className="mt-0.5 truncate text-xs text-slate-400">{hint}</p>}
    </Card>
  )
}
