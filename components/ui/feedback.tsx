'use client'

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useDialogFocus } from '@/hooks/useDialogFocus'
import { createPortal } from 'react-dom'
import { Button, cx } from '@/components/ui'

/**
 * In-app feedback in place of the browser's alert() and confirm():
 *   toast('Saved')                         a short message that fades on its own
 *   toast('Could not save', 'error')       the same, in red and a little longer
 *   if (await confirm({ title, body }))    a styled yes/no dialog (a bottom sheet on phones)
 * The provider lives in the app shell, so a toast survives a page change.
 */

export type ToastTone = 'info' | 'success' | 'error'
type ToastItem = { id: number; text: string; tone: ToastTone }
export type ConfirmOptions = { title: string; body?: ReactNode; confirmLabel?: string; cancelLabel?: string; danger?: boolean }
type Pending = ConfirmOptions & { resolve: (ok: boolean) => void }

type Feedback = {
  toast: (text: string, tone?: ToastTone) => void
  confirm: (options: ConfirmOptions) => Promise<boolean>
}

const FeedbackContext = createContext<Feedback | null>(null)

export function useToast(): Feedback['toast'] {
  const f = useContext(FeedbackContext)
  if (!f) throw new Error('useToast must be used inside FeedbackProvider')
  return f.toast
}

export function useConfirm(): Feedback['confirm'] {
  const f = useContext(FeedbackContext)
  if (!f) throw new Error('useConfirm must be used inside FeedbackProvider')
  return f.confirm
}

const TOAST_TONES: Record<ToastTone, string> = {
  info: 'border-white/15 bg-slate-800 text-slate-100',
  success: 'border-emerald-400/50 bg-slate-900 text-emerald-200',
  error: 'border-red-400/60 bg-red-950 text-red-100',
}

export function FeedbackProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([])
  const [pending, setPending] = useState<Pending | null>(null)
  const nextId = useRef(1)
  const [mounted, setMounted] = useState(false)
  useEffect(() => {
    const t = window.setTimeout(() => setMounted(true), 0)
    return () => window.clearTimeout(t)
  }, [])

  const dismiss = useCallback((id: number) => setToasts((all) => all.filter((t) => t.id !== id)), [])

  const toast = useCallback(
    (text: string, tone: ToastTone = 'info') => {
      const id = nextId.current++
      // the same message twice in a row just refreshes the one already showing
      setToasts((all) => [...all.filter((t) => t.text !== text), { id, text, tone }].slice(-3))
      window.setTimeout(() => dismiss(id), tone === 'error' ? 6000 : 3500)
    },
    [dismiss]
  )

  const confirm = useCallback(
    (options: ConfirmOptions) =>
      new Promise<boolean>((resolve) => {
        setPending((prev) => {
          prev?.resolve(false) // a second question replaces an unanswered one
          return { ...options, resolve }
        })
      }),
    []
  )

  const answer = useCallback((ok: boolean) => {
    setPending((p) => {
      p?.resolve(ok)
      return null
    })
  }, [])

  const value = useMemo(() => ({ toast, confirm }), [toast, confirm])

  return (
    <FeedbackContext.Provider value={value}>
      {children}
      {mounted &&
        createPortal(
          <>
            <div aria-live="polite" className="pointer-events-none fixed inset-x-0 top-[calc(4rem+env(safe-area-inset-top))] z-[70] flex flex-col items-center gap-2 px-3">
              {toasts.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  role={t.tone === 'error' ? 'alert' : 'status'}
                  onClick={() => dismiss(t.id)}
                  className={cx('toast-in pointer-events-auto w-full max-w-md rounded-xl border px-4 py-3 text-left text-sm font-semibold shadow-2xl', TOAST_TONES[t.tone])}
                >
                  {t.text}
                </button>
              ))}
            </div>
            {pending && <ConfirmDialog pending={pending} onAnswer={answer} />}
          </>,
          document.body
        )}
    </FeedbackContext.Provider>
  )
}

function ConfirmDialog({ pending, onAnswer }: { pending: Pending; onAnswer: (ok: boolean) => void }) {
  const safe = useRef<HTMLButtonElement>(null)
  const go = useRef<HTMLButtonElement>(null)
  const box = useRef<HTMLDivElement>(null)
  useDialogFocus(box, true)
  useEffect(() => {
    // the safe choice gets the focus for anything destructive
    ;(pending.danger ? safe.current : go.current)?.focus()
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onAnswer(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [pending, onAnswer])

  return (
    <div
      className="fixed inset-0 z-[80] flex items-end justify-center bg-black/70 backdrop-blur-sm sm:items-center sm:p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onAnswer(false)
      }}
    >
      <div
        ref={box}
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="confirm-title"
        className="screen-in w-full max-w-md rounded-t-3xl border border-white/10 bg-slate-900 p-5 pb-[calc(1.25rem+env(safe-area-inset-bottom))] shadow-2xl sm:rounded-3xl sm:pb-5"
      >
        <h2 id="confirm-title" className="text-2xl leading-tight text-white">
          {pending.title}
        </h2>
        {pending.body && <div className="mt-2 text-[15px] leading-relaxed text-slate-300">{pending.body}</div>}
        <div className="mt-5 grid grid-cols-2 gap-2">
          <Button ref={safe} size="lg" onClick={() => onAnswer(false)}>
            {pending.cancelLabel ?? 'Cancel'}
          </Button>
          <Button
            ref={go}
            size="lg"
            tone={pending.danger ? 'danger' : 'board'}
            className={pending.danger ? '!bg-red-500 !text-white hover:!bg-red-400' : undefined}
            onClick={() => onAnswer(true)}
          >
            {pending.confirmLabel ?? 'OK'}
          </Button>
        </div>
      </div>
    </div>
  )
}
