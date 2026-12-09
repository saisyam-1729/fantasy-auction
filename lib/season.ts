/**
 * The festive (Christmas and New Year) look: on between these dates, in the viewer's own
 * time zone, both days included. After the last day the app is back to its usual look by
 * itself, with no change or redeploy needed. Move the dates to bring it back another year.
 */
export const FESTIVE_FROM = '2026-12-01'
export const FESTIVE_UNTIL = '2027-01-05'

function localDay(iso: string, endOfDay: boolean): Date {
  const [y, m, d] = iso.split('-').map(Number)
  return endOfDay ? new Date(y, m - 1, d, 23, 59, 59, 999) : new Date(y, m - 1, d, 0, 0, 0, 0)
}

/** Is the festive look in season at `now`? */
export function isFestiveSeason(now: Date = new Date(), from = FESTIVE_FROM, until = FESTIVE_UNTIL): boolean {
  const t = now.getTime()
  return t >= localDay(from, false).getTime() && t <= localDay(until, true).getTime()
}
