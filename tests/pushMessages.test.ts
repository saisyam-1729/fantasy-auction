import { describe, expect, it } from 'vitest'
import { auctionLiveMessage, outbidMessage, recapMessage, tradeMessage, turnMessage, waiverMessage, mentionMessage, wishlistLotMessage, wonMessage } from '@/lib/pushMessages'

describe('turnMessage', () => {
  it('tells you it is your pick and opens the draft', () => {
    const m = turnMessage({ draftId: 'd1', roomName: 'Friends', event: 'ILT20 2026', pickNo: 4 })
    expect(m.title).toContain('Your pick')
    expect(m.body).toBe('ILT20 2026 draft Friends: you’re on the clock.')
    expect(m.url).toBe('/draft/d1')
    expect(m.tag).toBe('turn-d1')
  })
})

describe('recapMessage', () => {
  const base = { kind: 'draft' as const, roomId: 'r1', event: 'ILT20 2026', teams: 7, points: 454, prevPoints: 320 }

  it('shows place, movement and points gained, with a medal for the top three', () => {
    const m = recapMessage({ ...base, rank: 2, prevRank: 5 })
    expect(m.title).toBe('🥈 ILT20 2026: your daily recap')
    expect(m.body).toBe('2nd of 7 · ▲3 · +134 pts today')
    expect(m.url).toBe('/leaderboard/r1')
  })

  it('shows a drop and no medal outside the top three', () => {
    const m = recapMessage({ ...base, rank: 5, prevRank: 3, prevPoints: 450 })
    expect(m.title).toBe('ILT20 2026: your daily recap')
    expect(m.body).toBe('5th of 7 · ▼2 · +4 pts today')
  })

  it('says only where you stand on a first day', () => {
    const m = recapMessage({ ...base, rank: 1, prevRank: null, prevPoints: null })
    expect(m.body).toBe('1st of 7 · 454 pts')
  })

  it('leaves out movement and gain when nothing changed', () => {
    const m = recapMessage({ ...base, rank: 3, prevRank: 3, prevPoints: 454 })
    expect(m.body).toBe('3rd of 7')
  })

  it('links auction rooms to the auction leaderboard', () => {
    expect(recapMessage({ ...base, kind: 'auction', rank: 1, prevRank: 1 }).url).toBe('/leaderboard/auction/r1')
  })

  it('writes ordinals like 11th, 12th and 22nd', () => {
    expect(recapMessage({ ...base, rank: 11, prevRank: 11, teams: 20 }).body.startsWith('11th')).toBe(true)
    expect(recapMessage({ ...base, rank: 12, prevRank: 12, teams: 20 }).body.startsWith('12th')).toBe(true)
    expect(recapMessage({ ...base, rank: 22, prevRank: 22, teams: 30 }).body.startsWith('22nd')).toBe(true)
  })
})

describe('waiverMessage', () => {
  it('announces a granted claim', () => {
    const m = waiverMessage({ draftId: 'd1', roomName: 'Friends', status: 'WON', addName: 'Tom Banton', dropName: 'Arab Gul', note: null })
    expect(m.title).toContain('granted')
    expect(m.body).toBe('Friends: Tom Banton joined your team in place of Arab Gul.')
    expect(m.url).toBe('/draft/d1')
  })

  it('explains a claim that was not granted', () => {
    const m = waiverMessage({ draftId: 'd1', roomName: 'Friends', status: 'LOST', addName: 'Tom Banton', dropName: 'Arab Gul', note: 'That player was already taken' })
    expect(m.title).toContain('not granted')
    expect(m.body).toBe('Friends: Tom Banton. That player was already taken')
  })
})

describe('tradeMessage', () => {
  const base = { draftId: 'd1', roomName: 'Friends', fromName: 'Bilal', giveName: 'Rohit', getName: 'Bumrah' }
  it('tells the other team about an offer', () => {
    const m = tradeMessage({ ...base, event: 'proposed' })
    expect(m.body).toBe('Friends: Bilal offers Rohit for your Bumrah.')
    expect(m.url).toBe('/draft/d1')
  })
  it('tells the proposer how it went', () => {
    expect(tradeMessage({ ...base, event: 'accepted' }).title).toMatch(/accepted/)
    expect(tradeMessage({ ...base, event: 'rejected' }).body).toMatch(/turned down/)
  })
})

describe('auction messages', () => {
  it('outbid opens the room and stays quiet when you are already looking at it', () => {
    const m = outbidMessage({ roomId: 'r1', roomName: 'Fri', playerName: 'Phil Salt', amount: '₹2.00 Cr', byName: 'Ravi' })
    expect(m.title).toBe('You’ve been outbid')
    expect(m.body).toBe('Phil Salt is now ₹2.00 Cr (Ravi). Tap to bid again.')
    expect(m.url).toBe('/room/r1')
    expect(m.quietOnPage).toBe(true)
  })

  it('won and live open the room too', () => {
    expect(wonMessage({ roomId: 'r1', roomName: 'Fri', playerName: 'Phil Salt', amount: '₹2.00 Cr' }).body).toBe('Phil Salt is yours for ₹2.00 Cr in Fri.')
    expect(auctionLiveMessage({ roomId: 'r1', roomName: 'Fri', event: 'ILT20 2026' }).url).toBe('/room/r1')
  })

  it('tells a member a starred player is up', () => {
    const m = wishlistLotMessage({ roomId: 'r1', roomName: 'Fri', playerName: 'Phil Salt', base: '₹2.00 Cr' })
    expect(m.title).toBe('★ Phil Salt is up now')
    expect(m.body).toBe('A player on your list is on the block in Fri, from ₹2.00 Cr. Tap to bid.')
    expect(m.url).toBe('/room/r1')
    expect(m.quietOnPage).toBe(true)
  })
})

describe('mentionMessage', () => {
  it('names who mentioned you and where, shortens long text and opens the room', () => {
    const m = mentionMessage({ url: '/room/r1', roomName: 'Friday Auction', from: 'Dev', body: 'x'.repeat(200), messageId: 7 })
    expect(m.title).toBe('Dev mentioned you in Friday Auction')
    expect(m.body.length).toBe(120)
    expect(m.body.endsWith('…')).toBe(true)
    expect(m.url).toBe('/room/r1')
    expect(m.tag).toBe('chat-7')
  })
})
