'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useParams, useRouter } from 'next/navigation'
import { useSession } from '@/components/shell/AppShell'
import DraftRoomView from '@/components/draft/DraftRoomView'
import ConnectionBanner, { type ConnectionState } from '@/components/room/ConnectionBanner'
import { useToast } from '@/components/ui/feedback'
import { parsePlayerForm } from '@/lib/playerForm'
import { Button, Card, Skeleton } from '@/components/ui'
import { poolLabel } from '@/lib/events'
import { inviteText } from '@/lib/invite'
import { shareOrCopy } from '@/lib/share'
import {
  draftSummaryText,
  memberOnClock,
  moveInList,
  turnDeadline,
  teamLabel,
  type CaptainChoice,
  type DraftMember,
  type DraftPick,
  type DraftPoolPlayer,
  type DraftRoom,
  type WaiverClaim,
  type DraftTrade,
  type FeedItem,
} from '@/lib/draft'
import { useSecondsLeft } from '@/hooks/useSecondsLeft'
import { useTurnSound } from '@/hooks/useTurnSound'
import { useWakeLock } from '@/hooks/useWakeLock'
import { notifyTrade, notifyTurn } from '@/lib/pushClient'
import RoomChat, { chatHandles } from '@/components/room/RoomChat'
import { usePlayerStatus } from '@/lib/playerStatus'

/** Poll this often only while live updates are down; otherwise a slow safety refresh. */
const FALLBACK_POLL_MS = 4000
const SAFETY_POLL_MS = 15000

/** Draft room: loads and syncs the data and performs actions; DraftRoomView draws it. */
export default function DraftRoomPage() {
  const { id } = useParams<{ id: string }>()
  const router = useRouter()
  const { supabase, user } = useSession()

  const [room, setRoom] = useState<DraftRoom | null>(null)
  const [members, setMembers] = useState<DraftMember[]>([])
  const [picks, setPicks] = useState<DraftPick[]>([])
  const [captains, setCaptains] = useState<CaptainChoice[]>([])
  const [waivers, setWaivers] = useState<WaiverClaim[]>([])
  const [trades, setTrades] = useState<DraftTrade[]>([])
  const [feed, setFeed] = useState<FeedItem[]>([])
  const [pool, setPool] = useState<DraftPoolPlayer[]>([])
  const [loadError, setLoadError] = useState('')
  const [loaded, setLoaded] = useState(false)
  const [busy, setBusy] = useState(false)
  const toast = useToast()
  const [wishIds, setWishIds] = useState<number[]>([])
  const [points, setPoints] = useState<Map<number, number>>(new Map())

  const flash = useCallback((text: string, bad = false) => toast(text, bad ? 'error' : 'success'), [toast])

  const refresh = useCallback(async () => {
    const [r, m, p, cp, wv, tr, fd] = await Promise.all([
      supabase.from('draft_rooms').select('*').eq('id', id).maybeSingle(),
      supabase.from('draft_members').select('*').eq('draft_id', id),
      supabase.from('draft_picks').select('*').eq('draft_id', id).order('pick_no'),
      supabase.from('draft_captains').select('member_id, captain_id, vice_id, pending_captain_id, pending_vice_id, draft_members!inner(draft_id)').eq('draft_members.draft_id', id),
      supabase.from('draft_waiver_claims').select('id, draft_id, member_id, add_player_id, drop_player_id, rank, status, note, processed_at').eq('draft_id', id).order('rank'),
      supabase.from('draft_trades').select('id, draft_id, from_member, to_member, give_player, get_player, status, note, created_at, decided_at').eq('draft_id', id).order('id', { ascending: false }),
      supabase.rpc('draft_feed', { p_draft_id: id, p_limit: 150 }),
    ])
    if (r.error || !r.data) {
      setLoadError(r.error?.message ?? 'This draft does not exist, or you are not in it.')
      return null
    }
    setLoadError('')
    setRoom(r.data as DraftRoom)
    setMembers((m.data ?? []) as DraftMember[])
    setPicks((p.data ?? []) as DraftPick[])
    const num = (v: unknown) => (v == null ? null : Number(v))
    setWaivers(((wv.data ?? []) as WaiverClaim[]).map((w) => ({ ...w, add_player_id: Number(w.add_player_id), drop_player_id: Number(w.drop_player_id) })))
    setTrades(((tr.data ?? []) as DraftTrade[]).map((t) => ({ ...t, id: Number(t.id), give_player: Number(t.give_player), get_player: Number(t.get_player) })))
    if (!fd.error) setFeed(((fd.data ?? []) as FeedItem[]).map((f) => ({ ...f, id: Number(f.id) })))
    setCaptains(
      ((cp.data ?? []) as Record<string, unknown>[]).map((c) => ({
        member_id: String(c.member_id),
        captain_id: num(c.captain_id),
        vice_id: num(c.vice_id),
        pending_captain_id: num(c.pending_captain_id),
        pending_vice_id: num(c.pending_vice_id),
      }))
    )
    return r.data as DraftRoom
  }, [supabase, id])

  const loadPool = useCallback(
    async (poolKey: string) => {
      const { data: players } = await supabase
        .from('draft_pool_players')
        .select('id, sort_no, team, player_name, role, captain, notes, image_url')
        .eq('pool', poolKey)
        .order('sort_no')
        .limit(2000)
      setPool((players ?? []) as DraftPoolPlayer[])
    },
    [supabase]
  )
  const loadPoints = useCallback(async () => {
    const { data } = await supabase.rpc('draft_pool_points', { p_draft_id: id })
    setPoints(new Map(((data ?? []) as { player_id: number; points: number }[]).map((p) => [Number(p.player_id), Number(p.points)])))
  }, [supabase, id])

  // First load: the room, then its pool (once; it only changes when a host adds a player).
  useEffect(() => {
    let live = true
    void (async () => {
      const r = await refresh()
      if (r?.pool && live) await loadPool(r.pool)
      // my wishlist (private by RLS) and the pool's fantasy points for this draft
      const [wl, pts] = await Promise.all([
        supabase.from('draft_wishlist').select('player_id, rank, draft_members!inner(draft_id)').eq('draft_members.draft_id', id).order('rank'),
        supabase.rpc('draft_pool_points', { p_draft_id: id }),
      ])
      if (!live) return
      setWishIds(((wl.data ?? []) as { player_id: number }[]).map((w) => Number(w.player_id)))
      setPoints(new Map(((pts.data ?? []) as { player_id: number; points: number }[]).map((p) => [Number(p.player_id), Number(p.points)])))
      setLoaded(true)
    })()
    return () => {
      live = false
    }
  }, [supabase, refresh, id, loadPool])

  // Live updates. Polling runs fast only while the live channel is down.
  const channelUp = useRef(false)
  const [connection, setConnection] = useState<ConnectionState>('live')
  useEffect(() => {
    const onChange = () => void refresh()
    const channel = supabase
      .channel(`draft_${id}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'draft_rooms', filter: `id=eq.${id}` }, onChange)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'draft_members', filter: `draft_id=eq.${id}` }, onChange)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'draft_picks', filter: `draft_id=eq.${id}` }, onChange)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'draft_activity', filter: `draft_id=eq.${id}` }, onChange)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'draft_reactions', filter: `draft_id=eq.${id}` }, onChange)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'draft_trades', filter: `draft_id=eq.${id}` }, onChange)
      .subscribe((status) => {
        const up = status === 'SUBSCRIBED'
        // Catch up every time the channel (re)joins: anything that happened while it
        // was still connecting, or while it was down, was not delivered.
        if (up) onChange()
        channelUp.current = up
        if (up) setConnection(navigator.onLine ? 'live' : 'offline')
        else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') setConnection(navigator.onLine ? 'reconnecting' : 'offline')
      })
    let lastPoll = Date.now()
    const timer = window.setInterval(() => {
      // a short blip can leave the channel joined throughout: once online with it joined, we are live
      if (channelUp.current && navigator.onLine) setConnection('live')
      const wait = channelUp.current ? SAFETY_POLL_MS : FALLBACK_POLL_MS
      if (Date.now() - lastPoll >= wait) {
        lastPoll = Date.now()
        onChange()
      }
    }, FALLBACK_POLL_MS)
    const onVisible = () => {
      if (document.visibilityState === 'visible') onChange()
    }
    const onOffline = () => setConnection('offline')
    const onOnline = () => {
      setConnection('reconnecting')
      onChange()
    }
    document.addEventListener('visibilitychange', onVisible)
    window.addEventListener('offline', onOffline)
    window.addEventListener('online', onOnline)
    return () => {
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', onVisible)
      window.removeEventListener('offline', onOffline)
      window.removeEventListener('online', onOnline)
      void supabase.removeChannel(channel)
    }
  }, [supabase, id, refresh])

  const me = members.find((m) => m.user_id === user.id) ?? null
  const playerStatus = usePlayerStatus(supabase, 'draft', id)
  const onClock = room?.status === 'DRAFTING' ? memberOnClock(members, picks.length) : null
  const myTurn = Boolean(onClock && me && onClock.id === me.id)

  // Pick timer: when a timed turn runs out, ask the database to auto-pick (once per
  // pick, after a small random delay so seven screens don't all ask at once).
  const deadline = room ? turnDeadline(room) : null
  const secondsLeft = useSecondsLeft(deadline)
  const autoAsked = useRef(-1)
  useEffect(() => {
    if (secondsLeft !== 0 || !room || room.status !== 'DRAFTING' || autoAsked.current === picks.length) return
    autoAsked.current = picks.length
    const pickNo = picks.length
    const t = window.setTimeout(() => {
      void supabase.rpc('draft_auto_pick', { p_draft_id: id, p_pick_no: pickNo }).then(({ data }) => {
        if (data) notifyTurn(id) // a pick was made for the team that ran out of time
        return refresh()
      })
    }, 300 + Math.random() * 1500)
    return () => window.clearTimeout(t)
  }, [secondsLeft, room, picks.length, supabase, id, refresh])

  // Season form for the player profile sheet
  const loadForm = useCallback(
    async (playerId: number) => parsePlayerForm((await supabase.rpc('player_form', { p_player_id: playerId })).data),
    [supabase]
  )

  const sound = useTurnSound(myTurn)
  useWakeLock(room?.status === 'DRAFTING')

  // Wishlist: update the screen at once, then save the whole list.
  const saveWish = useCallback(
    (next: number[]) => {
      setWishIds(next)
      void supabase.rpc('draft_set_wishlist', { p_draft_id: id, p_player_ids: next }).then(({ error }) => {
        if (error) flash('Could not save your list: ' + error.message, true)
      })
    },
    [supabase, id, flash]
  )
  const wishlist = useMemo(
    () =>
      me
        ? {
            ids: wishIds,
            toggle: (playerId: number) => saveWish(wishIds.includes(playerId) ? wishIds.filter((x) => x !== playerId) : [...wishIds, playerId]),
            move: (playerId: number, dir: -1 | 1) => saveWish(moveInList(wishIds, playerId, dir)),
          }
        : undefined,
    [me, wishIds, saveWish]
  )

  // Tell the player when it becomes their turn.
  const wasMyTurn = useRef(false)
  useEffect(() => {
    if (myTurn && !wasMyTurn.current) {
      try {
        navigator.vibrate?.([120, 60, 120])
      } catch {
        // vibration is optional
      }
    }
    wasMyTurn.current = myTurn
    document.title = myTurn ? `Your pick! · ${poolLabel(room?.pool)} Draft` : `${poolLabel(room?.pool)} Draft`
  }, [myTurn, room?.pool])

  async function call(fn: string, args: Record<string, unknown>, ok?: string) {
    setBusy(true)
    const { error } = await supabase.rpc(fn, args)
    setBusy(false)
    if (error) {
      flash(error.message, true)
      await refresh()
      return false
    }
    if (ok) flash(ok)
    await refresh()
    return true
  }

  async function copy(text: string, label: string) {
    try {
      await navigator.clipboard.writeText(text)
      flash(`${label} copied`)
    } catch {
      flash('Copy failed. Select and copy it by hand.', true)
    }
  }

  if (loadError && !room) {
    return (
      <Card className="mx-auto max-w-md text-center">
        <p className="text-red-200 mb-4">{loadError}</p>
        <Button onClick={() => router.push('/dashboard')}>Back to Home</Button>
      </Card>
    )
  }
  if (!loaded || !room) return <div className="space-y-4"><Skeleton className="h-10 w-2/3 max-w-sm" /><Skeleton className="h-32" /><Skeleton className="h-64" /></div>

  const playersById = new Map(pool.map((p) => [p.id, p]))

  return (
    <>
    <ConnectionBanner state={connection} what="the draft" />
    <DraftRoomView
      marks={playerStatus.marks}
      onSetStatus={(pid, s, note) => playerStatus.set(String(pid), s, note)}
      room={room}
      members={members}
      picks={picks}
      pool={pool}
      userId={user.id}
      busy={busy}
      loadForm={loadForm}
      wishlist={wishlist}
      points={points}
      captains={captains}
      waivers={waivers}
      trades={trades}
      feed={feed}
      secondsLeft={secondsLeft}
      sound={sound}
      actions={{
        spin: () => void call('draft_spin_wheel', { p_draft_id: id }),
        start: () =>
          void call('draft_start', { p_draft_id: id }, 'The draft has started').then((ok) => {
            if (ok) notifyTurn(id)
          }),
        resetOrder: () => void call('draft_reset_order', { p_draft_id: id }, 'Order cleared'),
        transferHost: (m) => void call('draft_transfer_host', { p_draft_id: id, p_member_id: m.id }, `${teamLabel(m)} is now the host`),
        removeMember: (m) =>
          void call('draft_remove_member', { p_draft_id: id, p_member_id: m.id }).then((ok) => {
            if (ok && m.user_id === user.id) router.push('/dashboard')
          }),
        pick: (player) => {
          const forWhom = onClock && me && onClock.id !== me.id ? ` for ${teamLabel(onClock)}` : ''
          void call('draft_make_pick', { p_draft_id: id, p_player_id: player.id, p_pick_no: picks.length }, `Picked ${player.player_name}${forWhom}`).then((ok) => {
            if (ok) notifyTurn(id)
          })
        },
        undo: () => void call('draft_undo_pick', { p_draft_id: id }, 'Last pick undone'),
        deleteDraft: () =>
          void call('draft_delete_room', { p_draft_id: id }).then((ok) => {
            if (ok) router.push('/dashboard')
          }),
        copyInvite: () =>
          void shareOrCopy(inviteText(window.location.origin, `${poolLabel(room.pool)} draft`, room.room_code, room.room_key)).then((r) => {
            if (r === 'copied') flash('Invite copied: paste it to your friends')
            else if (r === 'failed') flash('Could not share. Send the ID and key by hand.', true)
          }),
        copyTeams: () => void copy(draftSummaryText(room.name, members, picks, playersById), 'Teams'),
        saveTeam: (name, emoji, colour) =>
          void call('draft_set_team_identity', { p_draft_id: id, p_name: name || null, p_emoji: emoji || null, p_color: colour || null }, 'Team saved'),
        saveCaptains: (captainId, viceId) =>
          void call(
            'draft_set_captains',
            { p_draft_id: id, p_captain: captainId, p_vice: viceId },
            'Captains saved. They count from the second nightly update after now.'
          ),
        saveClaims: (adds, drops) =>
          void call('draft_set_waiver_claims', { p_draft_id: id, p_adds: adds, p_drops: drops }, 'Claims saved. They run on Monday’s update.'),
        setWaiversEnabled: (on) => void call('draft_set_waivers_enabled', { p_draft_id: id, p_on: on }, on ? 'Waivers are on' : 'Waivers are off'),
        runWaivers: () =>
          void supabase.rpc('draft_host_run_waivers', { p_draft_id: id }).then(({ data, error }) => {
            if (error) flash(error.message, true)
            else flash(`${data ?? 0} swap${data === 1 ? '' : 's'} made`)
            void refresh()
          }),
        setRules: (rules) => void call('draft_set_rules', { p_draft_id: id, p_rules: rules }, 'Squad rules saved'),
        setTradesEnabled: (on) => void call('draft_set_trades_enabled', { p_draft_id: id, p_on: on }, on ? 'Trades are on' : 'Trades are off'),
        proposeTrade: (give, get) =>
          void supabase.rpc('draft_propose_trade', { p_draft_id: id, p_give: give, p_get: get }).then(({ data, error }) => {
            if (error) flash(error.message, true)
            else {
              flash('Trade proposed')
              notifyTrade(Number(data), 'proposed')
            }
            void refresh()
          }),
        respondTrade: (tradeId, accept) =>
          void supabase.rpc('draft_respond_trade', { p_trade_id: tradeId, p_accept: accept }).then(({ data, error }) => {
            if (error) flash(error.message, true)
            else {
              flash(data === 'ACCEPTED' ? 'Trade done' : data === 'REJECTED' ? 'Trade rejected' : `Trade ${String(data).toLowerCase()}`, data === 'CANCELLED')
              notifyTrade(tradeId, 'answered')
            }
            void refresh()
          }),
        cancelTrade: (tradeId) => void call('draft_cancel_trade', { p_trade_id: tradeId }, 'Proposal cancelled'),
        react: (activityId, emoji) =>
          void supabase.rpc('draft_react', { p_activity_id: activityId, p_emoji: emoji }).then(({ error }) => {
            if (error) flash(error.message, true)
            void refresh()
          }),
        setCaptainsEnabled: (on) => void call('draft_set_captains_enabled', { p_draft_id: id, p_on: on }, on ? 'Captains are on' : 'Captains are off'),
        replacePick: (pickNo, playerId) =>
          void call('draft_host_replace_pick', { p_draft_id: id, p_pick_no: pickNo, p_player_id: playerId }, `Pick #${pickNo + 1} changed`),
        addPlayer: (team, name, role) =>
          void call('draft_host_add_player', { p_draft_id: id, p_team: team, p_name: name, p_role: role }, `${name} added to the pool`).then((ok) => {
            if (ok) void loadPool(room.pool)
          }),
        resetPoints: () => void call('draft_host_reset_points', { p_draft_id: id }, 'Points reset: only points from now on count').then(() => void loadPoints()),
      }}
    />
    {me && <RoomChat supabase={supabase} kind="draft" roomId={id} userId={user.id} isHost={Boolean(me.is_host)} handles={chatHandles(members, user.id)} className="mt-4" />}
    </>
  )
}
