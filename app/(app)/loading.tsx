import { Skeleton } from '@/components/ui'

/** Shown while a page's code loads, so navigation never flashes blank. */
export default function Loading() {
  return (
    <div aria-busy="true" aria-label="Loading" className="space-y-4">
      <Skeleton className="h-10 w-2/3 max-w-sm" />
      <Skeleton className="h-28" />
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <Skeleton className="h-40" />
        <Skeleton className="h-40" />
      </div>
    </div>
  )
}
