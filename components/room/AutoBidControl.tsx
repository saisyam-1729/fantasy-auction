'use client'

import { useId, useState } from 'react'
import { formatMoney } from '@/lib/money'

/**
 * "Bid for me up to …" on the lot being auctioned. While it is on, the room bids the next step
 * for you each time someone else takes the lead, until your limit. It works while this room is
 * open on your screen and ends when the lot is sold or moves on.
 */
export default function AutoBidControl({
  limits,
  activeMax,
  onStart,
  onStop,
}: {
  /** Prices you may choose as a limit (the legal steps you can afford). */
  limits: number[]
  /** Your limit while auto-bid is on for this lot. */
  activeMax: number | null
  onStart: (max: number) => void
  onStop: () => void
}) {
  const id = useId()
  const [choice, setChoice] = useState<number | null>(null)

  if (activeMax != null) {
    return (
      <div className="mt-2 flex items-center justify-between gap-2 rounded-xl border border-emerald-400/40 bg-emerald-500/10 px-3 py-2 text-sm text-emerald-100" role="status">
        <span>
          Auto-bid on, up to <strong className="text-white">{formatMoney(activeMax)}</strong>
        </span>
        <button type="button" onClick={onStop} className="rounded-lg border border-white/20 px-3 py-1 text-xs font-bold uppercase tracking-wider text-white hover:bg-white/10">
          Stop
        </button>
      </div>
    )
  }
  if (limits.length === 0) return null

  const picked = choice != null && limits.includes(choice) ? choice : limits[Math.min(limits.length - 1, 4)]
  return (
    <div className="mt-2 flex flex-wrap items-center gap-2 rounded-xl border border-white/10 bg-slate-900/60 px-3 py-2 text-sm text-slate-300">
      <label htmlFor={id}>Auto-bid up to</label>
      <select
        id={id}
        value={picked}
        onChange={(e) => setChoice(Number(e.target.value))}
        className="min-h-9 rounded-lg border border-slate-600 bg-slate-800 px-2 text-white"
      >
        {limits.map((p) => (
          <option key={p} value={p}>
            {formatMoney(p)}
          </option>
        ))}
      </select>
      <button
        type="button"
        onClick={() => onStart(picked)}
        className="min-h-9 rounded-lg bg-white px-3 text-xs font-bold uppercase tracking-wider text-slate-950 hover:bg-slate-200"
      >
        Start
      </button>
      <span className="w-full text-xs text-slate-400">Bids the next step for you whenever you’re outbid, while this room stays open.</span>
    </div>
  )
}
