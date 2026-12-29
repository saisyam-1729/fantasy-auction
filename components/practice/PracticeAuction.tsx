'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { useSession } from '@/components/shell/AppShell'
import { Button, Card, PageHeader, Segmented, cx } from '@/components/ui'
import PlayerAvatar from '@/components/room/PlayerAvatar'
import { EVENTS } from '@/lib/events'
import { formatMoney } from '@/lib/money'
import { setInfo } from '@/lib/sets'
import {
  askPrice,
  botToBid,
  canBid,
  closeLot,
  currentLot,
  freeToSpend,
  newPractice,
  placeBid,
  practiceResults,
  settleWithoutYou,
  type PracticePlayer,
  type PracticeState,
} from '@/lib/practiceAuction'

const OPEN_SECONDS = 10
const BID_SECONDS = 7
const MODES = {
  quick: { label: 'Quick', note: '₹40 Cr purse, 6 to 8 players', budget: 40 * 10_000_000, min: 6, max: 8 },
  full: { label: 'Full', note: '₹100 Cr purse, 12 to 15 players', budget: 100 * 10_000_000, min: 12, max: 15 },
} as const
type Mode = keyof typeof MODES

const LISTS = EVENTS.filter((e) => e.inventoryType && !e.comingSoon)

/**
 * Practice against computer bidders (lib/practiceAuction): the real player list and
 * auction rules, nothing saved, no one else needed.
 */
export default function PracticeAuction() {
  const { supabase } = useSession()
  const [list, setList] = useState(LISTS[0]?.inventoryType ?? 'IPL')
  const [bots, setBots] = useState(5)
  const [mode, setMode] = useState<Mode>('quick')
  const [st, setSt] = useState<PracticeState | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [deadline, setDeadline] = useState(0)
  const [now, setNow] = useState(0)

  async function start() {
    setLoading(true)
    setError('')
    const { data, error: err } = await supabase.from('player_inventory').select('id, player_name, team, player_type, base_price, image_url').eq('inventory_type', list)
    setLoading(false)
    if (err || !data?.length) {
      setError(err?.message ?? 'No players in this list.')
      return
    }
    const players: PracticePlayer[] = data.map((r) => ({ id: String(r.id), name: r.player_name, team: r.team, type: r.player_type, base: Number(r.base_price), image: r.image_url }))
    const m = MODES[mode]
    setSt(newPractice({ players, bots, budget: m.budget, minSquad: m.min, maxSquad: m.max }))
    setDeadline(Date.now() + OPEN_SECONDS * 1000)
    setNow(Date.now())
  }

  const lotKey = st ? `${st.index}:${st.bid}:${st.holder}` : ''
  // the clock and the bots: after every change, a bot may raise after a short pause; when the clock runs out, the hammer falls
  useEffect(() => {
    if (!st || st.done) return
    const tick = window.setInterval(() => {
      const t = Date.now()
      setNow(t)
      if (t >= deadline) {
        window.clearInterval(tick)
        setSt((s) => (s ? closeLot(s) : s))
        setDeadline(Date.now() + OPEN_SECONDS * 1000)
      }
    }, 200)
    const bot = botToBid(st)
    const think = bot ? window.setTimeout(() => {
      setSt((s) => (s && botToBid(s) === bot ? placeBid(s, bot) : s))
      setDeadline(Date.now() + BID_SECONDS * 1000)
    }, 700 + ((st.index * 7 + (st.bid ?? 0) / 100_000) % 11) * 120) : 0
    return () => {
      window.clearInterval(tick)
      window.clearTimeout(think)
    }
    // re-plan only when the lot, the bid or the deadline changes
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lotKey, deadline])

  function bid() {
    if (!st || !canBid(st, 'you')) return
    setSt(placeBid(st, 'you'))
    setDeadline(Date.now() + BID_SECONDS * 1000)
  }
  function pass() {
    if (!st) return
    setSt(settleWithoutYou(st))
    setDeadline(Date.now() + OPEN_SECONDS * 1000)
  }
  function finish() {
    if (!st) return
    let s = st
    for (let i = 0; i < 2000 && !s.done; i++) s = settleWithoutYou(s)
    setSt(s)
  }

  if (!st) {
    return (
      <div className="mx-auto max-w-xl space-y-4">
        <PageHeader title="Practice auction" subtitle="Bid against computer teams with the real players and rules. Nothing is saved." />
        <Card className="space-y-5">
          <fieldset>
            <legend className="mb-2 text-sm font-semibold text-slate-300">Players</legend>
            <Segmented label="Player list" tone="auction" value={list} onChange={setList} options={LISTS.map((e) => [e.inventoryType!, e.name] as const)} />
          </fieldset>
          <fieldset>
            <legend className="mb-2 text-sm font-semibold text-slate-300">Length</legend>
            <Segmented label="Length" tone="auction" value={mode} onChange={setMode} options={(Object.keys(MODES) as Mode[]).map((k) => [k, MODES[k].label] as const)} />
            <p className="mt-1 text-xs text-slate-400">{MODES[mode].note} per team</p>
          </fieldset>
          <label className="block text-sm font-semibold text-slate-300">
            Computer teams: {bots}
            <input type="range" min={3} max={7} value={bots} onChange={(e) => setBots(Number(e.target.value))} className="mt-2 block w-full accent-amber-400" />
          </label>
          {error && <p role="alert" className="text-sm text-red-300">{error}</p>}
          <Button tone="auction" size="lg" className="w-full" disabled={loading} onClick={() => void start()}>
            {loading ? 'Loading players…' : 'Start practice'}
          </Button>
        </Card>
      </div>
    )
  }

  if (st.done) return <Results st={st} onAgain={() => setSt(null)} />

  const lot = currentLot(st)!
  const you = st.teams[0]
  const price = askPrice(st)
  const free = freeToSpend(st, 'you')
  const holding = st.holder === 'you'
  const full = you.squad.length >= st.maxSquad
  const left = Math.max(0, Math.ceil((deadline - now) / 1000))
  const holderName = st.teams.find((t) => t.id === st.holder)?.name
  const set = setInfo(lot.base, lot.type)
  const recent = st.sales.slice(-5).reverse()
  const byId = new Map(st.lots.map((p) => [p.id, p]))

  return (
    <div className="mx-auto max-w-4xl space-y-4">
      <div className="flex items-center justify-between gap-3">
        <h1 className="font-display text-xl font-bold text-white">Practice auction</h1>
        <span className="text-xs text-slate-400">
          Lot {st.index + 1} of {st.lots.length} · {set.name}
        </span>
      </div>
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <Card>
          <div className="flex items-center gap-4">
            <PlayerAvatar src={lot.image} name={lot.name} team={lot.team} size={80} className="h-20 w-20 shrink-0 rounded-2xl" />
            <div className="min-w-0">
              <p className="truncate text-2xl font-bold text-white">{lot.name}</p>
              <p className="text-sm text-slate-300">
                {lot.team} · {lot.type} · base {formatMoney(lot.base)}
              </p>
            </div>
          </div>
          <div className="mt-5 flex items-end justify-between gap-3" aria-live="polite">
            <div>
              <p className="text-xs uppercase tracking-wider text-slate-400">{st.holder ? 'Current bid' : 'Opening at'}</p>
              <p className="font-display text-4xl font-bold text-amber-300 tnum">{formatMoney(st.bid ?? lot.base)}</p>
              <p className={cx('text-sm', holding ? 'font-semibold text-emerald-300' : 'text-slate-300')}>{holding ? 'You hold the highest bid' : holderName ? `${holderName} leads` : 'No bids yet'}</p>
            </div>
            <p className={cx('font-display text-3xl font-bold tnum', left <= 3 ? 'text-red-300' : 'text-white')} aria-label={`${left} seconds left`}>
              {left}s
            </p>
          </div>
          <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-white/10" aria-hidden="true">
            <div className="h-full bg-amber-400 transition-[width] duration-200" style={{ width: `${Math.min(100, ((deadline - now) / ((st.holder ? BID_SECONDS : OPEN_SECONDS) * 1000)) * 100)}%` }} />
          </div>
          <div className="mt-5 grid grid-cols-2 gap-2">
            <Button tone="auction" size="lg" disabled={!canBid(st, 'you')} onClick={bid}>
              {holding ? 'Holding' : full ? 'Squad full' : price > free ? 'Over your limit' : `Bid ${formatMoney(price)}`}
            </Button>
            <Button size="lg" onClick={pass}>
              Pass
            </Button>
          </div>
          <p className="mt-2 text-xs text-slate-400">
            You can spend up to {formatMoney(Math.max(0, free))} on this player (money is kept back to complete {st.minSquad} players).
          </p>
        </Card>

        <Card>
          <h2 className="mb-2 text-sm font-semibold uppercase tracking-wide text-slate-400">Teams</h2>
          <ul className="space-y-1.5 text-sm">
            {st.teams.map((t) => (
              <li key={t.id} className={cx('flex items-center justify-between gap-2 rounded-lg px-2 py-1', t.you && 'bg-emerald-500/10', t.id === st.holder && 'ring-1 ring-amber-400/60')}>
                <span className={cx('truncate', t.you ? 'font-bold text-emerald-200' : 'text-white')}>{t.name}</span>
                <span className="shrink-0 text-xs text-slate-300 tnum">
                  {t.squad.length}/{st.maxSquad} · {formatMoney(st.budget - t.spent)}
                </span>
              </li>
            ))}
          </ul>
          <h2 className="mb-2 mt-4 text-sm font-semibold uppercase tracking-wide text-slate-400">Last sales</h2>
          <ul className="space-y-1 text-xs text-slate-300">
            {recent.length === 0 && <li>None yet.</li>}
            {recent.map((s) => (
              <li key={s.lotId} className="flex justify-between gap-2">
                <span className="truncate">{byId.get(s.lotId)?.name}</span>
                <span className="shrink-0">{s.teamId ? `${st.teams.find((t) => t.id === s.teamId)?.name}, ${formatMoney(s.price)}` : 'unsold'}</span>
              </li>
            ))}
          </ul>
          <Button size="sm" className="mt-4 w-full" onClick={finish}>
            {full ? 'Your squad is full: see results' : 'Skip to the end'}
          </Button>
        </Card>
      </div>
    </div>
  )
}

function Results({ st, onAgain }: { st: PracticeState; onAgain: () => void }) {
  const rows = practiceResults(st)
  const mine = rows[0]
  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <PageHeader title="Practice results" subtitle="How your squad compares. Nothing was saved." />
      <Card>
        <h2 className="mb-2 text-sm font-semibold uppercase tracking-wide text-slate-400">Your squad</h2>
        {mine.players.length === 0 ? (
          <p className="text-sm text-slate-300">You didn’t buy anyone this time.</p>
        ) : (
          <ul className="divide-y divide-white/10 text-sm">
            {mine.players.map((p) => (
              <li key={p.id} className="flex items-center justify-between gap-3 py-1.5">
                <span className="truncate text-white">
                  {p.name} <span className="text-xs text-slate-400">{p.team} · {p.type}</span>
                </span>
                <span className="shrink-0 tnum text-slate-200">
                  {formatMoney(p.price)} <span className="text-xs text-slate-400">(base {formatMoney(p.base)})</span>
                </span>
              </li>
            ))}
          </ul>
        )}
        {mine.short > 0 && <p className="mt-2 text-sm text-amber-200">You finished {mine.short} short of the {st.minSquad}-player minimum: in a real room, keep money for the last slots.</p>}
      </Card>
      <Card>
        <h2 className="mb-2 text-sm font-semibold uppercase tracking-wide text-slate-400">All teams</h2>
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-xs text-slate-400">
              <th className="py-1 font-medium">Team</th>
              <th className="py-1 text-right font-medium">Players</th>
              <th className="py-1 text-right font-medium">Spent</th>
              <th className="py-1 text-right font-medium">Priciest buy</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-white/10">
            {rows.map((r) => {
              const top = [...r.players].sort((a, b) => b.price - a.price)[0]
              return (
                <tr key={r.team.id} className={r.team.you ? 'font-semibold text-emerald-200' : 'text-white'}>
                  <td className="py-1.5">{r.team.name}</td>
                  <td className="py-1.5 text-right tnum">{r.players.length}</td>
                  <td className="py-1.5 text-right tnum">{formatMoney(r.team.spent)}</td>
                  <td className="py-1.5 text-right text-xs">{top ? `${top.name}, ${formatMoney(top.price)}` : '–'}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </Card>
      <div className="flex gap-2">
        <Button tone="auction" onClick={onAgain}>
          Practice again
        </Button>
        <Link href="/events" className="inline-flex min-h-11 items-center rounded-xl border border-white/15 px-4 text-sm font-bold uppercase tracking-wider text-slate-100 hover:bg-white/10">
          Play for real
        </Link>
      </div>
    </div>
  )
}
