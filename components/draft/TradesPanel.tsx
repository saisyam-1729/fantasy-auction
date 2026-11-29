'use client'

import { useMemo, useState } from 'react'
import { Button } from '@/components/ui'
import { teamLabel, type DraftMember, type DraftPick, type DraftPoolPlayer, type DraftTrade } from '@/lib/draft'
import { ruleViolation, hasRules, type SquadRules } from '@/lib/squadRules'

/**
 * Trades for a finished draft: swap one of your players for one of another team's.
 * They accept or reject; accepted trades are visible to everyone in the feed.
 */
export default function TradesPanel({
  me,
  members,
  picks,
  playersById,
  trades,
  rules,
  picksEach,
  busy,
  onPropose,
  onRespond,
  onCancel,
}: {
  me: DraftMember
  members: DraftMember[]
  picks: DraftPick[]
  playersById: Map<number, DraftPoolPlayer>
  /** trades I may see: mine (any status) and everyone's accepted ones */
  trades: DraftTrade[]
  rules?: SquadRules
  picksEach: number
  busy: boolean
  onPropose: (give: number, get: number) => void
  onRespond: (tradeId: number, accept: boolean) => void
  onCancel: (tradeId: number) => void
}) {
  const [give, setGive] = useState('')
  const [partner, setPartner] = useState('')
  const [get, setGet] = useState('')

  const name = (id: number) => playersById.get(id)?.player_name ?? 'a player'
  const memberById = useMemo(() => new Map(members.map((m) => [m.id, m])), [members])
  const squadOf = (memberId: string) => picks.filter((p) => p.member_id === memberId).map((p) => playersById.get(p.player_id)).filter((p): p is DraftPoolPlayer => Boolean(p))
  const mine = squadOf(me.id)
  const theirs = partner ? squadOf(partner) : []
  const pending = trades.filter((t) => t.status === 'PENDING')
  const incoming = pending.filter((t) => t.to_member === me.id)
  const outgoing = pending.filter((t) => t.from_member === me.id)
  const done = trades.filter((t) => t.status === 'ACCEPTED').sort((a, b) => (b.decided_at ?? '').localeCompare(a.decided_at ?? '')).slice(0, 8)
  const ended = trades.filter((t) => t.from_member === me.id && t.status !== 'PENDING' && t.status !== 'ACCEPTED').sort((a, b) => (b.decided_at ?? '').localeCompare(a.decided_at ?? '')).slice(0, 3)

  const givePl = give ? playersById.get(Number(give)) : undefined
  const getPl = get ? playersById.get(Number(get)) : undefined
  // would the squad rules hold for both teams after the swap?
  const problem =
    hasRules(rules) && givePl && getPl && partner
      ? ruleViolation(rules, picksEach, mine, getPl, givePl.id) ?? ruleViolation(rules, picksEach, theirs, givePl, getPl.id)
      : null
  const select = 'w-full min-w-0 px-3 py-2 bg-slate-800/60 border border-slate-600 rounded-lg text-white text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500'
  const who = (id: string) => {
    const m = memberById.get(id)
    return m ? teamLabel(m) : '?'
  }
  const swap = (t: DraftTrade) => (
    <>
      <span className="text-red-300">− {name(t.give_player)}</span> <span className="text-slate-500">for</span> <span className="text-emerald-300">+ {name(t.get_player)}</span>
    </>
  )

  return (
    <div className="space-y-5 text-sm">
      <p className="text-xs text-slate-400">
        Swap one of your players for one of another team’s. They have 7 days to answer. What each player earned for the team that had them stays
        with that team; the new player counts from the swap. A traded Captain or Vice-captain is cleared.
      </p>

      {incoming.length > 0 && (
        <section>
          <h3 className="mb-2 font-semibold text-white">Asked of you ({incoming.length})</h3>
          <ul className="space-y-2">
            {incoming.map((t) => (
              <li key={t.id} className="rounded-lg border border-amber-400/40 bg-amber-500/10 px-3 py-2">
                <p className="text-slate-100">
                  <span className="font-semibold text-white">{who(t.from_member)}</span> offers <span className="text-emerald-300">{name(t.give_player)}</span> for your{' '}
                  <span className="text-red-300">{name(t.get_player)}</span>
                </p>
                <div className="mt-2 flex gap-2">
                  <Button size="sm" tone="draft" disabled={busy} onClick={() => onRespond(t.id, true)}>
                    Accept
                  </Button>
                  <Button size="sm" disabled={busy} onClick={() => onRespond(t.id, false)}>
                    Reject
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}

      {outgoing.length > 0 && (
        <section>
          <h3 className="mb-2 font-semibold text-white">Waiting for an answer ({outgoing.length}/3)</h3>
          <ul className="space-y-1.5">
            {outgoing.map((t) => (
              <li key={t.id} className="flex items-center gap-2 rounded-lg border border-slate-700 bg-slate-900/40 px-3 py-2">
                <span className="min-w-0 flex-1 text-slate-100">
                  To <span className="font-semibold text-white">{who(t.to_member)}</span>: {swap(t)}
                </span>
                <button type="button" disabled={busy} onClick={() => onCancel(t.id)} className="px-1.5 text-xs text-red-300">
                  Cancel
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="space-y-2 rounded-xl border border-white/10 bg-white/5 p-3">
        <h3 className="font-semibold text-white">Propose a trade</h3>
        <select value={give} onChange={(e) => setGive(e.target.value)} className={select} aria-label="Player to give">
          <option value="">I give…</option>
          {mine.map((p) => (
            <option key={p.id} value={p.id}>
              {p.player_name} ({p.team})
            </option>
          ))}
        </select>
        <select
          value={partner}
          onChange={(e) => {
            setPartner(e.target.value)
            setGet('')
          }}
          className={select}
          aria-label="Team to trade with"
        >
          <option value="">With team…</option>
          {members.filter((m) => m.id !== me.id).map((m) => (
            <option key={m.id} value={m.id}>
              {teamLabel(m)}
            </option>
          ))}
        </select>
        <select value={get} onChange={(e) => setGet(e.target.value)} className={select} aria-label="Player to get" disabled={!partner}>
          <option value="">I get…</option>
          {theirs.map((p) => (
            <option key={p.id} value={p.id}>
              {p.player_name} ({p.team})
            </option>
          ))}
        </select>
        {problem && <p className="text-xs text-red-300">{problem}</p>}
        <Button
          size="sm"
          tone="draft"
          disabled={busy || !give || !get || !partner || Boolean(problem) || outgoing.length >= 3}
          onClick={() => {
            onPropose(Number(give), Number(get))
            setGive('')
            setGet('')
          }}
        >
          Send proposal
        </Button>
        {outgoing.length >= 3 && <p className="text-xs text-amber-200">You already have 3 proposals waiting.</p>}
      </section>

      {ended.length > 0 && (
        <section>
          <h3 className="mb-2 font-semibold text-white">Your recent proposals</h3>
          <ul className="space-y-1 text-xs text-slate-300">
            {ended.map((t) => (
              <li key={t.id}>
                To {who(t.to_member)}: {swap(t)} · <span className="text-slate-400">{t.status.toLowerCase()}{t.note ? `: ${t.note}` : ''}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section>
        <h3 className="mb-2 font-semibold text-white">Completed trades</h3>
        {done.length === 0 ? (
          <p className="text-xs text-slate-500">No trades yet.</p>
        ) : (
          <ul className="space-y-1">
            {done.map((t) => (
              <li key={t.id} className="text-sm text-slate-200">
                <span className="font-semibold text-white">{who(t.from_member)}</span> ⇄ <span className="font-semibold text-white">{who(t.to_member)}</span>: {name(t.give_player)} for {name(t.get_player)}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  )
}
