'use client'

import { Skeleton, linkButtonClass } from '@/components/ui'
import { useEffect, useState, useRef, useMemo } from 'react'
import { createClient } from '@/lib/supabase/client'
import {
  MIN_PLAYERS_FOR_AUCTION,
  MAX_PLAYERS_IN_ROOM,
  readyVotesNeededToStart,
} from '@/lib/auctionConsensus'
import { DEFAULT_SLABS, describeSlabs, nextBidIncrement, parseSlabs, type SlabConfig } from '@/lib/bidSlabs'
import { DEFAULT_TIMER_SECONDS } from '@/lib/roomSettings'
import { auctionHasLeaderboard, eventForInventory } from '@/lib/events'
import { notifyAuction } from '@/lib/pushClient'
import { useConfirm, useToast } from '@/components/ui/feedback'
import PlayerSheet from '@/components/players/PlayerSheet'
import { parsePlayerForm } from '@/lib/playerForm'
import { bidButtonLabel, bidButtonState } from '@/lib/bidButton'
import { autoBidAction, autoBidLimits, type AutoBid } from '@/lib/autoBid'
import AutoBidControl from '@/components/room/AutoBidControl'
import RoomChat, { chatHandles } from '@/components/room/RoomChat'
import { inviteText } from '@/lib/invite'
import { shareOrCopy } from '@/lib/share'
import { DEFAULT_MIN_SQUAD, DEFAULT_MAX_SQUAD, purseLock } from '@/lib/purse'
import { computeInsights, rivalsStrip } from '@/lib/insights'
import InsightsPanel from '@/components/InsightsPanel'
import SquadBoards from '@/components/room/SquadBoards'
import MiniAuctionBar from '@/components/room/MiniAuctionBar'
import PauseBanner from '@/components/room/PauseBanner'
import HostManager from '@/components/room/HostManager'
import HostChecklist from '@/components/room/HostChecklist'
import { StatusBadge, StatusPicker } from '@/components/players/StatusBadge'
import { usePlayerStatus } from '@/lib/playerStatus'
import CloseAuctionDialog from '@/components/room/CloseAuctionDialog'
import { useHeartbeat } from '@/hooks/useHeartbeat'
import { buzz, useCallSound } from '@/hooks/useCallSound'
import AuctionReactions from '@/components/room/AuctionReactions'
import { goingCall, goingCallLabel } from '@/lib/goingCall'
import { compareBySets, setInfo, setProgress } from '@/lib/sets'
import ResultsPanel from '@/components/room/ResultsPanel'
import PlayerAvatar from '@/components/room/PlayerAvatar'
import ConnectionBanner from '@/components/room/ConnectionBanner'
import MyStatsPanel from '@/components/room/MyStatsPanel'
import { useRoomSync } from '@/hooks/useRoomSync'
import Link from 'next/link'
import { useCountdown } from '@/hooks/useCountdown'
import { useAutoSell } from '@/hooks/useAutoSell'
import MySquadTab from '@/components/room/MySquadTab'
import LeaderboardTab from '@/components/room/LeaderboardTab'
import PlayersTab from '@/components/room/PlayersTab'
import { buildSquadBoards } from '@/lib/squadBoards'
import { useRouter, useParams } from 'next/navigation'
import { formatMoney } from '@/lib/money'
import {
  FILTER_PLAYER_TYPES,
  inventoryRow,
  type AuctionSortMode,
  type AuctionState,
  type BidHistoryEntry,
  type Player,
  type PlayerInventoryRow,
  type RoomUser,
} from '@/lib/roomTypes'

export default function RoomPage() {
  const params = useParams()
  const router = useRouter()
  const toast = useToast()
  const confirm = useConfirm()
  const supabase = createClient()
  
  const [loading, setLoading] = useState(true)
  const [roomId, setRoomId] = useState<string | null>(null)
  const [currentUser, setCurrentUser] = useState<RoomUser | null>(null)
  const [allUsers, setAllUsers] = useState<RoomUser[]>([])
  const [auctionState, setAuctionState] = useState<AuctionState | null>(null)
  const [currentPlayer, setCurrentPlayer] = useState<Player | null>(null)
  const [mySquad, setMySquad] = useState<Player[]>([])
  const [allPlayers, setAllPlayers] = useState<Player[]>([])
  const [activeTab, setActiveTab] = useState<'auction' | 'squad' | 'leaderboard' | 'players' | 'insights' | 'chat'>('auction')
  const [chatUnread, setChatUnread] = useState(0)
  const [invite, setInvite] = useState<{ code: string; key: string } | null>(null)
  const [bidMessage, setBidMessage] = useState('')
  const [bidHistory, setBidHistory] = useState<BidHistoryEntry[]>([])
  const [upcomingLots, setUpcomingLots] = useState<Player[]>([])
  /** The lot whose profile sheet is open (a room_players id). */
  const [sheetLotId, setSheetLotId] = useState<string | null>(null)
  const playerStatus = usePlayerStatus(supabase, 'auction', roomId)
  const [playerSearch, setPlayerSearch] = useState('')
  const [playerStatusFilter, setPlayerStatusFilter] = useState('ALL')
  const [rejoinedActive, setRejoinedActive] = useState(false)
  /** Set once at load: room creator or DB is_admin (survives ref edge cases when merging room_users). */
  const [canUseHostControls, setCanUseHostControls] = useState(false)
  /** Host lot order (saved to rooms.auction_filters). Empty hostTypes = all types. */
  const [hostSort, setHostSort] = useState<AuctionSortMode>('created_asc')
  const [hostTypes, setHostTypes] = useState<string[]>([])
  const [hostMinBase, setHostMinBase] = useState('')
  const [hostMaxBase, setHostMaxBase] = useState('')
  const [hostFilterMessage, setHostFilterMessage] = useState('')
  const [minSquadSize, setMinSquadSize] = useState(DEFAULT_MIN_SQUAD)
  const [maxSquadSize, setMaxSquadSize] = useState(DEFAULT_MAX_SQUAD)
  const [autoHammer, setAutoHammer] = useState(false)
  const [ownerUserId, setOwnerUserId] = useState<string | null>(null)
  /** This room's lot timer and bid steps (the host chose them when creating the room). */
  const [bidTimerSeconds, setBidTimerSeconds] = useState(DEFAULT_TIMER_SECONDS)
  /** Event name when the room uses an event's player list (e.g. "ILT20 2026"). */
  const [eventName, setEventName] = useState<string | null>(null)
  const [hasFantasy, setHasFantasy] = useState(false)
  const [slabs, setSlabs] = useState<SlabConfig>(DEFAULT_SLABS)
  /** The lot order saved on the room, as everyone sees it (hostSort is the host's draft). */
  const [roomSort, setRoomSort] = useState<AuctionSortMode>('created_asc')
  const leavingRef = useRef(false)
  const [showCloseDialog, setShowCloseDialog] = useState(false)
  const [hostMinSquad, setHostMinSquad] = useState(String(DEFAULT_MIN_SQUAD))
  const [hostMaxSquad, setHostMaxSquad] = useState(String(DEFAULT_MAX_SQUAD))
  const [squadSizeMessage, setSquadSizeMessage] = useState('')

  /** Avoid stale `currentUser` in realtime `fetchRoomUsers` (effect closure). */
  const myRoomUserIdRef = useRef<string | null>(null)
  const authUserIdRef = useRef<string | null>(null)
  const roomAdminAuthUserIdRef = useRef<string | null>(null)

  function mergeRoomUserRow(row: RoomUser): RoomUser {
    const creator =
      authUserIdRef.current != null &&
      roomAdminAuthUserIdRef.current != null &&
      String(roomAdminAuthUserIdRef.current) === String(authUserIdRef.current)
    return {
      ...row,
      ready_to_start: Boolean(row.ready_to_start),
      is_admin: Boolean(row.is_admin) || creator,
    }
  }

  async function initRoom() {
    try {
      const { data: { user } } = await supabase.auth.getUser()
      if (!user) {
        router.push('/auth')
        return
      }

      const id = params.id as string
      console.log('Initializing room with ID:', id)
      setRoomId(id)

      const { data: room, error: roomError } = await supabase
        .from('rooms')
        .select('*')
        .eq('id', id)
        .maybeSingle()

      if (roomError || !room) {
        console.error('Room not found:', roomError)
        toast('That room no longer exists.', 'error')
        router.push('/dashboard')
        return
      }

      console.log('Room found:', room.room_name)
      if (room.room_id && room.room_key) setInvite({ code: String(room.room_id), key: String(room.room_key) })

      const rf = (room as { auction_filters?: unknown }).auction_filters
      if (rf && typeof rf === 'object' && rf !== null && !Array.isArray(rf)) {
        const f = rf as Record<string, unknown>
        const s = f.sort
        if (s === 'base_price_asc' || s === 'base_price_desc' || s === 'created_asc' || s === 'sets') {
          setHostSort(s)
          setRoomSort(s)
        }
        const pt = f.player_types
        if (Array.isArray(pt)) {
          setHostTypes(pt.map((x) => String(x)))
        } else {
          setHostTypes([])
        }
        const mn = f.min_base_price
        setHostMinBase(
          typeof mn === 'number' && Number.isFinite(mn)
            ? String(mn)
            : mn != null && mn !== ''
              ? String(mn)
              : ''
        )
        const mx = f.max_base_price
        setHostMaxBase(
          typeof mx === 'number' && Number.isFinite(mx)
            ? String(mx)
            : mx != null && mx !== ''
              ? String(mx)
              : ''
        )
      }

      setAutoHammer(Boolean((room as { auto_hammer?: boolean }).auto_hammer))
      setOwnerUserId(room.admin_user_id != null ? String(room.admin_user_id) : null)
      applyRoomSettings(room as { bid_timer_seconds?: unknown; slab_config?: unknown })
      setEventName(eventForInventory((room as { player_inventory_type?: string }).player_inventory_type)?.name ?? null)
      setHasFantasy(auctionHasLeaderboard((room as { player_inventory_type?: string }).player_inventory_type))
      const roomSquad = room as { min_squad_size?: number; max_squad_size?: number }
      const loadedMin = Number(roomSquad.min_squad_size)
      const loadedMax = Number(roomSquad.max_squad_size)
      if (Number.isFinite(loadedMin) && loadedMin > 0) {
        setMinSquadSize(loadedMin)
        setHostMinSquad(String(loadedMin))
      }
      if (Number.isFinite(loadedMax) && loadedMax > 0) {
        setMaxSquadSize(loadedMax)
        setHostMaxSquad(String(loadedMax))
      }

      let roomUser = null
      let attempts = 0
      const maxAttempts = 5

      while (!roomUser && attempts < maxAttempts) {
        console.log(`Attempt ${attempts + 1}: Checking if user is in room...`)
        
        const { data: userData, error: userError } = await supabase
          .from('room_users')
          .select('*')
          .eq('room_id', id)
          .eq('user_id', user.id)
          .maybeSingle()

        if (userError) {
          console.error('Error checking room membership:', userError)
        }

        if (userData) {
          console.log('User found in room:', userData.display_name)
          roomUser = userData
          break
        }

        if (attempts < maxAttempts - 1) {
          console.log('User not found, waiting 1 second before retry...')
          await new Promise(resolve => setTimeout(resolve, 1000))
        }
        attempts++
      }

      if (!roomUser) {
        console.error('User not found in room after', maxAttempts, 'attempts')
        toast('You are not in this room yet. Join it with its code first.', 'error')
        router.push('/dashboard')
        return
      }

      authUserIdRef.current = user.id
      roomAdminAuthUserIdRef.current = room.admin_user_id != null ? String(room.admin_user_id) : null
      myRoomUserIdRef.current = roomUser.id

      const ru = roomUser as RoomUser
      const isRoomCreator =
        room.admin_user_id != null && String(room.admin_user_id) === String(user.id)
      setCanUseHostControls(Boolean(ru.is_admin) || isRoomCreator)

      setCurrentUser(mergeRoomUserRow(ru))
      
      await Promise.all([
        fetchRoomUsers(id),
        fetchAuctionState(id),
        fetchAllPlayers(id)
      ])

      // If auction is already live, load bid history and show rejoin banner
      const { data: las } = await supabase
        .from('live_auction_state')
        .select('is_active, current_player_id')
        .eq('room_id', id)
        .maybeSingle()
      if (las?.is_active && las.current_player_id) {
        await fetchBidHistory(las.current_player_id)
        setRejoinedActive(true)
        setTimeout(() => setRejoinedActive(false), 5000)
      }
      
      setLoading(false)

    } catch (error: unknown) {
      console.error('Init error:', error)
      toast('Could not open the room: ' + (error instanceof Error ? error.message : String(error)), 'error')
      router.push('/dashboard')
    }
  }

  async function fetchRoomUsers(id?: string) {
    const targetRoomId = id || roomId
    if (!targetRoomId) return
    
    const { data } = await supabase
      .from('room_users')
      .select('*')
      .eq('room_id', targetRoomId)
      .order('joined_at', { ascending: true })

    if (data) {
      setAllUsers(data)
      const selfId = myRoomUserIdRef.current
      const me = selfId ? (data as RoomUser[]).find((u) => u.id === selfId) : undefined
      if (me) {
        setCurrentUser(mergeRoomUserRow(me))
        // Follow host changes live: promoted users gain controls, demoted ones lose them.
        setCanUseHostControls(Boolean(me.is_admin))
      }
    }
  }

  async function fetchAuctionState(id?: string) {
    const targetRoomId = id || roomId
    if (!targetRoomId) return

    const { data } = await supabase
      .from('live_auction_state')
      .select('*')
      .eq('room_id', targetRoomId)
      .maybeSingle()

    if (data) await applyAuctionState(data as AuctionState)
  }

  /**
   * Show a live-state row: from a fetch, or straight from the realtime update (no extra round
   * trip per bid). A fetch that started before a newer bid arrived is older than what is on
   * screen: it is ignored rather than winding the price back.
   */
  async function applyAuctionState(data: AuctionState) {
    {
      setAuctionState(prev => {
        if (
          prev && prev.current_player_id === data.current_player_id &&
          prev.last_bid_time && data.last_bid_time && Date.parse(data.last_bid_time) < Date.parse(prev.last_bid_time)
        ) return prev
        // When lot changes, clear history so it refills fresh
        if (prev?.current_player_id !== data.current_player_id) setBidHistory([])
        return data
      })

      if (data.current_player_id && data.current_player_id === loadedLotRef.current) {
        // same lot as last time: nothing more to load
      } else if (data.current_player_id) {
        const { data: player } = await supabase
          .from('room_players')
          .select(`
            id,
            status,
            sold_price,
            player_inventory!inner (
              player_name,
              player_type,
              base_price,
              image_url,
              team
            )
          `)
          .eq('id', data.current_player_id)
          .maybeSingle()

        loadedLotRef.current = player ? data.current_player_id : null
        if (!player) {
          setCurrentPlayer(null)
        } else {
          const inv = inventoryRow(
            player.player_inventory as PlayerInventoryRow | PlayerInventoryRow[] | null
          )
          if (inv) {
            setCurrentPlayer({
              id: player.id,
              player_name: inv.player_name,
              player_type: inv.player_type,
              base_price: inv.base_price,
              image_url: inv.image_url,
              team: inv.team ?? null,
              status: player.status,
              sold_price: player.sold_price
            })
          } else {
            setCurrentPlayer(null)
          }
        }
      } else {
        loadedLotRef.current = null
        setCurrentPlayer(null)
      }
    }
  }

  async function fetchAllPlayers(id?: string) {
    const targetRoomId = id || roomId
    if (!targetRoomId) return

    const { data, error } = await supabase
      .from('room_players')
      .select(`
        id,
        status,
        sold_price,
        sold_to_user_id,
        player_inventory!inner (
          player_name,
          player_type,
          base_price,
          image_url,
          team
        )
      `)
      .eq('room_id', targetRoomId)

    if (error) {
      console.error('Error fetching players:', error)
      return
    }

    if (data) {
      // Batch-fetch all sold_to display names in a single query instead of N+1
      const soldToIds = [...new Set(
        data.filter(p => p.sold_to_user_id).map(p => p.sold_to_user_id as string)
      )]
      const soldToMap: Record<string, string> = {}
      if (soldToIds.length > 0) {
        const { data: usersData } = await supabase
          .from('room_users')
          .select('id, display_name')
          .in('id', soldToIds)
        if (usersData) {
          usersData.forEach(u => { soldToMap[u.id] = u.display_name })
        }
      }

      const purchaseAt: Record<string, string> = {}
      const { data: squadRows } = await supabase
        .from('user_squads')
        .select('player_id, purchased_at, room_users!inner(room_id)')
        .eq('room_users.room_id', targetRoomId)
      if (squadRows) {
        for (const row of squadRows) {
          if (row.player_id && row.purchased_at) purchaseAt[row.player_id] = row.purchased_at
        }
      }

      const playerList = data.map((p) => {
        const inv = inventoryRow(
          p.player_inventory as PlayerInventoryRow | PlayerInventoryRow[] | null
        )
        if (!inv) return null
        return {
          id: p.id,
          player_name: inv.player_name,
          player_type: inv.player_type,
          base_price: inv.base_price,
          image_url: inv.image_url,
          team: inv.team ?? null,
          status: p.status,
          sold_price: p.sold_price || undefined,
          sold_to: p.sold_to_user_id ? soldToMap[p.sold_to_user_id] : undefined,
          sold_to_user_id: p.sold_to_user_id || undefined,
          purchased_at: purchaseAt[p.id],
        }
      })

      setAllPlayers(playerList.filter((p): p is NonNullable<typeof p> => p != null))
    }

    const squadRoomUserId = myRoomUserIdRef.current
    if (!squadRoomUserId) return

    const { data: squadData } = await supabase
      .from('user_squads')
      .select(`
        purchase_price,
        player_id
      `)
      .eq('room_user_id', squadRoomUserId)

    if (squadData && squadData.length > 0) {
      const playerIds = squadData.map(s => s.player_id)
      
      const { data: squadPlayers } = await supabase
        .from('room_players')
        .select(`
          id,
          player_inventory!inner (
            player_name,
            player_type,
            base_price,
            image_url,
            team
          )
        `)
        .in('id', playerIds)

      if (squadPlayers) {
        setMySquad(
          squadPlayers.flatMap((p) => {
            const inv = inventoryRow(
              p.player_inventory as PlayerInventoryRow | PlayerInventoryRow[] | null
            )
            if (!inv) return []
            return [{
              id: p.id,
              player_name: inv.player_name,
              player_type: inv.player_type,
              base_price: inv.base_price,
              image_url: inv.image_url,
              team: inv.team ?? null,
              status: 'SOLD' as const,
              sold_price: squadData.find(s => s.player_id === p.id)?.purchase_price
            }]
          })
        )
      }
    }
  }

  async function startAuction(): Promise<boolean> {
    if (!roomId) return false
    const { error } = await supabase.rpc('auction_start_first_lot', { p_room_id: roomId })
    if (error) {
      // another screen started it a moment earlier: nothing to tell anyone
      if (!/already active/i.test(error.message)) toast('Could not start the auction: ' + error.message, 'error')
      return false
    }
    notifyAuction(roomId, 'started')
    notifyAuction(roomId, 'lot')
    return true
  }

  async function fetchBidHistory(playerId: string) {
    const { data } = await supabase
      .from('bid_history')
      .select('id, amount, created_at, user_id')
      .eq('player_id', playerId)
      .order('created_at', { ascending: false })
      .limit(20)

    if (!data || data.length === 0) {
      setBidHistory([])
      return
    }

    const userIds = [...new Set(data.map(b => b.user_id))]
    const { data: usersData } = await supabase
      .from('room_users')
      .select('id, display_name')
      .in('id', userIds)
    const nameMap: Record<string, string> = {}
    if (usersData) usersData.forEach(u => { nameMap[u.id] = u.display_name })

    setBidHistory(data.map(b => ({
      id: b.id,
      amount: b.amount,
      created_at: b.created_at,
      display_name: nameMap[b.user_id] || 'Unknown',
    })))
  }

  function computeUpcomingLots(
    players: Player[],
    currentPlayerId: string | null,
    sort: AuctionSortMode,
    types: string[],
    minBase: string,
    maxBase: string
  ) {
    const minV = minBase.trim() === '' ? null : Number(minBase)
    const maxV = maxBase.trim() === '' ? null : Number(maxBase)
    let pool = players.filter(p => {
      if (p.status !== 'UNSOLD') return false
      if (p.id === currentPlayerId) return false
      if (types.length > 0 && !types.includes(p.player_type)) return false
      if (minV != null && Number.isFinite(minV) && p.base_price < minV) return false
      if (maxV != null && Number.isFinite(maxV) && p.base_price > maxV) return false
      return true
    })
    if (sort === 'base_price_asc') pool = pool.sort((a, b) => a.base_price - b.base_price)
    else if (sort === 'base_price_desc') pool = pool.sort((a, b) => b.base_price - a.base_price)
    else if (sort === 'sets') pool = pool.sort(compareBySets)
    setUpcomingLots(pool.slice(0, 5))
  }

  function toggleHostPlayerType(t: string) {
    setHostTypes((prev) => (prev.includes(t) ? prev.filter((x) => x !== t) : [...prev, t]))
  }

  async function saveHostAuctionFilters() {
    if (!roomId || (!currentUser?.is_admin && !canUseHostControls)) return
    setHostFilterMessage('')
    const minV = hostMinBase.trim() === '' ? null : Number(hostMinBase)
    const maxV = hostMaxBase.trim() === '' ? null : Number(hostMaxBase)
    if (minV != null && !Number.isFinite(minV)) {
      setHostFilterMessage('Min base price must be a number (rupees).')
      return
    }
    if (maxV != null && !Number.isFinite(maxV)) {
      setHostFilterMessage('Max base price must be a number (rupees).')
      return
    }
    if (minV != null && maxV != null && minV > maxV) {
      setHostFilterMessage('Min base price cannot be greater than max.')
      return
    }
    const payload = {
      sort: hostSort,
      player_types: hostTypes.length === 0 ? null : hostTypes,
      min_base_price: minV,
      max_base_price: maxV,
    }
    const { error } = await supabase.rpc('admin_set_auction_filters', {
      p_room_id: roomId,
      p_filters: payload,
    })
    if (error) {
      setHostFilterMessage(error.message)
      return
    }
    setHostFilterMessage('Saved. Next lots use this order & filters.')
  }

  function applyRoomSettings(room: { bid_timer_seconds?: unknown; slab_config?: unknown }) {
    const t = Number(room.bid_timer_seconds)
    setBidTimerSeconds(Number.isInteger(t) && t >= 10 && t <= 120 ? t : DEFAULT_TIMER_SECONDS)
    setSlabs(parseSlabs(room.slab_config))
  }

  async function fetchSquadSizes(id?: string) {
    const targetRoomId = id || roomId
    if (!targetRoomId) return
    const { data, error } = await supabase
      .from('rooms')
      .select('min_squad_size, max_squad_size, admin_user_id, auction_filters, bid_timer_seconds, slab_config')
      .eq('id', targetRoomId)
      .maybeSingle()
    if (!data) {
      // Query worked but the room is no longer visible: it was deleted.
      if (!error && !leavingRef.current) {
        leavingRef.current = true
        toast('The host deleted this room.', 'error')
        router.push('/dashboard')
      }
      return
    }
    setOwnerUserId(data.admin_user_id != null ? String(data.admin_user_id) : null)
    applyRoomSettings(data)
    const savedSort = (data.auction_filters as { sort?: unknown } | null)?.sort
    if (savedSort === 'base_price_asc' || savedSort === 'base_price_desc' || savedSort === 'created_asc' || savedSort === 'sets') {
      setRoomSort(savedSort)
    }
    const loadedMin = Number(data.min_squad_size)
    const loadedMax = Number(data.max_squad_size)
    if (Number.isFinite(loadedMin) && loadedMin > 0) setMinSquadSize(loadedMin)
    if (Number.isFinite(loadedMax) && loadedMax > 0) setMaxSquadSize(loadedMax)
  }

  async function saveSquadSizes() {
    if (!roomId || (!currentUser?.is_admin && !canUseHostControls)) return
    setSquadSizeMessage('')
    const minV = Number(hostMinSquad)
    const maxV = Number(hostMaxSquad)
    if (!Number.isInteger(minV) || !Number.isInteger(maxV) || minV < 1 || maxV > 30 || minV > maxV) {
      setSquadSizeMessage('Use whole numbers from 1 to 30. Minimum cannot be above maximum.')
      return
    }
    const { error } = await supabase.rpc('admin_set_squad_sizes', {
      p_room_id: roomId,
      p_min: minV,
      p_max: maxV,
    })
    if (error) {
      setSquadSizeMessage(
        error.message +
          '\n\nRun supabase/auction_bid_slabs.sql in the Supabase SQL Editor if squad size is not set up yet.'
      )
      return
    }
    setMinSquadSize(minV)
    setMaxSquadSize(maxV)
    setSquadSizeMessage('Saved. The purse locks only until each team reaches the minimum.')
  }

  async function hostPauseResume(paused: boolean) {
    if (!roomId || (!currentUser?.is_admin && !canUseHostControls)) return
    const { error } = await supabase.rpc('auction_set_paused', {
      p_room_id: roomId,
      p_paused: paused,
    })
    if (error) {
      toast((paused ? 'Could not pause: ' : 'Could not resume: ') + error.message, 'error')
      return
    }
    await fetchAuctionState(roomId)
  }

  async function hostSetCohost(user: RoomUser, on: boolean) {
    if (!roomId || (!currentUser?.is_admin && !canUseHostControls)) return
    const { error } = await supabase.rpc('admin_set_cohost', {
      p_room_id: roomId,
      p_room_user_id: user.id,
      p_on: on,
    })
    if (error) {
      toast(error.message, 'error')
      return
    }
    await fetchRoomUsers(roomId)
  }

  async function hostTransfer(user: RoomUser) {
    if (!roomId || (!currentUser?.is_admin && !canUseHostControls)) return
    if (
      !(await confirm({
        title: `Make ${user.display_name} the host?`,
        body: 'You stay a co-host, so you keep your controls and can hand it back.',
        confirmLabel: 'Make host',
      }))
    )
      return
    const { error } = await supabase.rpc('admin_transfer_host', {
      p_room_id: roomId,
      p_room_user_id: user.id,
    })
    if (error) {
      toast(error.message, 'error')
      return
    }
    await Promise.all([fetchRoomUsers(roomId), fetchSquadSizes(roomId)])
  }

  async function hostRemoveMember(user: RoomUser) {
    if (!roomId || (!currentUser?.is_admin && !canUseHostControls)) return
    if (
      !(await confirm({
        title: `Remove ${user.display_name}?`,
        body: 'They leave the room. They can join again with the room code and key.',
        confirmLabel: 'Remove',
        danger: true,
      }))
    )
      return
    const { error } = await supabase.rpc('admin_remove_member', { p_room_id: roomId, p_room_user_id: user.id })
    if (error) {
      toast(error.message, 'error')
      return
    }
    toast(`${user.display_name} was removed`, 'success')
    await fetchRoomUsers(roomId)
  }

  async function hostDeleteRoom() {
    if (!roomId || (!currentUser?.is_admin && !canUseHostControls)) return
    if (
      !(await confirm({
        title: 'Delete this room?',
        body: 'Players, squads, bids and results are removed for everyone. This cannot be undone.',
        confirmLabel: 'Delete room',
        danger: true,
      }))
    )
      return
    const { data, error } = await supabase.from('rooms').delete().eq('id', roomId).select('id')
    if (error) {
      toast('Could not delete the room: ' + error.message, 'error')
      return
    }
    if (!data || data.length === 0) {
      toast('Only the room owner can delete the room.', 'error')
      return
    }
    leavingRef.current = true
    toast('Room deleted.', 'success')
    router.push('/dashboard')
  }

  async function hostClose(message: string) {
    if (!roomId || (!currentUser?.is_admin && !canUseHostControls)) return
    setShowCloseDialog(false)
    const { error } = await supabase.rpc('auction_close', { p_room_id: roomId, p_message: message })
    if (error) {
      toast('Could not close the auction: ' + error.message, 'error')
      return
    }
    await fetchAuctionState(roomId)
  }

  async function hostHammer(action: 'sold' | 'pass') {
    if (!roomId || (!currentUser?.is_admin && !canUseHostControls)) return
    setHostFilterMessage('')
    const { error } = await supabase.rpc('auction_hammer_advance', {
      p_room_id: roomId,
      p_action: action,
    })
    if (error) {
      toast(error.message, 'error')
      return
    }
    if (action === 'sold') notifyAuction(roomId, 'sold')
    notifyAuction(roomId, 'lot')
    await Promise.all([fetchAuctionState(roomId), fetchRoomUsers(roomId), fetchAllPlayers(roomId)])
  }

  async function hostUndoLastSale() {
    if (!roomId || (!currentUser?.is_admin && !canUseHostControls)) return
    if (
      !(await confirm({
        title: 'Undo the last sale?',
        body: 'The buyer gets the money and the slot back, and that lot reopens (paused) at the price it sold for. Bids on the current lot are discarded.',
        confirmLabel: 'Undo sale',
        danger: true,
      }))
    )
      return
    const { error } = await supabase.rpc('auction_undo_last_sale', { p_room_id: roomId })
    if (error) {
      toast(error.message, 'error')
      return
    }
    await Promise.all([fetchAuctionState(roomId), fetchRoomUsers(roomId), fetchAllPlayers(roomId)])
  }

  async function toggleReady() {
    if (!roomId || !currentUser || auctionState?.is_active) return
    const next = !currentUser.ready_to_start
    // Direct update avoids PostgREST RPC signature / schema-cache issues with set_my_ready_state.
    const { data, error } = await supabase
      .from('room_users')
      .update({ ready_to_start: next })
      .eq('id', currentUser.id)
      .eq('room_id', roomId)
      .select('id')
      .maybeSingle()

    if (error) {
      toast('Could not update your ready state: ' + error.message, 'error')
      return
    }
    if (!data) {
      toast('Your ready state did not save. Try again.', 'error')
      return
    }
    setCurrentUser(mergeRoomUserRow({ ...currentUser, ready_to_start: next }))
  }

  async function handleRestartAuction() {
    if (!roomId || (!currentUser?.is_admin && !canUseHostControls)) return
    const ok = await confirm({
      title: 'Reset the whole auction?',
      body: (
        <ul className="list-disc space-y-1 pl-5">
          <li>Stops the live auction</li>
          <li>Every player goes back to unsold</li>
          <li>Clears squads, spends and bid history</li>
          <li>Everyone stays in the room, ready to start again</li>
        </ul>
      ),
      confirmLabel: 'Reset auction',
      danger: true,
    })
    if (!ok) return

    const { error } = await supabase.rpc('restart_room_auction', { p_room_id: roomId })
    if (error) {
      toast('Could not reset: ' + error.message, 'error')
      return
    }

    consensusAutoStartRef.current = false
    await Promise.all([
      fetchAuctionState(roomId),
      fetchRoomUsers(roomId),
      fetchAllPlayers(roomId),
    ])
  }

  async function placeBid(amount: number) {
    if (!currentUser || !auctionState || !currentPlayer || !roomId) return

    setBidMessage('')

    const legalIncrement = nextBidIncrement(auctionState.current_bid, slabs)
    if (amount !== legalIncrement) {
      setBidMessage('Bid must be the next slab step')
      setTimeout(() => setBidMessage(''), 3000)
      return
    }

    if (currentUser.squad_count >= maxSquadSize) {
      setBidMessage(`Squad full (${maxSquadSize} players max)!`)
      return
    }

    const newBid = auctionState.current_bid + amount
    const purse = purseLock({
      budget: currentUser.budget,
      spent: currentUser.spent,
      squadCount: currentUser.squad_count,
      minSquadSize,
      maxSquadSize,
      otherUnsoldBasePrices: allPlayers
        .filter((p) => p.status === 'UNSOLD' && p.id !== currentPlayer.id)
        .map((p) => p.base_price),
    })
    if (newBid > purse.remaining) {
      setBidMessage('Insufficient funds!')
      return
    }
    if (newBid > purse.freeToSpend) {
      setBidMessage('That bid would leave too little for your open slots')
      setTimeout(() => setBidMessage(''), 3000)
      return
    }

    if (auctionState.top_bidder_id === currentUser.id) {
      setBidMessage('You already hold the highest bid!')
      return
    }

    const { error } = await supabase.rpc('place_auction_bid', {
      p_room_id: roomId,
      p_increment: amount,
    })

    if (error) {
      setBidMessage(error.message || 'Bidding error')
      setTimeout(() => setBidMessage(''), 3000)
      return
    }

    setBidMessage('Bid placed!')
    setTimeout(() => setBidMessage(''), 2000)
    notifyAuction(roomId, 'bid')
    await fetchAuctionState(roomId)
  }

  function purseLine(purse: { freeToSpend: number; slotsLeft: number; atCap: boolean }) {
    const free = formatMoney(Math.max(0, purse.freeToSpend))
    if (purse.atCap) return `${free} free to spend, squad full`
    if (purse.slotsLeft === 0) return `${free} free to spend, minimum filled`
    return `${free} free to spend, ${purse.slotsLeft} to minimum`
  }

  function getTopBidderName() {
    if (!auctionState?.top_bidder_id) return 'No Bids'
    const bidder = allUsers.find(u => u.id === auctionState.top_bidder_id)
    return bidder?.display_name || 'Unknown'
  }

  const fetchRoomUsersRef = useRef(fetchRoomUsers)
  fetchRoomUsersRef.current = fetchRoomUsers
  const fetchAuctionStateRef = useRef(fetchAuctionState)
  fetchAuctionStateRef.current = fetchAuctionState
  const fetchAllPlayersRef = useRef(fetchAllPlayers)
  fetchAllPlayersRef.current = fetchAllPlayers
  const fetchBidHistoryRef = useRef(fetchBidHistory)
  fetchBidHistoryRef.current = fetchBidHistory
  const applyAuctionStateRef = useRef(applyAuctionState)
  applyAuctionStateRef.current = applyAuctionState
  // during a bidding war the history refreshes once things settle for a moment, not on every bid
  const historyTimerRef = useRef<number | undefined>(undefined)
  const fetchSquadSizesRef = useRef(fetchSquadSizes)
  fetchSquadSizesRef.current = fetchSquadSizes

  /** Refetch everything the room shows. Used after a reconnect or when the tab wakes. */
  function resyncAll() {
    if (!roomId) return
    void fetchAuctionStateRef.current(roomId)
    void fetchRoomUsersRef.current(roomId)
    void fetchAllPlayersRef.current(roomId)
    void fetchSquadSizesRef.current(roomId)
  }
  const resyncRef = useRef(resyncAll)
  resyncRef.current = resyncAll

  const consensusKey = useMemo(() => {
    const sig = allUsers
      .map((u) => `${u.id}:${u.ready_to_start ? 1 : 0}`)
      .sort()
      .join('|')
    return `${allUsers.length}::${sig}::${auctionState?.is_active ? '1' : '0'}`
  }, [allUsers, auctionState?.is_active])

  const consensusAutoStartRef = useRef(false)
  const loadedLotRef = useRef<string | null>(null)
  const lastLotKeyRef = useRef<string | null>(null)

  /** Realtime plus safety-net polling for this room (see hooks/useRoomSync). */
  const connection = useRoomSync(supabase, roomId, Boolean(roomId) && !loading, {
    onAuctionState: (row) => {
      if (!roomId) return
      // the update carries the whole row: use it (a partial one means fetch)
      if (row && 'room_id' in row && 'current_bid' in row) void applyAuctionStateRef.current(row as unknown as AuctionState)
      else void fetchAuctionStateRef.current(roomId)
      // The player list only changes when the lot moves on (sale, pass, start, end, undo),
      // not on every bid or pause, so skip the heavy refetch otherwise.
      const lotKey = `${row?.is_active}:${row?.current_player_id}`
      if (lotKey !== lastLotKeyRef.current) {
        lastLotKeyRef.current = lotKey
        void fetchAllPlayersRef.current(roomId)
      }
      // Bid history is per lot and small, refresh on every bid
      const lot = row?.current_player_id
      if (lot) {
        window.clearTimeout(historyTimerRef.current)
        historyTimerRef.current = window.setTimeout(() => void fetchBidHistoryRef.current(lot), 350)
      }
    },
    onRoomUsers: () => roomId && void fetchRoomUsersRef.current(roomId),
    onRoom: () => roomId && void fetchSquadSizesRef.current(roomId),
    onRoomPlayers: () => roomId && void fetchAllPlayersRef.current(roomId),
    resync: () => resyncRef.current(),
    pollState: () => roomId && void fetchAuctionStateRef.current(roomId),
    pollData: () => {
      if (!roomId) return
      void fetchRoomUsersRef.current(roomId)
      void fetchAllPlayersRef.current(roomId)
      void fetchSquadSizesRef.current(roomId)
    },
  })

  useEffect(() => {
    if (loading || !roomId || !auctionState) return
    if (auctionState.is_active) {
      consensusAutoStartRef.current = false
      return
    }
    const n = allUsers.length
    if (n < MIN_PLAYERS_FOR_AUCTION || n > MAX_PLAYERS_IN_ROOM) return
    const need = readyVotesNeededToStart(n)
    const readyCount = allUsers.filter((u) => u.ready_to_start).length
    if (readyCount < need) return
    if (consensusAutoStartRef.current) return
    consensusAutoStartRef.current = true
    void (async () => {
      try {
        const { data: row } = await supabase
          .from('live_auction_state')
          .select('is_active')
          .eq('room_id', roomId)
          .maybeSingle()
        if (row?.is_active) return
        const started = await startAuction()
        if (!started) consensusAutoStartRef.current = false
      } catch (e) {
        console.error(e)
        consensusAutoStartRef.current = false
      }
    })()
    // eslint-disable-next-line react-hooks/exhaustive-deps -- consensus snapshot in consensusKey; startAuction stable for this room
  }, [loading, roomId, consensusKey, auctionState?.is_active])

  useEffect(() => {
    void initRoom()
    // eslint-disable-next-line react-hooks/exhaustive-deps -- mount-only room bootstrap
  }, [])


  /** Recompute upcoming lots whenever player list or auction lot changes. */
  useEffect(() => {
    computeUpcomingLots(
      allPlayers,
      auctionState?.current_player_id ?? null,
      roomSort,
      hostTypes,
      hostMinBase,
      hostMaxBase
    )
  }, [allPlayers, auctionState?.current_player_id, roomSort, hostTypes, hostMinBase, hostMaxBase])


  /**
   * Any change of auction phase (start, reset, pause, end, new lot) refetches the
   * people and players straight away, so every screen follows the state, not just
   * the one that pressed the button.
   */
  useEffect(() => {
    if (!roomId || loading) return
    void fetchRoomUsersRef.current(roomId)
    void fetchAllPlayersRef.current(roomId)
  }, [roomId, loading, auctionState?.is_active, auctionState?.is_paused, auctionState?.current_player_id])

  /** Tell the database we are here; it pauses the auction if someone else has dropped. */
  useHeartbeat({
    active: Boolean(roomId && auctionState?.is_active),
    beat: async () => {
      if (!roomId) return null
      const { data } = await supabase.rpc('auction_heartbeat', { p_room_id: roomId })
      return typeof data === 'string' ? data : null
    },
    onPaused: () => {
      if (roomId) void fetchAuctionState(roomId)
    },
  })

  const BID_TIMEOUT_SECONDS = bidTimerSeconds

  /** Counts down from BID_TIMEOUT_SECONDS after the last bid. Freezes when paused. */
  const countdown = useCountdown({
    active: Boolean(auctionState?.is_active),
    paused: Boolean(auctionState?.is_paused),
    lastBidTime: auctionState?.last_bid_time ?? null,
    seconds: BID_TIMEOUT_SECONDS,
  })

  /** With auto-sell on, ask the database to sell once the timer has run out. */
  useAutoSell({
    enabled: autoHammer && Boolean(roomId),
    expired: countdown === 0,
    active: Boolean(auctionState?.is_active),
    paused: Boolean(auctionState?.is_paused),
    hasTopBidder: Boolean(auctionState?.top_bidder_id),
    finalize: async () => {
      if (!roomId) return
      const { data } = await supabase.rpc('auction_finalize_expired', { p_room_id: roomId })
      if (data) notifyAuction(roomId, 'lot')
      if (data === 'sold') {
        notifyAuction(roomId, 'sold')
        await Promise.all([fetchAuctionState(roomId), fetchRoomUsers(roomId), fetchAllPlayers(roomId)])
      }
    },
  })

  /** The auctioneer's call as the timer runs out, with an optional sound. */
  const call = goingCall(
    countdown,
    BID_TIMEOUT_SECONDS,
    Boolean(auctionState?.top_bidder_id) && !auctionState?.is_paused
  )
  const callLabel = goingCallLabel(call)
  const sound = useCallSound(call)

  const showHostTools = Boolean(currentUser?.is_admin || canUseHostControls)

  const myPurse = useMemo(() => {
    if (!currentUser) return null
    return purseLock({
      budget: currentUser.budget,
      spent: currentUser.spent,
      squadCount: currentUser.squad_count,
      minSquadSize,
      maxSquadSize,
      otherUnsoldBasePrices: allPlayers
        .filter((p) => p.status === 'UNSOLD' && p.id !== auctionState?.current_player_id)
        .map((p) => p.base_price),
    })
  }, [currentUser, allPlayers, auctionState?.current_player_id, minSquadSize, maxSquadSize])

  const squadBoards = useMemo(() => buildSquadBoards(allUsers, allPlayers), [allUsers, allPlayers])

  const bidBtn =
    auctionState?.is_active && currentPlayer && currentUser
      ? bidButtonState({
          currentBid: auctionState.current_bid,
          holdsBid: auctionState.top_bidder_id === currentUser.id,
          paused: auctionState.is_paused,
          offline: connection === 'offline',
          atCap: Boolean(myPurse?.atCap),
          remaining: myPurse?.remaining ?? 0,
          freeToSpend: myPurse?.freeToSpend ?? 0,
          slabs,
        })
      : null
  const showMiniBar = activeTab !== 'auction' && Boolean(bidBtn && auctionState?.is_active && currentPlayer)

  // Wishlist: players you starred. The room tells you when one is up next or on the block.
  const [wish, setWish] = useState<Set<string>>(() => new Set())
  useEffect(() => {
    if (!roomId) return
    let live = true
    void supabase
      .from('auction_wishlist')
      .select('room_player_id')
      .eq('room_id', roomId)
      .then(({ data }) => {
        if (live && data) setWish(new Set(data.map((r) => r.room_player_id as string)))
      })
    return () => {
      live = false
    }
  }, [supabase, roomId])
  async function toggleWish(id: string) {
    if (!roomId) return
    const had = wish.has(id)
    const flip = (on: boolean) =>
      setWish((w) => {
        const next = new Set(w)
        if (on) next.add(id)
        else next.delete(id)
        return next
      })
    flip(!had)
    const { error } = had
      ? await supabase.from('auction_wishlist').delete().eq('room_player_id', id)
      : await supabase.from('auction_wishlist').insert({ room_id: roomId, room_player_id: id })
    if (error) {
      flip(had)
      toast('Your list didn’t save. Try again.', 'error')
    }
  }
  const nextLot = upcomingLots[0] ?? null
  const wishToldRef = useRef(new Set<string>())
  useEffect(() => {
    const tell = (key: string, text: string) => {
      if (wishToldRef.current.has(key)) return
      wishToldRef.current.add(key)
      toast(text, 'info')
      buzz([80, 60, 80])
    }
    if (currentPlayer && auctionState?.is_active && wish.has(currentPlayer.id)) tell('now:' + currentPlayer.id, `★ ${currentPlayer.player_name} is on the block now`)
    else if (nextLot && wish.has(nextLot.id)) tell('next:' + nextLot.id, `★ ${nextLot.player_name} from your list is up next`)
  }, [currentPlayer, nextLot, wish, auctionState?.is_active, toast])

  // Auto-bid: "bid for me up to X" on this lot, a step at a time, while this room is open.
  const [autoBid, setAutoBid] = useState<AutoBid | null>(null)
  const lotId = auctionState?.is_active ? (auctionState.current_player_id ?? null) : null
  const autoAction = autoBidAction({ auto: autoBid, lotId, button: bidBtn, countdown })
  const autoOn = autoBid != null && (autoAction === 'bid' || autoAction === 'wait')
  const autoLimits = useMemo(
    () => (auctionState && myPurse ? autoBidLimits(auctionState.current_bid, myPurse.freeToSpend, slabs) : []),
    [auctionState, myPurse, slabs]
  )
  const placeBidRef = useRef(placeBid)
  useEffect(() => {
    placeBidRef.current = placeBid
  })
  const autoNextPrice = bidBtn?.nextPrice ?? null
  const autoRaise = bidBtn?.raise ?? null
  const autoEndedRef = useRef<string | null>(null)
  useEffect(() => {
    if (!autoBid) return
    if (autoAction === 'limit' || autoAction === 'cannot') {
      // say why it stopped, once per lot
      const key = `${autoBid.lotId}:${autoBid.max}`
      if (autoEndedRef.current === key) return
      autoEndedRef.current = key
      toast(
        autoAction === 'limit'
          ? `Auto-bid stopped: the next bid is above your ${formatMoney(autoBid.max)} limit.`
          : 'Auto-bid stopped: you can’t bid any more on this player.',
        'info'
      )
      return
    }
    if (autoAction !== 'bid' || autoRaise == null) return
    // a short, human pause before answering a rival's bid
    const t = window.setTimeout(() => void placeBidRef.current(autoRaise), 700)
    return () => window.clearTimeout(t)
  }, [autoBid, autoAction, autoNextPrice, autoRaise, toast])

  const cueSound = sound.cue
  // A new bid: a blip when it is someone else's, a buzz and a falling tone when it takes the lead from you.
  const heldByMeRef = useRef(false)
  const lastTopRef = useRef<string | null | undefined>(undefined)
  /** Lots I led at some point this session: if one is sold to me, that is a win to celebrate. */
  const ledLotsRef = useRef<Set<string>>(new Set())
  useEffect(() => {
    const top = auctionState?.top_bidder_id ?? null
    const holdsNow = Boolean(currentUser && top === currentUser.id)
    if (holdsNow && auctionState?.current_player_id) ledLotsRef.current.add(auctionState.current_player_id)
    const changed = lastTopRef.current !== undefined && top !== lastTopRef.current
    if (changed && top && !holdsNow) {
      if (heldByMeRef.current) {
        buzz(200)
        cueSound('outbid')
      } else cueSound('bid')
    }
    heldByMeRef.current = holdsNow
    lastTopRef.current = top
  }, [auctionState?.top_bidder_id, auctionState?.current_player_id, currentUser, cueSound])

  // The last three seconds of a lot with a bid on it tick.
  const tickedRef = useRef<number | null>(null)
  useEffect(() => {
    const live = Boolean(auctionState?.top_bidder_id) && !auctionState?.is_paused
    if (live && countdown != null && countdown >= 1 && countdown <= 3 && tickedRef.current !== countdown) cueSound('tick')
    tickedRef.current = countdown
  }, [countdown, auctionState?.top_bidder_id, auctionState?.is_paused, cueSound])

  // A lot I led is now mine: fanfare, buzz and a toast, once per lot.
  const celebratedRef = useRef<Set<string>>(new Set())
  useEffect(() => {
    if (!currentUser) return
    for (const id of ledLotsRef.current) {
      if (celebratedRef.current.has(id)) continue
      const lot = allPlayers.find((p) => p.id === id)
      if (lot?.status === 'SOLD' && lot.sold_to_user_id === currentUser.id) {
        celebratedRef.current.add(id)
        cueSound('won')
        buzz([60, 40, 60, 40, 180])
        toast(`${lot.player_name} is yours for ${formatMoney(lot.sold_price ?? 0)}`, 'success')
      }
    }
  }, [allPlayers, currentUser, cueSound, toast])

  const insights = useMemo(
    () => computeInsights({ users: allUsers, players: allPlayers, minSquad: minSquadSize, maxSquad: maxSquadSize }),
    [allUsers, allPlayers, minSquadSize, maxSquadSize]
  )
  const strip = rivalsStrip(insights, currentUser?.id)

  if (loading) {
    return (
      <div className="py-20 flex items-center justify-center">
        <div className="w-full max-w-md space-y-3 p-4"><Skeleton className="h-10 w-1/2" /><Skeleton className="h-40" /><Skeleton className="h-24" /></div>
      </div>
    )
  }

  return (
    <div className={showMiniBar ? 'pb-28' : ''}>
      <ConnectionBanner state={connection} />
      {(() => {
        const lot = sheetLotId ? allPlayers.find((p) => p.id === sheetLotId) ?? null : null
        const live = Boolean(lot && auctionState?.is_active && auctionState.current_player_id === lot.id)
        const facts: [string, string][] = []
        if (lot) {
          facts.push(['Base price', formatMoney(lot.base_price)])
          if (live) facts.push(['On the block now', auctionState?.top_bidder_id ? `${formatMoney(auctionState.current_bid)} by ${getTopBidderName()}` : 'No bids yet'])
          else if (lot.status === 'SOLD') facts.push(['Sold', `${formatMoney(lot.sold_price ?? 0)}${lot.sold_to ? ` to ${lot.sold_to}` : ''}`])
          else facts.push(['Status', 'Unsold'])
          const mark = playerStatus.marks.get(lot.id)
          if (mark) facts.push(['Availability', `${mark.status === 'out' ? 'Out' : mark.status === 'injured' ? 'Injured' : 'Doubtful'}${mark.note ? `: ${mark.note}` : ''}`])
        }
        return (
          <PlayerSheet
            player={lot && { key: lot.id, name: lot.player_name, image: lot.image_url, team: lot.team ?? null, role: lot.player_type }}
            facts={facts}
            load={lot ? async () => parsePlayerForm((await supabase.rpc('auction_player_form', { p_room_player_id: lot.id })).data) : undefined}
            actions={
              lot && (lot.status !== 'SOLD' || showHostTools) ? (
                <div className="space-y-2">
                {showHostTools && <StatusPicker key={lot.id} mark={playerStatus.marks.get(lot.id)} onSet={(s, note) => playerStatus.set(lot.id, s, note)} />}
                {lot.status !== 'SOLD' && <button
                  type="button"
                  onClick={() => toggleWish(lot.id)}
                  aria-pressed={wish.has(lot.id)}
                  className="w-full rounded-xl border border-amber-300/40 px-4 py-2.5 text-sm font-bold uppercase tracking-wider text-amber-200 hover:bg-amber-300/10"
                >
                  {wish.has(lot.id) ? '★ On your list (remove)' : '☆ Add to your list'}
                </button>}
                </div>
              ) : undefined
            }
            compare={{
              candidates: allPlayers.map((p) => ({ key: p.id, name: p.player_name, image: p.image_url, team: p.team ?? null, role: p.player_type })),
              load: async (key) => parsePlayerForm((await supabase.rpc('auction_player_form', { p_room_player_id: key })).data),
            }}
            onClose={() => setSheetLotId(null)}
          />
        )
      })()}
      <div className="mb-6">
        <div className="bg-slate-900 border border-white/10 rounded-2xl p-4">
          <div className="flex flex-col gap-3">
            <div className="flex justify-between items-center flex-wrap gap-4">
              <div>
                <h1 className="text-2xl font-bold text-white">
                  {eventName ? `${eventName} Auction` : 'Auction Room'}
                  {hasFantasy && (
                    <Link href={`/leaderboard/auction/${roomId}`} className={`ml-3 align-middle ${linkButtonClass}`}>
                      Fantasy leaderboard
                    </Link>
                  )}
                </h1>
                <p className="text-slate-300 text-sm flex flex-wrap items-center gap-2">
                  <span>
                    {allUsers.length} Players • Squad {minSquadSize}–{maxSquadSize} • {bidTimerSeconds}s timer • {currentUser?.display_name}
                  </span>
                  {(currentUser?.is_admin || canUseHostControls) && (
                    <span className="text-[10px] uppercase tracking-wider px-2 py-0.5 rounded bg-amber-500/20 text-amber-200 border border-amber-500/40">
                      Host
                    </span>
                  )}
                </p>
              </div>
              <div className="flex gap-3 items-center flex-wrap justify-end">
                <div className="text-right">
                  <div className="text-xs text-slate-400">Your Budget</div>
                  <div className="text-xl font-bold text-green-400">
                    {formatMoney(myPurse?.remaining || 0)}
                  </div>
                  {myPurse && (
                    <div className="text-[11px] text-slate-300">
                      {purseLine(myPurse)}
                    </div>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => router.push('/dashboard')}
                  className="px-4 py-2 bg-red-500/20 text-red-400 border border-red-500/50 rounded-xl hover:bg-red-500 hover:text-white transition"
                >
                  Leave
                </button>
              </div>
            </div>
            {(currentUser?.is_admin || canUseHostControls) && (
              <div className="flex flex-col gap-3 pt-2 border-t border-white/10">
                <div className="flex flex-wrap items-end gap-3">
                  <label className="text-xs text-slate-300">
                    Minimum squad
                    <input
                      type="number"
                      min={1}
                      max={30}
                      value={hostMinSquad}
                      disabled={auctionState?.is_active}
                      onChange={(e) => setHostMinSquad(e.target.value)}
                      className="mt-1 block w-24 rounded-lg bg-slate-800 border border-slate-600 px-3 py-2 text-white text-sm disabled:opacity-50"
                    />
                  </label>
                  <label className="text-xs text-slate-300">
                    Maximum squad
                    <input
                      type="number"
                      min={1}
                      max={30}
                      value={hostMaxSquad}
                      disabled={auctionState?.is_active}
                      onChange={(e) => setHostMaxSquad(e.target.value)}
                      className="mt-1 block w-24 rounded-lg bg-slate-800 border border-slate-600 px-3 py-2 text-white text-sm disabled:opacity-50"
                    />
                  </label>
                  <button
                    type="button"
                    onClick={() => void saveSquadSizes()}
                    disabled={auctionState?.is_active}
                    className="px-4 py-2 bg-slate-700 hover:bg-slate-600 text-white border border-slate-500 rounded-xl text-sm font-semibold disabled:opacity-40 disabled:cursor-not-allowed"
                  >
                    Save squad size
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleRestartAuction()}
                    className="px-4 py-2 bg-amber-950/60 text-amber-100 border border-amber-500/70 rounded-xl hover:bg-amber-900/80 transition text-sm font-semibold"
                  >
                    Reset auction
                  </button>
                  <button
                    type="button"
                    onClick={() => void hostDeleteRoom()}
                    className="px-4 py-2 bg-red-950/60 text-red-200 border border-red-500/60 rounded-xl hover:bg-red-900/70 transition text-sm font-semibold"
                  >
                    Delete room
                  </button>
                </div>
                <p className="text-xs text-slate-400 max-w-3xl whitespace-pre-wrap">
                  The purse stays locked until a team reaches the minimum. Players above that, up to the maximum, do not reserve money. Squad size can be changed before the auction starts.
                  {squadSizeMessage ? ` ${squadSizeMessage}` : ''}
                </p>
                <HostManager
                  users={allUsers}
                  ownerUserId={ownerUserId}
                  onToggleCohost={(u, on) => void hostSetCohost(u, on)}
                  onTransfer={(u) => void hostTransfer(u)}
                  onRemove={auctionState?.is_active ? undefined : (u) => void hostRemoveMember(u)}
                  myUserId={currentUser?.user_id}
                />
              </div>
            )}
          </div>
        </div>
      </div>

      {rejoinedActive && (
        <div className="mb-4">
          <div className="flex items-center gap-3 px-5 py-3 rounded-xl bg-blue-500/20 border border-blue-400/40 text-blue-200 text-sm font-medium">
            <span>🔄</span>
            <span>You rejoined an active auction — bidding is live. Check the current lot above.</span>
          </div>
        </div>
      )}

      <div className="mb-6 flex gap-2 overflow-x-auto pb-1" role="navigation" aria-label="Room sections">
        {(['auction', 'squad', 'leaderboard', 'players', 'insights', 'chat'] as const).map(tab => (
          <button
            key={tab}
            onClick={() => setActiveTab(tab)}
            aria-current={activeTab === tab ? 'page' : undefined}
            className={`px-4 sm:px-6 py-2 rounded-full font-medium whitespace-nowrap shrink-0 transition ${
              activeTab === tab
                ? 'bg-yellow-500 text-slate-900'
                : 'backdrop-blur-xl bg-white/10 text-white hover:bg-white/20'
            }`}
          >
            {tab === 'auction' && 'Live Auction'}
            {tab === 'squad' && `My Squad (${currentUser?.squad_count || 0})`}
            {tab === 'leaderboard' && 'Leaderboard'}
            {tab === 'players' && 'All Players'}
            {tab === 'insights' && 'Insights'}
            {tab === 'chat' && (chatUnread > 0 && activeTab !== 'chat' ? `Chat (${chatUnread} new)` : 'Chat')}
          </button>
        ))}
      </div>

      {auctionState?.is_active && auctionState.is_paused && (
        <PauseBanner
          reason={auctionState.pause_reason}
          message={auctionState.pause_message}
          isHost={showHostTools}
          onResume={() => void hostPauseResume(false)}
        />
      )}

      {showCloseDialog && (
        <CloseAuctionDialog onCancel={() => setShowCloseDialog(false)} onConfirm={(m) => void hostClose(m)} />
      )}

      <div>
        {activeTab === 'auction' && (
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            {showHostTools && (
              <div className="lg:col-span-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-500/35 bg-amber-950/35 px-4 py-3">
                <p className="text-xs text-amber-100/90 max-w-2xl">
                  <strong className="text-amber-200">Host:</strong> full reset is also under the top header.
                  Use <strong>Reset auction</strong> to stop the live round, unsell all lots, clear squads and bid
                  history for this room.
                </p>
                <button
                  type="button"
                  onClick={() => void handleRestartAuction()}
                  className="shrink-0 px-4 py-2 bg-amber-950/60 text-amber-100 border border-amber-500/70 rounded-xl hover:bg-amber-900/80 transition text-sm font-semibold"
                >
                  Reset auction
                </button>
              </div>
            )}
            <div className="lg:col-span-2 bg-slate-900 border border-white/10 rounded-2xl p-4 sm:p-8">
              {!auctionState?.is_active && allPlayers.some(p => p.status === 'SOLD') && (
                <div className="py-4 px-1">
                  <ResultsPanel insights={insights} money={formatMoney} myUserId={currentUser?.id} />
                  <div className="text-center mt-6">
                  {showHostTools && (
                    <button
                      type="button"
                      onClick={() => void handleRestartAuction()}
                      className="px-8 py-3 bg-amber-600 hover:bg-amber-500 text-slate-900 font-bold rounded-xl transition"
                    >
                      Reset & run again
                    </button>
                  )}
                  {showHostTools && (
                    <button
                      type="button"
                      onClick={() => void hostUndoLastSale()}
                      className="ml-3 px-6 py-3 bg-slate-800 hover:bg-slate-700 text-amber-200 font-semibold rounded-xl border border-amber-500/40 transition"
                    >
                      ↩ Undo last sale
                    </button>
                  )}
                  </div>
                </div>
              )}

              {!auctionState?.is_active && !allPlayers.some(p => p.status === 'SOLD') && (
                <div className="text-center py-10 px-2">
                  <div className="text-6xl mb-4">⏳</div>
                  <h2 className="text-3xl font-bold text-white mb-3">Waiting to Start</h2>
                  <p className="text-slate-300 mb-2 max-w-xl mx-auto">
                    At least <strong className="text-yellow-200">{MIN_PLAYERS_FOR_AUCTION}</strong> players
                    and at most <strong className="text-yellow-200">{MAX_PLAYERS_IN_ROOM}</strong> in the room.
                    With exactly three players, <strong className="text-yellow-200">everyone</strong> must tap
                    Ready. With more than three, a <strong className="text-yellow-200">strict majority</strong>{' '}
                    of players must be ready to start.
                  </p>
                  <p className="text-slate-400 text-sm mb-6 max-w-lg mx-auto">
                    {allUsers.length > MAX_PLAYERS_IN_ROOM
                      ? `This room has more than ${MAX_PLAYERS_IN_ROOM} players.`
                      : allUsers.length < MIN_PLAYERS_FOR_AUCTION
                        ? `Waiting for more players (${allUsers.length} / ${MIN_PLAYERS_FOR_AUCTION} minimum). You can still mark yourself ready.`
                        : (() => {
                            const n = allUsers.length
                            const r = allUsers.filter((u) => u.ready_to_start).length
                            const need = readyVotesNeededToStart(n)
                            return `${r} of ${n} ready (${need} needed to start${n === MIN_PLAYERS_FOR_AUCTION ? ', all players' : ', strict majority'}).`
                          })()}
                  </p>

                  {invite && allUsers.length < MAX_PLAYERS_IN_ROOM && (
                    <button
                      type="button"
                      onClick={() =>
                        void shareOrCopy(inviteText(window.location.origin, 'auction room', invite.code, invite.key)).then((r) => {
                          if (r === 'copied') toast('Invite copied: paste it to your friends', 'success')
                          else if (r === 'failed') toast('Could not share. Send the room ID and key by hand.', 'error')
                        })
                      }
                      className="mb-8 rounded-xl border-2 border-emerald-500/60 px-6 py-3 font-semibold text-emerald-200 hover:bg-emerald-500/10"
                    >
                      Invite friends
                    </button>
                  )}

                  {showHostTools && (
                    <HostChecklist
                      members={allUsers.length}
                      minPlayers={MIN_PLAYERS_FOR_AUCTION}
                      ready={allUsers.filter((u) => u.ready_to_start).length}
                      readyNeeded={readyVotesNeededToStart(allUsers.length)}
                      hasCohost={allUsers.some((u) => u.is_admin && u.user_id !== ownerUserId)}
                      squadMin={minSquadSize}
                      squadMax={maxSquadSize}
                    />
                  )}

                  {showHostTools && (
                    <div className="max-w-2xl mx-auto mb-8 rounded-2xl border border-amber-500/40 bg-slate-900/60 p-5 text-left">
                      <h3 className="text-amber-200 font-bold text-sm uppercase tracking-wide mb-3">
                        Lot order & filters (host)
                      </h3>
                      <p className="text-xs text-slate-400 mb-4">
                        Only players matching the filters are offered, in the sort order. Leave types empty for
                        everyone. Base prices are in <strong className="text-slate-300">rupees</strong> (same as
                        the database).
                      </p>
                      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                        <div>
                          <label className="block text-xs text-slate-400 mb-1">Sort unsold lots by</label>
                          <select
                            value={hostSort}
                            onChange={(e) => setHostSort(e.target.value as AuctionSortMode)}
                            className="w-full rounded-lg bg-slate-800 border border-slate-600 px-3 py-2 text-white text-sm"
                          >
                            <option value="created_asc">Original list order</option>
                            <option value="base_price_asc">Base price — low to high</option>
                            <option value="base_price_desc">Base price — high to low</option>
                            <option value="sets">By sets — Marquee, Batters, All-rounders, Keepers, Bowlers, Emerging</option>
                          </select>
                        </div>
                        <div>
                          <span className="block text-xs text-slate-400 mb-2">Player types (optional)</span>
                          <div className="flex flex-wrap gap-2">
                            {FILTER_PLAYER_TYPES.map((t) => (
                              <button
                                key={t}
                                type="button"
                                onClick={() => toggleHostPlayerType(t)}
                                className={`px-2.5 py-1 rounded-lg text-xs font-medium border transition ${
                                  hostTypes.includes(t)
                                    ? 'bg-amber-500/30 border-amber-400 text-amber-100'
                                    : 'bg-slate-800 border-slate-600 text-slate-400 hover:border-slate-500'
                                }`}
                              >
                                {t}
                              </button>
                            ))}
                          </div>
                          <p className="text-[10px] text-slate-500 mt-1">None selected = all types</p>
                        </div>
                        <div>
                          <label className="block text-xs text-slate-400 mb-1">Min base price (₹)</label>
                          <input
                            type="text"
                            inputMode="numeric"
                            value={hostMinBase}
                            onChange={(e) => setHostMinBase(e.target.value)}
                            placeholder="e.g. 2000000"
                            className="w-full rounded-lg bg-slate-800 border border-slate-600 px-3 py-2 text-white text-sm placeholder:text-slate-600"
                          />
                        </div>
                        <div>
                          <label className="block text-xs text-slate-400 mb-1">Max base price (₹)</label>
                          <input
                            type="text"
                            inputMode="numeric"
                            value={hostMaxBase}
                            onChange={(e) => setHostMaxBase(e.target.value)}
                            placeholder="optional cap"
                            className="w-full rounded-lg bg-slate-800 border border-slate-600 px-3 py-2 text-white text-sm placeholder:text-slate-600"
                          />
                        </div>
                      </div>
                      <div className="mt-4 flex flex-wrap items-center gap-3">
                        <button
                          type="button"
                          onClick={() => void saveHostAuctionFilters()}
                          className="px-4 py-2 rounded-xl bg-amber-600 hover:bg-amber-500 text-slate-900 text-sm font-bold"
                        >
                          Save filters
                        </button>
                        {hostFilterMessage ? (
                          <span className="text-xs text-amber-200/90">{hostFilterMessage}</span>
                        ) : null}
                      </div>
                    </div>
                  )}

                  <div className="max-w-md mx-auto text-left mb-8 space-y-2">
                    {allUsers.map((u) => (
                      <div
                        key={u.id}
                        className="flex justify-between items-center bg-slate-800/60 border border-slate-600 rounded-xl px-4 py-2.5"
                      >
                        <span className="text-white font-medium truncate pr-2">{u.display_name}</span>
                        <span className={u.ready_to_start ? 'text-green-400 shrink-0 font-semibold' : 'text-slate-500 shrink-0'}>
                          {u.ready_to_start ? 'Ready' : 'Not ready'}
                        </span>
                      </div>
                    ))}
                  </div>

                  {allUsers.length <= MAX_PLAYERS_IN_ROOM && (
                    <button
                      type="button"
                      onClick={() => void toggleReady()}
                      disabled={allUsers.length > MAX_PLAYERS_IN_ROOM}
                      className="px-8 py-4 bg-amber-400 text-slate-950 font-display text-base font-bold uppercase tracking-wider rounded-xl hover:bg-amber-300 transition shadow-lg disabled:opacity-40 disabled:cursor-not-allowed"
                    >
                      {currentUser?.ready_to_start ? 'Cancel ready' : 'I am ready'}
                    </button>
                  )}

                  {showHostTools &&
                    allUsers.length >= MIN_PLAYERS_FOR_AUCTION &&
                    allUsers.length <= MAX_PLAYERS_IN_ROOM &&
                    allUsers.filter((u) => u.ready_to_start).length >= readyVotesNeededToStart(allUsers.length) && (
                      <div className="mt-4">
                        <button
                          type="button"
                          onClick={async () => {
                            if (await startAuction()) {
                              await Promise.all([
                                fetchAuctionState(roomId ?? undefined),
                                fetchAllPlayers(roomId ?? undefined),
                              ])
                            }
                          }}
                          className="px-8 py-4 bg-green-600 hover:bg-green-500 text-white font-bold rounded-xl transition shadow-lg"
                        >
                          Start auction now
                        </button>
                        <p className="text-xs text-slate-400 mt-2">
                          Everyone needed is ready. It normally starts by itself; use this if it has not.
                        </p>
                      </div>
                    )}
                </div>
              )}

              {auctionState?.is_active && currentPlayer && (
                <div>
                  <div className="flex flex-wrap justify-between items-start gap-4 mb-6">
                    <div className="flex items-center gap-3 flex-wrap">
                      {auctionState.is_paused ? (
                        <div className="bg-amber-500 text-slate-900 px-4 py-1 rounded-full text-sm font-bold">
                          ⏸ PAUSED
                        </div>
                      ) : (
                        <div className="bg-red-500 text-white px-4 py-1 rounded-full text-sm font-bold animate-pulse">
                          LIVE
                        </div>
                      )}
                      {countdown !== null && !auctionState.is_paused && (
                        <div className={`flex items-center gap-1.5 px-3 py-1 rounded-full text-sm font-bold border ${
                          countdown === 0
                            ? 'bg-green-500/20 border-green-400 text-green-300 animate-pulse'
                            : countdown <= 10
                              ? 'bg-red-500/20 border-red-400 text-red-300'
                              : 'bg-slate-700/60 border-slate-500 text-slate-300'
                        }`}>
                          <span>{countdown === 0 ? 'SOLD?' : `${countdown}s`}</span>
                          {callLabel && countdown !== 0 && <span className="font-bold">· {callLabel}</span>}
                        </div>
                      )}
                      {auctionState.is_paused && (
                        <span className="text-amber-300/70 text-xs">Bidding is frozen</span>
                      )}
                      <button
                        type="button"
                        onClick={sound.toggle}
                        aria-pressed={sound.enabled}
                        title={sound.enabled ? 'Turn call sounds off' : 'Turn call sounds on'}
                        className="rounded-full border border-slate-500 bg-slate-800/70 px-3 py-1 text-xs text-slate-200 hover:bg-slate-700"
                      >
                        {sound.enabled ? 'Sound on' : 'Sound off'}
                      </button>
                    </div>
                    {showHostTools && (
                      <div className="flex flex-wrap gap-2 justify-end">
                        <button
                          type="button"
                          onClick={() => void hostPauseResume(!auctionState.is_paused)}
                          className={`px-4 py-2 rounded-xl text-sm font-semibold border transition ${
                            auctionState.is_paused
                              ? 'bg-amber-500 hover:bg-amber-400 text-slate-900 border-amber-300'
                              : 'bg-slate-700 hover:bg-slate-600 text-white border-slate-500'
                          }`}
                        >
                          {auctionState.is_paused ? '▶ Resume' : '⏸ Pause'}
                        </button>
                        <button
                          type="button"
                          onClick={() => setShowCloseDialog(true)}
                          disabled={auctionState.pause_reason === 'closed'}
                          className="px-4 py-2 rounded-xl text-sm font-semibold border border-red-500/50 bg-red-950/50 text-red-200 hover:bg-red-900/60 disabled:opacity-40 disabled:cursor-not-allowed"
                        >
                          Close auction
                        </button>
                        <button
                          type="button"
                          onClick={() => void hostHammer('sold')}
                          disabled={!auctionState.top_bidder_id || auctionState.is_paused}
                          className={`px-4 py-2 rounded-xl text-white text-sm font-bold disabled:opacity-40 disabled:cursor-not-allowed border transition ${
                            countdown === 0 && auctionState.top_bidder_id && !auctionState.is_paused
                              ? 'bg-green-500 border-green-300 animate-pulse shadow-lg shadow-green-500/40'
                              : 'bg-green-600 hover:bg-green-500 border-green-400/50'
                          }`}
                        >
                          Hammer — sell to high bid
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            void confirm({
                              title: 'Pass this player?',
                              body: 'No sale. The auction moves to the next lot, or ends if none are left.',
                              confirmLabel: 'Pass',
                            }).then((ok) => {
                              if (ok) void hostHammer('pass')
                            })
                          }}
                          disabled={auctionState.is_paused}
                          className="px-4 py-2 rounded-xl bg-slate-600 hover:bg-slate-500 text-white text-sm font-semibold border border-slate-400/50 disabled:opacity-40 disabled:cursor-not-allowed"
                        >
                          Pass — no sale
                        </button>
                        <button
                          type="button"
                          onClick={() => void hostUndoLastSale()}
                          className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-amber-200 text-sm font-semibold border border-amber-500/40"
                        >
                          ↩ Undo last sale
                        </button>
                      </div>
                    )}
                  </div>

                  <div className="flex justify-center mb-6">
                    <div className="w-36 h-36 sm:w-52 sm:h-52 rounded-full border-4 border-yellow-500 overflow-hidden bg-slate-800">
                      <PlayerAvatar
                        src={currentPlayer.image_url}
                        name={currentPlayer.player_name}
                        team={currentPlayer.team}
                        size={224}
                        className="w-full h-full"
                      />
                    </div>
                  </div>

                  <h2 className="text-2xl sm:text-4xl font-bold text-white text-center mb-2">
                    {currentPlayer.player_name}
                  </h2>
                  {playerStatus.marks.get(currentPlayer.id) && (
                    <p className="mb-2 flex items-center justify-center gap-2 text-sm text-slate-300">
                      <StatusBadge mark={playerStatus.marks.get(currentPlayer.id)} />
                      {playerStatus.marks.get(currentPlayer.id)?.note}
                    </p>
                  )}
                  <div className="text-center text-slate-300 mb-8">
                    {currentPlayer.team ? `${currentPlayer.team} · ` : ''}
                    {currentPlayer.player_type} • Base: {formatMoney(currentPlayer.base_price)}
                  </div>
                  {roomSort === 'sets' && (
                    <div className="-mt-6 mb-8 text-center text-xs font-semibold text-yellow-300">
                      {setProgress(currentPlayer, allPlayers, currentPlayer.id)}
                    </div>
                  )}

                  <div className="bg-slate-800/50 rounded-2xl p-4 sm:p-6 mb-6 border border-slate-700">
                    <div className="text-slate-400 text-xs uppercase text-center mb-2">Current Bid</div>
                    <div className="font-display tnum text-6xl sm:text-7xl font-extrabold text-white text-center mb-2">
                      {formatMoney(auctionState.current_bid)}
                    </div>
                    {/* one spoken line per change: the bid, who holds it, and the auctioneer's call */}
                    <p className="sr-only" aria-live="polite" aria-atomic="true">
                      {`${formatMoney(auctionState.current_bid)}, held by ${auctionState.top_bidder_id === currentUser?.id ? 'you' : getTopBidderName()}.${callLabel ? ` ${callLabel}.` : ''}${auctionState.is_paused ? ' Paused.' : ''}`}
                    </p>
                    <div className="text-center mb-4">
                      <span className="text-slate-400">Held by: </span>
                      <span className={`font-bold ${
                        auctionState.top_bidder_id === currentUser?.id ? 'text-green-400' : 'text-yellow-400'
                      }`}>
                        {getTopBidderName()}
                      </span>
                    </div>
                    {countdown !== null && (
                      <div>
                        <div className="w-full bg-slate-700 rounded-full h-2 overflow-hidden" aria-hidden="true">
                          <div
                            className={`h-2 rounded-full ${auctionState.is_paused ? '' : 'transition-all duration-1000'} ${
                              auctionState.is_paused
                                ? 'bg-amber-400'
                                : countdown === 0 ? 'bg-green-400' : countdown <= 10 ? 'bg-red-400' : 'bg-yellow-400'
                            }`}
                            style={{ width: `${(countdown / BID_TIMEOUT_SECONDS) * 100}%` }}
                          />
                        </div>
                        <div className="text-center text-xs mt-1 text-slate-500">
                          {auctionState.is_paused
                            ? 'Timer paused'
                            : countdown === 0
                              ? autoHammer ? 'Time\'s up — selling…' : 'Time\'s up — host can now hammer'
                              : `${countdown}s remaining`}
                        </div>
                      </div>
                    )}
                  </div>

                  {bidBtn && (
                    <div className="mb-4 sticky bottom-3 z-10 rounded-2xl bg-slate-900/80 backdrop-blur p-2 shadow-lg shadow-black/40 lg:static lg:bg-transparent lg:p-0 lg:shadow-none">
                      <button
                        onClick={() => placeBid(bidBtn.raise)}
                        disabled={bidBtn.disabled}
                        className="w-full py-4 min-h-14 bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-display text-xl uppercase tracking-wider font-extrabold rounded-xl transition disabled:opacity-50 disabled:cursor-not-allowed"
                      >
                        {bidButtonLabel(bidBtn, formatMoney)}
                      </button>
                      <p className="text-center text-xs text-slate-500 mt-2">
                        {describeSlabs(slabs, formatMoney)}
                      </p>
                      {lotId && (
                        <AutoBidControl
                          key={lotId}
                          limits={autoLimits}
                          activeMax={autoOn ? autoBid!.max : null}
                          onStart={(max) => setAutoBid({ lotId, max })}
                          onStop={() => setAutoBid(null)}
                        />
                      )}
                    </div>
                  )}

                  {currentUser && roomId && (
                    <AuctionReactions supabase={supabase} roomId={roomId} name={currentUser.display_name || currentUser.username} />
                  )}

                  {bidMessage && (
                    <div role="status" aria-live="polite" className={`text-center text-sm font-medium ${
                      bidMessage.includes('success') || bidMessage.includes('placed') ? 'text-green-400' : 'text-red-400'
                    }`}>
                      {bidMessage}
                    </div>
                  )}

                  {upcomingLots.length > 0 && (
                    <div className="mt-6 pt-4 border-t border-slate-700">
                      <h4 className="text-xs font-semibold text-slate-400 uppercase tracking-wide mb-3">
                        Coming Up ({upcomingLots.length} more)
                      </h4>
                      <div className="space-y-2">
                        {upcomingLots.map((p, i) => (
                          <button
                            type="button"
                            key={p.id}
                            onClick={() => setSheetLotId(p.id)}
                            className="flex w-full items-center gap-3 bg-slate-800/40 hover:bg-slate-800/70 rounded-lg px-3 py-2 text-left"
                          >
                            <span className="text-slate-500 text-xs w-4 shrink-0">{i + 1}</span>
                            <PlayerAvatar
                              src={p.image_url}
                              name={p.player_name}
                              team={p.team}
                              size={28}
                              className="w-7 h-7 rounded-full shrink-0"
                            />
                            <div className="flex-1 min-w-0">
                              <div className="text-white text-xs font-medium truncate">
                                {wish.has(p.id) && <span className="mr-1 text-amber-300" aria-label="On your list">★</span>}
                                {p.player_name}
                              </div>
                              <div className="text-slate-500 text-[10px]">{p.player_type}{p.team ? ` · ${p.team}` : ''}{roomSort === 'sets' ? ` · ${setInfo(p.base_price, p.player_type).name}` : ''}</div>
                            </div>
                            <span className="text-slate-400 text-xs shrink-0">{formatMoney(p.base_price)}</span>
                            <span className="sr-only">, open profile</span>
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>

            <MyStatsPanel
              remaining={myPurse?.remaining || 0}
              purseText={myPurse ? purseLine(myPurse) : null}
              squadCount={currentUser?.squad_count || 0}
              minSquadSize={minSquadSize}
              maxSquadSize={maxSquadSize}
              spent={currentUser?.spent || 0}
              bidHistory={auctionState?.is_active ? bidHistory : null}
            />
          {auctionState?.is_active && (
            <div className="lg:col-span-3 bg-slate-900 border border-white/10 rounded-2xl p-5">
              <h3 className="text-sm font-bold text-white mb-3">Squads so far</h3>
              {strip && <p className="text-xs text-amber-200 mb-3">{strip}</p>}
              <SquadBoards boards={squadBoards} currentUserId={currentUser?.id} maxSquadSize={maxSquadSize} />
            </div>
          )}
        </div>
        )}

        {activeTab === 'squad' && (
          <MySquadTab mySquad={mySquad} displayName={currentUser?.display_name} onOpen={(p) => setSheetLotId(p.id)} />
        )}

        {activeTab === 'leaderboard' && (
          <LeaderboardTab
            allUsers={allUsers}
            currentUserId={currentUser?.id}
            minSquadSize={minSquadSize}
            maxSquadSize={maxSquadSize}
            showHostTools={showHostTools}
            onReset={() => void handleRestartAuction()}
            boards={squadBoards}
          />
        )}

        {roomId && currentUser?.user_id && (
          <RoomChat
            supabase={supabase}
            kind="auction"
            roomId={roomId}
            userId={currentUser.user_id}
            isHost={Boolean(currentUser.is_admin || canUseHostControls)}
            handles={chatHandles(allUsers, currentUser.user_id)}
            visible={activeTab === 'chat'}
            onUnread={setChatUnread}
            className={activeTab === 'chat' ? '' : 'hidden'}
          />
        )}

        {activeTab === 'insights' && (
          <div className="bg-slate-900 border border-white/10 rounded-2xl p-6">
            <h2 className="text-2xl font-bold text-white mb-4">Insights</h2>
            <InsightsPanel insights={insights} money={formatMoney} myUserId={currentUser?.id} />
          </div>
        )}

        {activeTab === 'players' && (
          <PlayersTab
            allPlayers={allPlayers}
            currentUser={currentUser}
            minSquadSize={minSquadSize}
            maxSquadSize={maxSquadSize}
            playerSearch={playerSearch}
            onSearch={setPlayerSearch}
            statusFilter={playerStatusFilter}
            onStatusFilter={setPlayerStatusFilter}
            onOpen={(p) => setSheetLotId(p.id)}
            marks={playerStatus.marks}
            wish={wish}
            onToggleWish={(p) => toggleWish(p.id)}
          />
        )}
      </div>

      {showMiniBar && bidBtn && currentPlayer && auctionState && (
        <MiniAuctionBar
          imageUrl={currentPlayer.image_url}
          team={currentPlayer.team}
          playerName={currentPlayer.player_name}
          role={currentPlayer.player_type}
          currentBid={auctionState.current_bid}
          holderName={getTopBidderName()}
          iHoldBid={auctionState.top_bidder_id === currentUser?.id}
          countdown={countdown}
          callLabel={callLabel}
          paused={auctionState.is_paused}
          button={bidBtn}
          money={formatMoney}
          message={bidMessage}
          onBid={() => placeBid(bidBtn.raise)}
          onOpen={() => setActiveTab('auction')}
        />
      )}
    </div>
  )
}