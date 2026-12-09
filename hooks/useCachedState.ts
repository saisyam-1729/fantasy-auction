'use client'

import { useCallback, useState } from 'react'

/**
 * useState that remembers its last value for this browser tab, so going back to a page shows
 * what was there at once while it reloads in the background. Kept in memory only (gone on a
 * full reload). Put the user id in the key so one account never sees another's data.
 */
const memory = new Map<string, unknown>()

export function useCachedState<T>(key: string, initial: T): [T, (value: T) => void] {
  const [value, setValue] = useState<T>(() => (memory.has(key) ? (memory.get(key) as T) : initial))
  const set = useCallback(
    (next: T) => {
      memory.set(key, next)
      setValue(next)
    },
    [key]
  )
  return [value, set]
}

/** Whether a value has been remembered under this key (the page has been seen before). */
export function hasCached(key: string): boolean {
  return memory.has(key)
}

/** Forget everything, e.g. on sign-out. */
export function clearCachedState(): void {
  memory.clear()
}
