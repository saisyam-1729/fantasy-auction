import Link from 'next/link'

/** Any address that isn't a page: say so plainly and offer the way home. */
export default function NotFound() {
  return (
    <main className="flex min-h-dvh items-center justify-center bg-slate-950 p-4">
      <div className="max-w-md rounded-3xl border border-white/15 bg-white/5 p-8 text-center">
        <div className="mb-3 text-5xl" aria-hidden="true">
          🏏
        </div>
        <h1 className="font-display text-3xl font-extrabold uppercase tracking-wide text-white">Page not found</h1>
        <p className="mt-2 text-sm text-slate-300">
          That link doesn’t lead anywhere. If someone sent you a room invite, ask them for a fresh link, or join with the room code.
        </p>
        <div className="mt-5 flex flex-wrap justify-center gap-3">
          <Link href="/dashboard" className="rounded-xl bg-white px-5 py-2 text-sm font-bold uppercase tracking-wider text-slate-950 hover:bg-slate-200">
            Home
          </Link>
          <Link href="/join" className="rounded-xl border border-slate-500 px-5 py-2 text-sm font-semibold text-slate-200 hover:bg-slate-800">
            Join a room
          </Link>
        </div>
      </div>
    </main>
  )
}
