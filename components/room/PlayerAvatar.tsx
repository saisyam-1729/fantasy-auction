'use client'

import { useState } from 'react'
import Image from 'next/image'
import { initials, teamColours } from '@/lib/teams'

/**
 * Player photo, or the player's initials on their franchise colour when there
 * is no photo (or it fails to load). Our own photos (public/players, a few hundred KB each)
 * go through Next's image optimizer, so a 36 px avatar downloads a small WebP at the right
 * size instead of the original; photos from other hosts are shown as they are.
 * The name is always written next to the photo, so the photo itself is hidden from screen
 * readers (otherwise every name is read twice).
 */
export default function PlayerAvatar({
  src,
  name,
  team,
  size,
  className = '',
}: {
  src: string | null
  name: string
  team?: string | null
  /** Pixel size of the square image (intrinsic; CSS decides the rendered size). */
  size: number
  className?: string
}) {
  // Remember which URL failed so a different player's photo gets a fresh try.
  const [failedSrc, setFailedSrc] = useState<string | null>(null)

  if (!src || failedSrc === src) {
    const { bg, fg } = teamColours(team)
    return (
      <div
        aria-hidden="true"
        className={`flex select-none items-center justify-center font-bold ${className}`}
        style={{ background: bg, color: fg, fontSize: Math.max(10, size * 0.38) }}
      >
        {initials(name)}
      </div>
    )
  }

  return (
    <Image
      src={src}
      alt=""
      width={size}
      height={size}
      unoptimized={!src.startsWith('/')}
      sizes={`${size}px`}
      onError={() => setFailedSrc(src)}
      className={`object-cover object-[50%_20%] ${className}`}
    />
  )
}
