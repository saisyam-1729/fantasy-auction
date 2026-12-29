'use client'

import { useState } from 'react'
import { Button, Card } from '@/components/ui'
import { formatPoints, MEDALS } from '@/lib/fantasyPoints'
import type { Trophies } from '@/lib/seasonTrophies'
import { trophyBlob } from '@/lib/shareImage'

/** The season is over: the room's champions, MVP and spoon, with a picture to share. */
export default function SeasonTrophies({ trophies: t, event, room }: { trophies: Trophies; event: string; room: string }) {
  const [note, setNote] = useState('')

  async function share() {
    const text = `${event} is over! ${room}: 🏆 ${t.podium[0]?.label ?? ''}${t.mine ? ` · I finished ${t.mine.place} of ${t.mine.of}` : ''}`
    try {
      const blob = await trophyBlob(t, event, room)
      if (blob) {
        const file = new File([blob], 'season.png', { type: 'image/png' })
        if (navigator.canShare?.({ files: [file] })) {
          await navigator.share({ files: [file], text })
          return
        }
        const url = URL.createObjectURL(blob)
        const a = document.createElement('a')
        a.href = url
        a.download = `${event.replace(/\s+/g, '-')}-season.png`
        a.click()
        URL.revokeObjectURL(url)
      }
      await navigator.clipboard?.writeText(text)
      setNote('Picture saved and summary copied')
    } catch (e) {
      if (!(e instanceof DOMException && e.name === 'AbortError')) setNote('Could not share. Try again.')
    }
    window.setTimeout(() => setNote(''), 3000)
  }

  return (
    <Card as="section" className="mb-4 border-amber-400/40 bg-gradient-to-br from-amber-500/15 via-slate-900 to-slate-900">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-amber-200">{event} · season over</p>
          <h2 className="font-display text-2xl font-bold text-white">🏆 {t.podium.filter((p) => p.place === 1).map((p) => p.label).join(' & ')}</h2>
          <p className="text-sm text-slate-300">{t.podium.filter((p) => p.place === 1).length > 1 ? 'Joint champions' : 'Champion'} with {formatPoints(t.podium[0].points)} pts</p>
        </div>
        <Button size="sm" tone="auction" onClick={() => void share()}>
          Share
        </Button>
      </div>
      <ol className="mt-4 grid grid-cols-1 gap-2 sm:grid-cols-3">
        {t.podium.map((p) => (
          <li key={p.userId} className="flex items-center gap-2 rounded-xl bg-white/[0.04] px-3 py-2">
            <span className="text-2xl" aria-label={`Place ${p.place}`}>
              {MEDALS[p.place] ?? p.place}
            </span>
            <span className="min-w-0">
              <span className="block truncate font-semibold text-white">{p.label}</span>
              <span className="text-xs text-slate-300">{formatPoints(p.points)} pts</span>
            </span>
          </li>
        ))}
      </ol>
      <ul className="mt-3 space-y-1 text-sm text-slate-200">
        {t.mvp && (
          <li>
            ⭐ Season MVP: <span className="font-semibold text-white">{t.mvp.name}</span> ({t.mvp.team}), {formatPoints(t.mvp.points)} pts for {t.mvp.owner}
          </li>
        )}
        {t.mine && (
          <li>
            You finished <span className="font-semibold text-white">{t.mine.place} of {t.mine.of}</span> with {formatPoints(t.mine.points)} pts
          </li>
        )}
        {t.spoon && <li>🥄 Wooden spoon: {t.spoon.label}</li>}
      </ul>
      {note && (
        <p role="status" className="mt-2 text-xs text-emerald-300">
          {note}
        </p>
      )}
    </Card>
  )
}
