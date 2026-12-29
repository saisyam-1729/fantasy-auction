'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useSession } from '@/components/shell/AppShell'
import { Badge, Button, Card, LoadError, PageHeader, inputClass, SkeletonList } from '@/components/ui'
import { parseInviteHash } from '@/lib/invite'
import type { LeagueListItem } from '@/lib/leagues'
import { useCachedState } from '@/hooks/useCachedState'

/** Season leagues: a running total for a friend group across drafts and auctions. */
export default function LeaguesPage() {
  const router = useRouter()
  const { supabase, user } = useSession()
  const [leagues, setLeagues] = useCachedState<LeagueListItem[] | null>(`leagues:${user.id}`, null)
  const [failed, setFailed] = useCachedState<boolean>(`leagues:${user.id}:failed`, false)
  const [name, setName] = useState('')
  const [code, setCode] = useState('')
  const [key, setKey] = useState('')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const tried = useRef(false)

  const load = useCallback(async () => {
    const { data, error } = await supabase.rpc('my_leagues')
    setFailed(Boolean(error))
    if (error) return
    setLeagues(((data ?? []) as LeagueListItem[]).map((l) => ({ ...l, members: Number(l.members), rooms: Number(l.rooms) })))
  }, [supabase, setLeagues, setFailed])

  useEffect(() => {
    void load()
  }, [load])

  async function join(c: string, k: string) {
    if (!c || !k) return setMessage('Enter both the league code and the key.')
    setBusy(true)
    setMessage('')
    const { data, error } = await supabase.rpc('join_league', { p_code: c, p_key: k })
    if (error || !data) {
      setMessage(error?.message ?? 'Could not join.')
      setBusy(false)
      return
    }
    router.push(`/leagues/${data}`)
  }

  // an invite link (/leagues#code=...&key=...) fills the form and joins straight away
  useEffect(() => {
    if (tried.current) return
    tried.current = true
    const fromLink = parseInviteHash(window.location.hash)
    if (fromLink.code) {
      window.history.replaceState(null, '', '/leagues')
      setCode(fromLink.code)
      setKey(fromLink.key)
      if (fromLink.key) void join(fromLink.code, fromLink.key)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- run once on arrival
  }, [])

  async function create() {
    setBusy(true)
    setMessage('')
    const { data, error } = await supabase.rpc('create_league', { p_name: name })
    if (error || !data) {
      setMessage(error?.message ?? 'Could not create the league.')
      setBusy(false)
      return
    }
    router.push(`/leagues/${(data as { id: string }).id}`)
  }

  return (
    <div>
      <PageHeader title="Leagues" subtitle="Running totals for your group across drafts and auctions." />
      {message && <div className="mb-4 max-w-2xl rounded-xl border border-red-500/50 bg-red-500/20 p-3 text-sm text-red-100">{message}</div>}

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <Card>
          <h2 className="mb-3 text-lg font-bold text-white">Your leagues</h2>
          {failed && leagues != null && <LoadError stale what="your leagues" onRetry={() => void load()} />}
          {leagues == null && failed ? (
            <LoadError what="your leagues" onRetry={() => void load()} />
          ) : leagues == null ? (
            <SkeletonList />
          ) : leagues.length === 0 ? (
            <p className="text-sm text-slate-300">No leagues yet. Start one, or join with a friend’s code.</p>
          ) : (
            <ul className="space-y-2">
              {leagues.map((l) => (
                <li key={l.id}>
                  <Link href={`/leagues/${l.id}`} className="flex items-center gap-3 rounded-xl border border-slate-700 bg-slate-900/40 px-4 py-3 hover:border-slate-500">
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-semibold text-white">{l.name}</span>
                      <span className="block text-xs text-slate-400">
                        {l.members} {l.members === 1 ? 'person' : 'people'} · {l.rooms} {l.rooms === 1 ? 'room' : 'rooms'}
                      </span>
                    </span>
                    {l.is_owner && <Badge tone="yellow">Owner</Badge>}
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <div className="space-y-4">
          <Card>
            <h2 className="mb-3 text-lg font-bold text-white">Start a league</h2>
            <label className="mb-2 block text-sm font-medium text-slate-300" htmlFor="league-name">
              Name
            </label>
            <input id="league-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={40} placeholder="e.g. Friday Night Fantasy" className={inputClass} />
            <Button tone="board" className="mt-3 w-full" disabled={busy || !name.trim()} onClick={() => void create()}>
              Create league
            </Button>
          </Card>

          <Card>
            <h2 className="mb-3 text-lg font-bold text-white">Join a league</h2>
            <div className="space-y-3">
              <input value={code} onChange={(e) => setCode(e.target.value)} placeholder="League code" aria-label="League code" className={inputClass} />
              <input value={key} onChange={(e) => setKey(e.target.value)} inputMode="numeric" maxLength={6} placeholder="Key (6 digits)" aria-label="League key" className={inputClass} />
              <Button className="w-full" disabled={busy} onClick={() => void join(code.trim(), key.trim())}>
                Join league
              </Button>
            </div>
          </Card>
        </div>
      </div>
    </div>
  )
}
