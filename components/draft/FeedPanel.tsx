'use client'

import { useMemo } from 'react'
import { cx } from '@/components/ui'
import { describeActivity, reactionList } from '@/lib/feed'
import { REACTION_EMOJI, type DraftMember, type DraftPoolPlayer, type FeedItem } from '@/lib/draft'

function ago(iso: string): string {
  const s = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 1000))
  if (s < 60) return 'just now'
  if (s < 3600) return `${Math.floor(s / 60)}m ago`
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`
  return `${Math.floor(s / 86400)}d ago`
}

/** The draft's activity feed, newest first, with emoji reactions on every event. */
export default function FeedPanel({
  items,
  members,
  playersById,
  canReact,
  onReact,
}: {
  items: FeedItem[]
  members: DraftMember[]
  playersById: Map<number, DraftPoolPlayer>
  canReact: boolean
  onReact: (activityId: number, emoji: string) => void
}) {
  const membersById = useMemo(() => new Map(members.map((m) => [m.id, m])), [members])
  if (items.length === 0) return <p className="py-4 text-center text-sm text-slate-400">Nothing has happened yet.</p>
  return (
    <ol className="divide-y divide-slate-700/70">
      {items.map((it) => {
        const d = describeActivity(it, membersById, playersById, members.length)
        const counts = reactionList(it, REACTION_EMOJI)
        return (
          <li key={it.id} className="py-2.5 text-sm">
            <div className="flex items-start gap-2.5">
              <span className="mt-0.5 shrink-0" aria-hidden>
                {d.icon}
              </span>
              <div className="min-w-0 flex-1">
                <p className="text-white">{d.text}</p>
                <p className="text-xs text-slate-400">
                  {d.detail ? `${d.detail} · ` : ''}
                  {ago(it.created_at)}
                </p>
                <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                  {counts.map(([emoji, n]) => (
                    <button
                      key={emoji}
                      type="button"
                      disabled={!canReact}
                      onClick={() => onReact(it.id, emoji)}
                      aria-pressed={it.mine.includes(emoji)}
                      className={cx(
                        'rounded-full border px-2 py-0.5 text-xs',
                        it.mine.includes(emoji) ? 'border-emerald-400 bg-emerald-500/20 text-emerald-100' : 'border-slate-600 bg-slate-800/60 text-slate-200'
                      )}
                    >
                      {emoji} {n}
                    </button>
                  ))}
                  {canReact && (
                    <details className="relative">
                      <summary className="cursor-pointer list-none rounded-full border border-dashed border-slate-600 px-2 py-0.5 text-xs text-slate-400 hover:text-white" aria-label="Add a reaction">
                        ＋
                      </summary>
                      <div className="absolute left-0 z-10 mt-1 flex gap-1 rounded-xl border border-slate-600 bg-slate-900 p-1.5 shadow-lg">
                        {REACTION_EMOJI.map((emoji) => (
                          <button
                            key={emoji}
                            type="button"
                            onClick={(e) => {
                              onReact(it.id, emoji)
                              ;(e.currentTarget.closest('details') as HTMLDetailsElement | null)?.removeAttribute('open')
                            }}
                            className={cx('rounded-lg px-1.5 py-0.5 text-base hover:bg-slate-700', it.mine.includes(emoji) && 'bg-emerald-500/20')}
                            aria-label={`React ${emoji}`}
                          >
                            {emoji}
                          </button>
                        ))}
                      </div>
                    </details>
                  )}
                </div>
              </div>
            </div>
          </li>
        )
      })}
    </ol>
  )
}
