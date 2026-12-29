/**
 * Share text: the phone's share sheet (WhatsApp, Messages, ...) where there is one,
 * otherwise copy it. Desktop browsers that offer navigator.share get the copy, which
 * is what people expect there.
 */
export type ShareResult = 'shared' | 'copied' | 'cancelled' | 'failed'

export async function shareOrCopy(text: string, title = 'Fantasy Cricket'): Promise<ShareResult> {
  const phone = typeof window !== 'undefined' && window.matchMedia?.('(pointer: coarse)').matches
  if (phone && typeof navigator.share === 'function') {
    try {
      await navigator.share({ title, text })
      return 'shared'
    } catch (e) {
      if (e instanceof DOMException && e.name === 'AbortError') return 'cancelled'
      // fall through to copying
    }
  }
  try {
    await navigator.clipboard.writeText(text)
    return 'copied'
  } catch {
    return 'failed'
  }
}
