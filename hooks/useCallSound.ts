'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import type { GoingCall } from '@/lib/goingCall'

const STORAGE_KEY = 'auction-sound'

type Beep = { freq: number; at: number; length: number }
type Pattern = { beeps: Beep[]; wave: OscillatorType; volume: number }

/** Auction moments that have a sound. */
export type Cue = Exclude<GoingCall, 'none'> | 'tick' | 'bid' | 'outbid' | 'won'

const PATTERNS: Record<Cue, Pattern> = {
  // the auctioneer's calls
  once: { wave: 'sine', volume: 0.25, beeps: [{ freq: 660, at: 0, length: 0.14 }] },
  twice: {
    wave: 'sine',
    volume: 0.25,
    beeps: [
      { freq: 784, at: 0, length: 0.12 },
      { freq: 784, at: 0.22, length: 0.12 },
    ],
  },
  sold: { wave: 'triangle', volume: 0.25, beeps: [{ freq: 196, at: 0, length: 0.35 }] },
  // the last three seconds of a lot
  tick: { wave: 'square', volume: 0.06, beeps: [{ freq: 1400, at: 0, length: 0.035 }] },
  // someone else bid: a quick rising blip
  bid: {
    wave: 'sine',
    volume: 0.14,
    beeps: [
      { freq: 520, at: 0, length: 0.07 },
      { freq: 700, at: 0.07, length: 0.09 },
    ],
  },
  // you lost the lead: falling
  outbid: {
    wave: 'triangle',
    volume: 0.28,
    beeps: [
      { freq: 494, at: 0, length: 0.12 },
      { freq: 370, at: 0.13, length: 0.22 },
    ],
  },
  // a lot is yours: a little fanfare
  won: {
    wave: 'triangle',
    volume: 0.26,
    beeps: [
      { freq: 523, at: 0, length: 0.14 },
      { freq: 659, at: 0.11, length: 0.14 },
      { freq: 784, at: 0.22, length: 0.14 },
      { freq: 1047, at: 0.33, length: 0.4 },
    ],
  },
}

/**
 * Auction sounds: the auctioneer's calls as the timer runs out, plus `cue()` for other
 * moments (a bid, being outbid, the final ticks, winning a lot). Off by default, because
 * browsers only allow sound after a tap, so the toggle is also the permission.
 * The choice is remembered on this device.
 */
export function useCallSound(call: GoingCall) {
  // Read once on first render. This hook only runs inside the client-only room
  // screen (after its loading state), so there is no server render to mismatch.
  const [enabled, setEnabled] = useState(() => {
    try {
      return typeof window !== 'undefined' && window.localStorage.getItem(STORAGE_KEY) === 'on'
    } catch {
      return false // storage can be blocked; sound simply starts off
    }
  })
  const enabledRef = useRef(enabled)
  useEffect(() => {
    enabledRef.current = enabled
  }, [enabled])
  const ctxRef = useRef<AudioContext | null>(null)
  const lastRef = useRef<GoingCall>('none')

  const play = useCallback((which: Cue) => {
    try {
      const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
      if (!Ctx) return
      const ctx = ctxRef.current ?? new Ctx()
      ctxRef.current = ctx
      void ctx.resume()
      const start = ctx.currentTime
      const { beeps, wave, volume } = PATTERNS[which]
      for (const b of beeps) {
        const osc = ctx.createOscillator()
        const gain = ctx.createGain()
        osc.type = wave
        osc.frequency.value = b.freq
        gain.gain.setValueAtTime(0.0001, start + b.at)
        gain.gain.exponentialRampToValueAtTime(volume, start + b.at + 0.015)
        gain.gain.exponentialRampToValueAtTime(0.0001, start + b.at + b.length)
        osc.connect(gain).connect(ctx.destination)
        osc.start(start + b.at)
        osc.stop(start + b.at + b.length + 0.05)
      }
    } catch {
      // sound is a nicety, never break the auction for it
    }
  }, [])

  useEffect(() => {
    if (call !== lastRef.current && call !== 'none' && enabled) play(call)
    lastRef.current = call
  }, [call, enabled, play])

  /** Play a moment's sound, if sound is on. */
  const cue = useCallback(
    (which: Cue) => {
      if (enabledRef.current) play(which)
    },
    [play]
  )

  const toggle = useCallback(() => {
    setEnabled((prev) => {
      const next = !prev
      try {
        window.localStorage.setItem(STORAGE_KEY, next ? 'on' : 'off')
      } catch {
        // ignore
      }
      if (next) play('once') // a tap, so audio is allowed; also a preview
      return next
    })
  }, [play])

  return { enabled, toggle, cue }
}

/** Buzz the phone, where supported. */
export function buzz(pattern: number | number[]): void {
  try {
    navigator.vibrate?.(pattern)
  } catch {
    // vibration is optional
  }
}
