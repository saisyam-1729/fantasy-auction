'use client'

import { useEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import PlayerAvatar from '@/components/room/PlayerAvatar'
import { cx } from '@/components/ui'
import { formatPoints } from '@/lib/fantasyPoints'
import { dailyGains, perMatch, shortDay, type PlayerForm } from '@/lib/playerForm'

export type SheetPlayer = { key: string; name: string; image: string | null; team: string | null; role: string | null }

/**
 * A player's profile, opened by tapping a player anywhere: who they are, season points and
 * recent form, plus whatever the room knows (price, owner, pick). A bottom sheet on phones.
 * `load` fetches the form; without it (or when nothing comes back) that part is left out.
 */
export default function PlayerSheet({
  player,
  facts = [],
  load,
  actions,
  onClose,
}: {
  player: SheetPlayer | null
  facts?: [string, ReactNode][]
  load?: () => Promise<PlayerForm | null>
  actions?: ReactNode
  onClose: () => void
}) {
  if (!player) return null
  return createPortal(<Sheet key={player.key} player={player} facts={facts} load={load} actions={actions} onClose={onClose} />, document.body)
}

function Sheet({
  player,
  facts,
  load,
  actions,
  onClose,
}: {
  player: SheetPlayer
  facts: [string, ReactNode][]
  load?: () => Promise<PlayerForm | null>
  actions?: ReactNode
  onClose: () => void
}) {
  const [form, setForm] = useState<PlayerForm | null | 'loading'>(load ? 'loading' : null)
  const closeRef = useRef<HTMLButtonElement>(null)
  const loadRef = useRef(load)

  useEffect(() => {
    let live = true
    const fn = loadRef.current
    if (fn)
      void fn()
        .catch(() => null)
        .then((f) => {
          if (live) setForm(f)
        })
    return () => {
      live = false
    }
  }, [])

  useEffect(() => {
    closeRef.current?.focus()
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => {
      document.body.style.overflow = prev
      window.removeEventListener('keydown', onKey)
    }
  }, [onClose])

  const gains = form && form !== 'loading' ? dailyGains(form.days) : []
  const best = Math.max(1, ...gains.map((g) => g.gain))
  const avg = form && form !== 'loading' ? perMatch(form) : null

  return (
    <div
      className="fixed inset-0 z-[75] flex items-end justify-center bg-black/70 backdrop-blur-sm sm:items-center sm:p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={`${player.name}, player profile`}
        className="screen-in max-h-[88dvh] w-full max-w-md overflow-y-auto rounded-t-3xl border border-white/10 bg-slate-900 p-5 pb-[calc(1.25rem+env(safe-area-inset-bottom))] shadow-2xl sm:rounded-3xl sm:pb-5"
      >
        <div className="mx-auto -mt-2 mb-3 h-1 w-10 rounded-full bg-white/20 sm:hidden" aria-hidden />
        <div className="flex items-start gap-4">
          <PlayerAvatar src={player.image} name={player.name} team={player.team} size={72} className="h-[72px] w-[72px] shrink-0 rounded-2xl object-cover" />
          <div className="min-w-0 flex-1">
            <h2 className="break-words text-2xl leading-tight text-white">{player.name}</h2>
            <p className="mt-1 text-sm text-slate-400">{[player.team, player.role].filter(Boolean).join(' · ') || 'Player'}</p>
          </div>
          <button ref={closeRef} type="button" onClick={onClose} aria-label="Close" className="-mr-2 -mt-1 rounded-lg px-2.5 py-1.5 text-lg leading-none text-slate-400 hover:bg-white/10 hover:text-white">
            ✕
          </button>
        </div>

        {form === 'loading' ? (
          <div className="mt-5 grid grid-cols-3 gap-2" aria-busy="true" aria-label="Loading form">
            {[0, 1, 2].map((i) => (
              <div key={i} className="skeleton h-16 rounded-xl" />
            ))}
          </div>
        ) : form ? (
          <>
            <div className="mt-5 grid grid-cols-3 gap-2">
              <Stat label="Season pts" value={formatPoints(form.points)} accent />
              <Stat label="Matches" value={String(form.matches)} />
              <Stat label="Per match" value={avg == null ? '–' : formatPoints(avg)} />
            </div>
            <div className="mt-5">
              <p className="mb-2 font-display text-sm font-bold uppercase tracking-wider text-slate-400">Recent form</p>
              {gains.length === 0 ? (
                <p className="text-sm text-slate-400">No nightly points yet. Form appears after the first update.</p>
              ) : (
                <>
                  <div className="flex h-24 items-end gap-1" role="img" aria-label={`Points per night: ${gains.map((g) => `${shortDay(g.day)} ${formatPoints(g.gain)}`).join(', ')}`}>
                    {gains.map((g) => (
                      <div key={g.day} className="flex h-full flex-1 flex-col justify-end" title={`${shortDay(g.day)}: ${formatPoints(g.gain)} pts`}>
                        {g.gain > 0 && <span className="mb-0.5 text-center text-[10px] font-semibold text-slate-300 tnum">{formatPoints(g.gain)}</span>}
                        <div className={cx('w-full rounded-t', g.gain > 0 ? 'bg-emerald-400' : 'bg-white/10')} style={{ height: g.gain > 0 ? `${Math.max(8, (g.gain / best) * 100)}%` : '3px' }} />
                      </div>
                    ))}
                  </div>
                  <div className="mt-1 flex justify-between text-[11px] text-slate-500">
                    <span>{shortDay(gains[0].day)}</span>
                    <span>{shortDay(gains[gains.length - 1].day)}</span>
                  </div>
                </>
              )}
            </div>
          </>
        ) : null}

        {facts.length > 0 && (
          <dl className="mt-5 divide-y divide-white/10 rounded-xl border border-white/10 bg-white/[0.03]">
            {facts.map(([label, value]) => (
              <div key={label} className="flex items-center justify-between gap-3 px-3 py-2.5 text-sm">
                <dt className="text-slate-400">{label}</dt>
                <dd className="min-w-0 text-right font-semibold text-white">{value}</dd>
              </div>
            ))}
          </dl>
        )}

        {actions && <div className="mt-4 flex flex-wrap gap-2">{actions}</div>}
      </div>
    </div>
  )
}

function Stat({ label, value, accent = false }: { label: string; value: string; accent?: boolean }) {
  return (
    <div className="rounded-xl border border-white/10 bg-white/[0.04] px-2 py-3 text-center">
      <p className={cx('font-display text-2xl font-extrabold tnum', accent ? 'text-emerald-300' : 'text-white')}>{value}</p>
      <p className="mt-0.5 text-[11px] font-semibold uppercase tracking-wider text-slate-400">{label}</p>
    </div>
  )
}
