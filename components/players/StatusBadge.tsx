'use client'

import { useState } from 'react'
import { cx } from '@/components/ui'
import { STATUS_LABEL, type PlayerStatus, type PlayerStatusKind } from '@/lib/playerStatus'

const TONE: Record<PlayerStatusKind, string> = {
  doubtful: 'bg-amber-500/20 text-amber-200 border-amber-400/40',
  injured: 'bg-red-500/20 text-red-200 border-red-400/40',
  out: 'bg-slate-500/30 text-slate-200 border-slate-400/40',
}

/** A small badge: Doubtful / Injured / Out, with the note as a tooltip. */
export function StatusBadge({ mark, className }: { mark: PlayerStatus | undefined; className?: string }) {
  if (!mark) return null
  return (
    <span
      title={mark.note ?? undefined}
      className={cx('inline-flex shrink-0 items-center rounded border px-1.5 py-px text-[10px] font-bold uppercase tracking-wide', TONE[mark.status], className)}
    >
      {mark.status === 'out' ? '⛔ ' : '✚ '}
      {STATUS_LABEL[mark.status]}
    </span>
  )
}

/** Host control inside the player sheet: mark the player, with an optional note. */
export function StatusPicker({ mark, onSet }: { mark: PlayerStatus | undefined; onSet: (status: PlayerStatusKind | null, note: string) => Promise<string | null> }) {
  const [note, setNote] = useState(mark?.note ?? '')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const choose = async (status: PlayerStatusKind | null) => {
    setBusy(true)
    const err = await onSet(status, note)
    setBusy(false)
    setError(err ?? '')
  }
  return (
    <div className="rounded-xl border border-white/10 p-3">
      <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-400">Availability (host)</p>
      <input
        value={note}
        onChange={(e) => setNote(e.target.value)}
        maxLength={80}
        placeholder="Note, e.g. hamstring, back next week"
        aria-label="Availability note"
        className="mb-2 min-h-10 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 text-sm text-white placeholder:text-slate-500"
      />
      <div className="flex flex-wrap gap-1.5">
        {(['doubtful', 'injured', 'out'] as const).map((s) => (
          <button
            key={s}
            type="button"
            disabled={busy}
            aria-pressed={mark?.status === s}
            onClick={() => void choose(s)}
            className={cx('rounded-lg border px-2.5 py-1 text-xs font-semibold', mark?.status === s ? TONE[s] : 'border-slate-600 text-slate-200 hover:bg-white/5')}
          >
            {STATUS_LABEL[s]}
          </button>
        ))}
        {mark && (
          <button type="button" disabled={busy} onClick={() => void choose(null)} className="rounded-lg border border-emerald-500/50 px-2.5 py-1 text-xs font-semibold text-emerald-200 hover:bg-emerald-500/10">
            Fit again
          </button>
        )}
      </div>
      {error && <p className="mt-2 text-xs text-red-300">{error}</p>}
    </div>
  )
}
