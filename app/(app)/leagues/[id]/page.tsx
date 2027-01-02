'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { useParams, useRouter } from 'next/navigation'
import { useSession } from '@/components/shell/AppShell'
import { Badge, Button, Card, PageHeader, cx, Skeleton } from '@/components/ui'
import { poolLabel, eventForInventory } from '@/lib/events'
import { formatPoints } from '@/lib/fantasyPoints'
import HeadToHead from '@/components/leagues/HeadToHead'
import LeagueHistory from '@/components/leagues/LeagueHistory'
import { shareOrCopy } from '@/lib/share'
import { champions, leagueInviteText, scoringText, type LeagueStandings } from '@/lib/leagues'

type Mine = { kind: 'draft' | 'auction'; id: string; name: string; event: string }

/** One league: the running table, the rooms that count, and (for the owner) the controls. */
export default function LeaguePage() {
  const { id } = useParams<{ id: string }>()
  const router = useRouter()
  const { supabase, user } = useSession()
  const [data, setData] = useState<LeagueStandings | null>(null)
  const [error, setError] = useState('')
  const [mine, setMine] = useState<Mine[]>([])
  const [pick, setPick] = useState('')
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<{ text: string; bad?: boolean } | null>(null)
  const [confirm, setConfirm] = useState<'delete' | null>(null)

  const flash = useCallback((text: string, bad = false) => {
    setNotice({ text, bad })
    window.setTimeout(() => setNotice((n) => (n?.text === text ? null : n)), 3500)
  }, [])

  const load = useCallback(async () => {
    const { data: s, error: e } = await supabase.rpc('league_standings', { p_league_id: id })
    if (e || !s) {
      setError(e?.message ?? 'This league does not exist, or you are not in it.')
      return
    }
    setError('')
    setData(s as LeagueStandings)
  }, [supabase, id])

  useEffect(() => {
    void (async () => {
      await load()
      const [drafts, auctions] = await Promise.all([
        supabase.from('draft_rooms').select('id, name, pool, status').neq('status', 'LOBBY').order('created_at', { ascending: false }).limit(50),
        supabase.from('rooms').select('id, room_name, player_inventory_type').order('created_at', { ascending: false }).limit(50),
      ])
      setMine([
        ...(drafts.data ?? []).map((d) => ({ kind: 'draft' as const, id: d.id as string, name: d.name as string, event: poolLabel(d.pool) })),
        ...(auctions.data ?? []).map((r) => ({ kind: 'auction' as const, id: r.id as string, name: r.room_name as string, event: eventForInventory(r.player_inventory_type)?.name ?? String(r.player_inventory_type) })),
      ])
    })()
  }, [supabase, load])

  async function act(fn: string, args: Record<string, unknown>, ok?: string, then?: () => void) {
    setBusy(true)
    const { error: e } = await supabase.rpc(fn, args)
    setBusy(false)
    if (e) return flash(e.message, true)
    if (ok) flash(ok)
    if (then) then()
    else await load()
  }

  const attached = useMemo(() => new Set((data?.rooms ?? []).map((r) => `${r.kind}:${r.room_id}`)), [data])
  const addable = mine.filter((m) => !attached.has(`${m.kind}:${m.id}`))
  const isOwner = data?.league.owner_id === user.id
  const champs = data ? champions(data.table) : []

  async function copyInvite() {
    if (!data) return
    const r = await shareOrCopy(leagueInviteText(window.location.origin, data.league.name, data.league.code, data.league.key))
    if (r === 'copied') flash('Invite copied: paste it to your friends')
    else if (r === 'failed') flash('Could not share. Send the code and key by hand.', true)
  }

  if (error && !data) {
    return (
      <Card className="mx-auto max-w-md text-center">
        <p className="mb-4 text-red-200">{error}</p>
        <Button onClick={() => router.push('/leagues')}>Back to leagues</Button>
      </Card>
    )
  }
  if (!data) return <div className="space-y-4"><Skeleton className="h-10 w-2/3 max-w-sm" /><Skeleton className="h-64" /></div>

  const counting = data.rooms.filter((r) => r.counts).length

  return (
    <div>
      <PageHeader
        title={data.league.name}
        subtitle={
          <>
            Code <span className="font-mono text-white">{data.league.code}</span> · key <span className="font-mono text-white">{data.league.key}</span> · {data.table.length} {data.table.length === 1 ? 'person' : 'people'} · {counting}{' '}
            {counting === 1 ? 'room counts' : 'rooms count'}
          </>
        }
        actions={
          <>
            <Button size="sm" onClick={() => void copyInvite()}>
              Copy invite
            </Button>
            <Link href="/leagues" className="rounded-xl bg-white/10 px-3 py-1.5 text-xs font-semibold text-slate-200 hover:bg-white/20">
              All leagues
            </Link>
          </>
        }
      />
      {notice && (
        <div role="status" className={cx('mb-4 rounded-xl border p-3 text-sm font-medium', notice.bad ? 'border-red-500/50 bg-red-500/20 text-red-100' : 'border-emerald-500/50 bg-emerald-500/20 text-emerald-100')}>
          {notice.text}
        </div>
      )}

      {champs.length > 0 && (
        <div className="mb-4 rounded-2xl border border-amber-400/50 bg-amber-500/15 p-4">
          <p className="text-2xl font-black text-white">
            {champs.length > 1 ? 'Joint champions' : 'Champion'}: {champs.map((c) => c.username).join(' & ')}
          </p>
          <p className="text-xs text-amber-100">
            {champs[0].league_points} league points · {champs[0].wins} {champs[0].wins === 1 ? 'win' : 'wins'}
          </p>
        </div>
      )}

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <Card>
          <h2 className="mb-3 text-lg font-bold text-white">Table</h2>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <caption className="sr-only">League table</caption>
              <thead>
                <tr className="text-left text-xs uppercase tracking-wide text-slate-400">
                  <th className="py-1 pr-2">#</th>
                  <th className="py-1 pr-2">Name</th>
                  <th className="py-1 pr-2 text-right">League pts</th>
                  <th className="py-1 pr-2 text-right">Wins</th>
                  <th className="py-1 pr-2 text-right">Rooms</th>
                  <th className="py-1 text-right">Fantasy pts</th>
                </tr>
              </thead>
              <tbody>
                {data.table.map((r) => (
                  <tr key={r.user_id} className={cx('border-t border-slate-700/70', r.user_id === user.id && 'bg-emerald-500/10')}>
                    <td className="py-2 pr-2 font-bold text-slate-300">{r.events > 0 ? r.rank : '–'}</td>
                    <td className="py-2 pr-2 text-white">
                      {r.username}
                      {r.user_id === user.id && <span className="text-slate-400"> (you)</span>}
                    </td>
                    <td className="py-2 pr-2 text-right font-bold text-white">{r.league_points}</td>
                    <td className="py-2 pr-2 text-right text-slate-200">{r.wins}</td>
                    <td className="py-2 pr-2 text-right text-slate-200">{r.events}</td>
                    <td className="py-2 text-right text-slate-300">{formatPoints(Number(r.fantasy_points))}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="mt-3 text-xs text-slate-400">
            Per room, members earn {scoringText(data.scoring)} league points for 1st to {data.scoring.length}th. Ties share.
          </p>
        </Card>

        <Card>
          <h2 className="mb-3 text-lg font-bold text-white">Add a room</h2>
          <p className="mb-3 text-xs text-slate-400">Pick a draft or auction you are in. It counts once two league members played in it.</p>
          <select
            value={pick}
            onChange={(e) => setPick(e.target.value)}
            aria-label="Room to add"
            className="w-full min-w-0 rounded-lg border border-slate-600 bg-slate-800/60 px-3 py-2 text-sm text-white focus:outline-none focus:ring-2 focus:ring-emerald-500"
          >
            <option value="">Choose a room…</option>
            {addable.map((m) => (
              <option key={m.kind + m.id} value={m.kind + ':' + m.id}>
                {m.event} · {m.name} ({m.kind})
              </option>
            ))}
          </select>
          <Button
            className="mt-3"
            size="sm"
            tone="board"
            disabled={busy || !pick}
            onClick={() => {
              const [kind, rid] = pick.split(':')
              setPick('')
              void act('league_attach_room', { p_league_id: id, p_kind: kind, p_room_id: rid }, 'Room added')
            }}
          >
            Add to league
          </Button>
        </Card>
      </div>

      <HeadToHead supabase={supabase} leagueId={id} userId={user.id} reloadKey={data.rooms.length} isOwner={data.league.owner_id === user.id} />
      <LeagueHistory supabase={supabase} standings={data} userId={user.id} />

      <h2 className="mb-2 mt-6 text-sm font-semibold uppercase tracking-wide text-slate-400">Rooms</h2>
      {data.rooms.length === 0 ? (
        <p className="text-sm text-slate-400">No rooms yet. Add a draft or auction to start the table.</p>
      ) : (
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          {data.rooms.map((r) => (
            <Card key={r.kind + r.room_id}>
              <div className="mb-2 flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="truncate font-semibold text-white">{r.name}</p>
                  <p className="text-xs text-slate-400">
                    {r.kind === 'draft' ? poolLabel(r.event) : eventForInventory(r.event)?.name ?? r.event} · {r.kind}
                  </p>
                </div>
                <div className="flex shrink-0 gap-1.5">
                  {r.frozen && <Badge tone="sky">Final</Badge>}
                  {!r.counts && <Badge tone="grey">Not counted</Badge>}
                </div>
              </div>
              {r.results.length === 0 ? (
                <p className="text-xs text-slate-500">No league members have a team here yet.</p>
              ) : (
                <ol className="space-y-1 text-sm">
                  {r.results.map((x) => (
                    <li key={x.user_id} className="flex items-center gap-2">
                      <span className="w-5 text-xs font-bold text-slate-400">{x.place}</span>
                      <span className="min-w-0 flex-1 truncate text-slate-100">{x.username}</span>
                      <span className="text-xs text-slate-400">{formatPoints(Number(x.points))} pts</span>
                      {r.counts && <span className="w-12 text-right text-xs font-semibold text-emerald-300">+{x.league_points}</span>}
                    </li>
                  ))}
                </ol>
              )}
              <div className="mt-3 flex flex-wrap items-center gap-3 text-xs">
                <Link href={r.kind === 'draft' ? `/leaderboard/${r.room_id}` : `/leaderboard/auction/${r.room_id}`} className="text-sky-300 hover:text-sky-200">
                  Room leaderboard
                </Link>
                {isOwner && (
                  <>
                    <button type="button" disabled={busy} className="text-amber-200 hover:text-amber-100" onClick={() => void act('league_freeze_room', { p_league_id: id, p_kind: r.kind, p_room_id: r.room_id, p_on: !r.frozen }, r.frozen ? 'Following live points again' : 'Result frozen')}>
                      {r.frozen ? 'Unfreeze' : 'Freeze result'}
                    </button>
                    <button type="button" disabled={busy} className="text-red-300 hover:text-red-200" onClick={() => void act('league_detach_room', { p_league_id: id, p_kind: r.kind, p_room_id: r.room_id }, 'Room removed')}>
                      Remove
                    </button>
                  </>
                )}
              </div>
            </Card>
          ))}
        </div>
      )}

      <div className="mt-6 flex flex-wrap gap-2">
        {isOwner ? (
          confirm === 'delete' ? (
            <>
              <Button size="sm" tone="danger" disabled={busy} onClick={() => void act('delete_league', { p_league_id: id }, undefined, () => router.push('/leagues'))}>
                Delete for everyone
              </Button>
              <Button size="sm" onClick={() => setConfirm(null)}>
                Cancel
              </Button>
            </>
          ) : (
            <Button size="sm" tone="danger" onClick={() => setConfirm('delete')}>
              Delete league
            </Button>
          )
        ) : (
          <Button size="sm" tone="danger" disabled={busy} onClick={() => void act('leave_league', { p_league_id: id }, undefined, () => router.push('/leagues'))}>
            Leave league
          </Button>
        )}
      </div>
      {isOwner && <p className="mt-2 text-xs text-slate-500">Freeze a result when a competition ends so later point changes don’t move it.</p>}
    </div>
  )
}
