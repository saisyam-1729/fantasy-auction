'use client'

import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { useSession } from '@/components/shell/AppShell'
import { Badge, Button, Card, EmptyState, PageHeader, SkeletonList } from '@/components/ui'
import { poolLabel } from '@/lib/events'

type Overview = {
  points_day: string
  sync: { pool: string; day: string; ran_at: string; matched: number; source_rows: number; unmatched: number; runs_today: number }[]
  users: { total: number; this_week: number; active_week: number; recent: { username: string; created_at: string }[] }
  auctions: Record<string, number>
  drafts: Record<string, number>
  live_rooms: { kind: 'auction' | 'draft'; id: string; name: string; status: string; event: string; players: number; updated_at: string }[]
  errors: { day: number; recent: { at: string; message: string; path: string; source: string }[] }
}

const when = (iso: string) => new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })

/** For the site's owners (supabase/owner.sql): nightly updates, rooms, new people, browser errors. */
export default function OwnerPage() {
  const { supabase } = useSession()
  const [data, setData] = useState<Overview | null>(null)
  const [denied, setDenied] = useState(false)
  const [loading, setLoading] = useState(true)

  const load = useCallback(async () => {
    setLoading(true)
    const { data: v, error } = await supabase.rpc('owner_overview')
    setLoading(false)
    if (error) setDenied(true)
    else setData(v as Overview)
  }, [supabase])

  useEffect(() => {
    let live = true
    void supabase.rpc('owner_overview').then(({ data: v, error }) => {
      if (!live) return
      setLoading(false)
      if (error) setDenied(true)
      else setData(v as Overview)
    })
    return () => {
      live = false
    }
  }, [supabase])

  if (denied)
    return (
      <EmptyState title="Owners only">
        This page is for the people who run the site.{' '}
        <Link href="/dashboard" className="text-sky-300 underline">
          Back home
        </Link>
      </EmptyState>
    )
  if (!data) return <SkeletonList rows={5} />

  const stale = data.sync.filter((s) => s.day < data.points_day)
  return (
    <div className="space-y-4">
      <PageHeader
        title="Owner dashboard"
        subtitle={`Update day ${data.points_day}`}
        actions={
          <Button tone="ghost" onClick={() => void load()} disabled={loading}>
            {loading ? 'Refreshing…' : 'Refresh'}
          </Button>
        }
      />

      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 sm:gap-3">
        <Stat label="People" value={data.users.total} hint={`${data.users.this_week} new this week`} />
        <Stat label="Signed in this week" value={data.users.active_week} />
        <Stat label="Live rooms" value={data.live_rooms.length} hint="Running or touched today" />
        <Stat label="Errors, 24 h" value={data.errors.day} warn={data.errors.day > 0} />
      </div>

      <Card as="section">
        <h2 className="mb-2 text-sm font-semibold uppercase tracking-wide text-slate-400">Nightly points update</h2>
        {stale.length > 0 && <p className="mb-2 text-sm text-amber-300">Not updated for today yet: {stale.map((s) => poolLabel(s.pool)).join(', ')}</p>}
        {data.sync.length === 0 ? (
          <p className="text-sm text-slate-400">No updates have run yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <caption className="sr-only">Latest update per event</caption>
              <thead>
                <tr className="text-left text-xs uppercase tracking-wide text-slate-400">
                  <th className="py-1 pr-2">Event</th>
                  <th className="py-1 pr-2">Day</th>
                  <th className="py-1 pr-2">Ran</th>
                  <th className="py-1 pr-2 text-right">Matched</th>
                  <th className="py-1 text-right">Unmatched</th>
                </tr>
              </thead>
              <tbody>
                {data.sync.map((s) => (
                  <tr key={s.pool} className="border-t border-white/5">
                    <td className="py-1.5 pr-2 text-white">{poolLabel(s.pool)}</td>
                    <td className="py-1.5 pr-2">
                      {s.day} {s.day < data.points_day ? <Badge tone="amber">behind</Badge> : <Badge tone="green">today</Badge>}
                    </td>
                    <td className="py-1.5 pr-2 text-slate-300">{when(s.ran_at)}</td>
                    <td className="py-1.5 pr-2 text-right">
                      {s.matched}/{s.source_rows}
                    </td>
                    <td className={s.unmatched ? 'py-1.5 text-right text-amber-300' : 'py-1.5 text-right text-slate-400'}>{s.unmatched}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card as="section">
          <h2 className="mb-2 text-sm font-semibold uppercase tracking-wide text-slate-400">Rooms</h2>
          <p className="mb-3 text-xs text-slate-400">
            Auctions: {Object.entries(data.auctions).map(([k, n]) => `${n} ${k.toLowerCase()}`).join(', ') || 'none'} · Drafts:{' '}
            {Object.entries(data.drafts).map(([k, n]) => `${n} ${k.toLowerCase()}`).join(', ') || 'none'}
          </p>
          {data.live_rooms.length === 0 ? (
            <p className="text-sm text-slate-400">Nothing running right now.</p>
          ) : (
            <ul className="space-y-1.5">
              {data.live_rooms.map((r) => (
                <li key={r.kind + r.id}>
                  <Link href={r.kind === 'draft' ? `/draft/${r.id}` : `/room/${r.id}`} className="flex items-center gap-2 rounded-lg bg-white/[0.03] px-3 py-2 text-sm hover:bg-white/[0.06]">
                    <span className="min-w-0 flex-1 truncate text-white">{r.name}</span>
                    <span className="text-xs text-slate-400">
                      {poolLabel(r.event)} · {r.players} in
                    </span>
                    <Badge tone={r.kind === 'draft' ? 'sky' : 'green'}>{r.status.toLowerCase()}</Badge>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card as="section">
          <h2 className="mb-2 text-sm font-semibold uppercase tracking-wide text-slate-400">New this week</h2>
          {data.users.recent.length === 0 ? (
            <p className="text-sm text-slate-400">No one new this week.</p>
          ) : (
            <ul className="space-y-1 text-sm">
              {data.users.recent.map((u, i) => (
                <li key={i} className="flex justify-between">
                  <span className="text-white">{u.username}</span>
                  <span className="text-slate-400">{when(u.created_at)}</span>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      <Card as="section">
        <h2 className="mb-2 text-sm font-semibold uppercase tracking-wide text-slate-400">Recent browser errors</h2>
        {data.errors.recent.length === 0 ? (
          <p className="text-sm text-slate-400">None recorded.</p>
        ) : (
          <ul className="space-y-1.5 text-sm">
            {data.errors.recent.map((e, i) => (
              <li key={i} className="rounded-lg bg-white/[0.03] px-3 py-2">
                <span className="block break-words text-red-200">{e.message}</span>
                <span className="block text-xs text-slate-400">
                  {when(e.at)} · {e.path} · {e.source}
                </span>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  )
}

function Stat({ label, value, hint, warn = false }: { label: string; value: number; hint?: string; warn?: boolean }) {
  return (
    <Card className="!p-3 sm:!p-4">
      <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">{label}</p>
      <p className={warn ? 'mt-1 font-display text-3xl font-extrabold text-amber-300 tnum' : 'mt-1 font-display text-3xl font-extrabold text-white tnum'}>{value}</p>
      {hint && <p className="mt-0.5 truncate text-xs text-slate-400">{hint}</p>}
    </Card>
  )
}
