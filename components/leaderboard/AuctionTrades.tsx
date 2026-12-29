'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import type { SupabaseClient } from '@supabase/supabase-js'
import { Button, Card } from '@/components/ui'

type Team = { id: string; user_id: string; label: string; is_admin: boolean }
type Lot = { id: string; owner: string; name: string; team: string }
type Trade = { id: number; from_user: string; to_user: string; give_lot: string; get_lot: string; status: string; note: string | null; decided_at: string | null }
type Inv = { player_name: string; team: string | null }

/**
 * Trades in an auction room once the auction is over: swap one of your players for one of
 * another team's. The host switches trades on. Rules live in supabase/auction_trades.sql.
 */
export default function AuctionTrades({ supabase, roomId, userId }: { supabase: SupabaseClient; roomId: string; userId: string }) {
  const [teams, setTeams] = useState<Team[]>([])
  const [lots, setLots] = useState<Lot[]>([])
  const [trades, setTrades] = useState<Trade[]>([])
  const [enabled, setEnabled] = useState(false)
  const [host, setHost] = useState(false)
  const [over, setOver] = useState(false)
  const [loaded, setLoaded] = useState(false)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const [give, setGive] = useState('')
  const [partner, setPartner] = useState('')
  const [get, setGet] = useState('')

  const load = useCallback(async () => {
    const [room, users, squads, state, tr] = await Promise.all([
      supabase.from('rooms').select('admin_user_id, trades_enabled').eq('id', roomId).maybeSingle(),
      supabase.from('room_users').select('id, user_id, username, team_name, is_admin').eq('room_id', roomId),
      supabase.from('user_squads').select('room_user_id, player_id, room_users!inner(room_id), room_players!inner(player_inventory!inner(player_name, team))').eq('room_users.room_id', roomId),
      supabase.from('live_auction_state').select('is_active, pause_reason').eq('room_id', roomId).maybeSingle(),
      supabase.from('auction_trades').select('id, from_user, to_user, give_lot, get_lot, status, note, decided_at').eq('room_id', roomId).order('created_at', { ascending: false }),
    ])
    const t = ((users.data ?? []) as { id: string; user_id: string; username: string; team_name: string | null; is_admin: boolean | null }[]).map((u) => ({
      id: u.id,
      user_id: u.user_id,
      label: u.team_name?.trim() || u.username,
      is_admin: Boolean(u.is_admin),
    }))
    setTeams(t)
    const l: Lot[] = []
    for (const s of (squads.data ?? []) as unknown as { room_user_id: string; player_id: string; room_players: { player_inventory: Inv | Inv[] } | { player_inventory: Inv | Inv[] }[] }[]) {
      const rp = Array.isArray(s.room_players) ? s.room_players[0] : s.room_players
      const inv = rp && (Array.isArray(rp.player_inventory) ? rp.player_inventory[0] : rp.player_inventory)
      if (inv) l.push({ id: s.player_id, owner: s.room_user_id, name: inv.player_name, team: inv.team ?? '' })
    }
    l.sort((a, b) => a.name.localeCompare(b.name))
    setLots(l)
    setTrades((tr.data ?? []) as Trade[])
    const r = room.data as { admin_user_id: string | null; trades_enabled: boolean } | null
    setEnabled(Boolean(r?.trades_enabled))
    setHost(String(r?.admin_user_id) === userId || t.some((x) => x.user_id === userId && x.is_admin))
    const st = state.data as { is_active: boolean | null; pause_reason: string | null } | null
    setOver(l.length > 0 && (!st || !st.is_active || st.pause_reason === 'closed'))
    setLoaded(true)
  }, [supabase, roomId, userId])

  useEffect(() => {
    let live = true
    const t = window.setTimeout(() => {
      if (live) void load()
    }, 0)
    return () => {
      live = false
      window.clearTimeout(t)
    }
  }, [load])

  const me = teams.find((t) => t.user_id === userId)
  const label = useMemo(() => new Map(teams.map((t) => [t.id, t.label])), [teams])
  const lotById = useMemo(() => new Map(lots.map((l) => [l.id, l])), [lots])
  if (!loaded || !me || !over || (!enabled && !host)) return null

  async function run(fn: string, args: Record<string, unknown>, done: string) {
    setBusy(true)
    setMsg(null)
    const { error } = await supabase.rpc(fn, args)
    setBusy(false)
    setMsg(error ? { ok: false, text: error.message } : { ok: true, text: done })
    if (!error) {
      setGive('')
      setGet('')
    }
    await load()
  }

  const name = (id: string) => lotById.get(id)?.name ?? 'a player'
  const mine = lots.filter((l) => l.owner === me.id)
  const theirs = lots.filter((l) => l.owner === partner)
  const pending = trades.filter((t) => t.status === 'PENDING')
  const incoming = pending.filter((t) => t.to_user === me.id)
  const outgoing = pending.filter((t) => t.from_user === me.id)
  const accepted = trades.filter((t) => t.status === 'ACCEPTED').slice(0, 8)
  const select = 'w-full min-w-0 px-3 py-2 bg-slate-800/60 border border-slate-600 rounded-lg text-white text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500'
  const swap = (t: Trade) => (
    <>
      <span className="text-red-300">− {name(t.give_lot)}</span> <span className="text-slate-500">for</span> <span className="text-emerald-300">+ {name(t.get_lot)}</span>
    </>
  )

  return (
    <Card as="section" className="mt-4 space-y-4 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-display text-lg font-bold text-white">Trades</h2>
        {host && (
          <Button size="sm" tone={enabled ? 'ghost' : 'auction'} disabled={busy} onClick={() => void run('auction_set_trades_enabled', { p_room_id: roomId, p_on: !enabled }, enabled ? 'Trades switched off' : 'Trades switched on')}>
            {enabled ? 'Switch trades off' : 'Switch trades on'}
          </Button>
        )}
      </div>
      {!enabled ? (
        <p className="text-xs text-slate-400">The auction is over. As host you can let teams swap players with each other.</p>
      ) : (
        <>
          <p className="text-xs text-slate-400">
            Swap one of your players for one of another team’s. They have 7 days to answer. What each player earned for the team that had them stays with that team; the new
            player counts from the swap. Prices paid don’t change.
          </p>

          {incoming.length > 0 && (
            <div>
              <h3 className="mb-2 font-semibold text-white">Asked of you ({incoming.length})</h3>
              <ul className="space-y-2">
                {incoming.map((t) => (
                  <li key={t.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-white/[0.04] px-3 py-2">
                    <span>
                      <span className="font-semibold text-white">{label.get(t.from_user)}</span> offers {name(t.give_lot)} for your {name(t.get_lot)}
                    </span>
                    <span className="flex gap-2">
                      <Button size="sm" tone="auction" disabled={busy} onClick={() => void run('auction_respond_trade', { p_trade_id: t.id, p_accept: true }, 'Trade done')}>
                        Accept
                      </Button>
                      <Button size="sm" disabled={busy} onClick={() => void run('auction_respond_trade', { p_trade_id: t.id, p_accept: false }, 'Trade rejected')}>
                        Reject
                      </Button>
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          <div>
            <h3 className="mb-2 font-semibold text-white">Propose a swap</h3>
            <div className="grid gap-2 sm:grid-cols-3">
              <label className="block">
                <span className="mb-1 block text-xs text-slate-400">You give</span>
                <select className={select} value={give} onChange={(e) => setGive(e.target.value)}>
                  <option value="">Choose your player</option>
                  {mine.map((l) => (
                    <option key={l.id} value={l.id}>
                      {l.name} ({l.team})
                    </option>
                  ))}
                </select>
              </label>
              <label className="block">
                <span className="mb-1 block text-xs text-slate-400">With team</span>
                <select
                  className={select}
                  value={partner}
                  onChange={(e) => {
                    setPartner(e.target.value)
                    setGet('')
                  }}
                >
                  <option value="">Choose a team</option>
                  {teams
                    .filter((t) => t.id !== me.id)
                    .map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.label}
                      </option>
                    ))}
                </select>
              </label>
              <label className="block">
                <span className="mb-1 block text-xs text-slate-400">You get</span>
                <select className={select} value={get} onChange={(e) => setGet(e.target.value)} disabled={!partner}>
                  <option value="">Choose their player</option>
                  {theirs.map((l) => (
                    <option key={l.id} value={l.id}>
                      {l.name} ({l.team})
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <Button
              className="mt-2"
              size="sm"
              tone="auction"
              disabled={busy || !give || !get}
              onClick={() => void run('auction_propose_trade', { p_room_id: roomId, p_give: give, p_get: get }, 'Offer sent')}
            >
              Send offer
            </Button>
          </div>

          {outgoing.length > 0 && (
            <div>
              <h3 className="mb-2 font-semibold text-white">Your offers</h3>
              <ul className="space-y-2">
                {outgoing.map((t) => (
                  <li key={t.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-white/[0.04] px-3 py-2">
                    <span>
                      To {label.get(t.to_user)}: {swap(t)}
                    </span>
                    <Button size="sm" disabled={busy} onClick={() => void run('auction_cancel_trade', { p_trade_id: t.id }, 'Offer cancelled')}>
                      Cancel
                    </Button>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {accepted.length > 0 && (
            <div>
              <h3 className="mb-2 font-semibold text-white">Done deals</h3>
              <ul className="space-y-1 text-slate-300">
                {accepted.map((t) => (
                  <li key={t.id}>
                    {label.get(t.from_user)} ↔ {label.get(t.to_user)}: {name(t.get_lot)} for {name(t.give_lot)}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </>
      )}
      {msg && (
        <p role="status" className={msg.ok ? 'text-xs text-emerald-300' : 'text-xs text-red-300'}>
          {msg.text}
        </p>
      )}
    </Card>
  )
}
