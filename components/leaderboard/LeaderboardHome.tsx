'use client'

import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { useSession } from '@/components/shell/AppShell'
import { useCachedState } from '@/hooks/useCachedState'
import { auctionHasLeaderboard, eventForInventory, poolLabel } from '@/lib/events'
import { PageHeader, SkeletonList, EmptyState, LoadError } from '@/components/ui'

type MyEvent = { kind: 'draft' | 'auction'; id: string; code: string; name: string; label: string; at: string }

/** The Leaderboard tab: sub-tabs (Events for now) listing the events you took part in. */
export default function LeaderboardHome() {
  const router = useRouter()
  const { supabase, user } = useSession()
  const [events, setEvents] = useCachedState<MyEvent[] | null>(`boards:${user.id}`, null)
  const [failed, setFailed] = useCachedState<boolean>(`boards:${user.id}:failed`, false)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    let live = true
    void Promise.all([
      supabase.from('draft_rooms').select('id, room_code, name, pool, status, started_at, created_at').neq('status', 'LOBBY'),
      supabase.from('rooms').select('id, room_id, room_name, player_inventory_type, created_at'),
    ]).then(([drafts, auctions]) => {
      if (!live) return
      const broken = Boolean(drafts.error || auctions.error)
      setFailed(broken)
      if (broken) return
      const items: MyEvent[] = [
        ...(drafts.data ?? []).map((d) => ({
          kind: 'draft' as const,
          id: d.id as string,
          code: d.room_code as string,
          name: d.name as string,
          label: poolLabel(d.pool as string),
          at: ((d.started_at ?? d.created_at) as string) ?? '',
        })),
        ...(auctions.data ?? [])
          .filter((r) => auctionHasLeaderboard(r.player_inventory_type as string))
          .map((r) => ({
            kind: 'auction' as const,
            id: r.id as string,
            code: r.room_id as string,
            name: r.room_name as string,
            label: eventForInventory(r.player_inventory_type as string)?.name ?? (r.player_inventory_type as string),
            at: (r.created_at as string) ?? '',
          })),
      ].sort((a, b) => b.at.localeCompare(a.at))
      setEvents(items)
    })
    return () => {
      live = false
    }
  }, [supabase, setEvents, setFailed, attempt])

  return (
    <div className="mx-auto max-w-6xl">
      <PageHeader title="Leaderboards" subtitle="Fantasy standings for the events you drafted in. Points update every night." />
      {failed && events != null && <LoadError stale what="your leaderboards" onRetry={() => setAttempt((a) => a + 1)} />}
      {events == null && failed ? (
        <LoadError what="your leaderboards" onRetry={() => setAttempt((a) => a + 1)} />
      ) : events == null ? (
        <SkeletonList />
      ) : events.length === 0 ? (
        <EmptyState title="No leaderboards yet">Leaderboards appear here once a draft starts, or once you join an ILT20 auction.</EmptyState>
      ) : (
        <ul className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
          {events.map((e) => (
            <li key={e.kind + e.id}>
              <button
                type="button"
                onClick={() => router.push(e.kind === 'draft' ? `/leaderboard/${e.id}` : `/leaderboard/auction/${e.id}`)}
                className="w-full rounded-2xl border border-slate-600 bg-slate-900/40 px-4 py-3 text-left hover:bg-white/5 transition flex items-center justify-between gap-3"
              >
                <span className="min-w-0">
                  <span className="block font-bold text-white truncate">{e.label}</span>
                  <span className="block text-xs text-slate-400 truncate">
                    {e.name} {e.kind} · <span className="font-mono">{e.code}</span>
                  </span>
                </span>
                <span className="shrink-0 text-sm font-semibold text-sky-300">View</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
