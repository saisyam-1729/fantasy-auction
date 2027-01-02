/**
 * Injured or unavailable players, as marked by the room's host (supabase/player_status.sql).
 */
import { useEffect, useState } from 'react'
import type { SupabaseClient } from '@supabase/supabase-js'

export type PlayerStatusKind = 'doubtful' | 'injured' | 'out'
export type PlayerStatus = { status: PlayerStatusKind; note: string | null }

export const STATUS_LABEL: Record<PlayerStatusKind, string> = { doubtful: 'Doubtful', injured: 'Injured', out: 'Out' }

type Row = { player_key: string; status: PlayerStatusKind | 'fit'; note: string | null }

/** Marks for one room, kept live: player key → status (fit players are left out). */
export function statusMap(rows: Row[]): Map<string, PlayerStatus> {
  const m = new Map<string, PlayerStatus>()
  for (const r of rows) if (r.status !== 'fit') m.set(r.player_key, { status: r.status, note: r.note })
  return m
}

export function usePlayerStatus(supabase: SupabaseClient, kind: 'draft' | 'auction', roomId: string | null | undefined) {
  const [marks, setMarks] = useState<Map<string, PlayerStatus>>(new Map())
  const column = kind === 'draft' ? 'draft_id' : 'auction_room_id'
  useEffect(() => {
    if (!roomId) return
    let live = true
    const load = () =>
      supabase
        .from('player_status')
        .select('player_key, status, note')
        .eq(column, roomId)
        .then(({ data }) => {
          if (live && data) setMarks(statusMap(data as Row[]))
        })
    const channel = supabase
      .channel(`player_status_${kind}_${roomId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'player_status', filter: `${column}=eq.${roomId}` }, () => void load())
      .subscribe((s) => s === 'SUBSCRIBED' && void load())
    void load()
    return () => {
      live = false
      void supabase.removeChannel(channel)
    }
  }, [supabase, kind, roomId, column])

  const set = async (key: string, status: PlayerStatusKind | null, note?: string) => {
    const { error } = await supabase.rpc('set_player_status', { p_kind: kind, p_room: roomId, p_key: key, p_status: status, p_note: note ?? null })
    if (!error)
      setMarks((m) => {
        const next = new Map(m)
        if (status) next.set(key, { status, note: note?.trim() || null })
        else next.delete(key)
        return next
      })
    return error?.message ?? null
  }
  return { marks, set }
}
