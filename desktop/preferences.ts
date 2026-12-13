import type { DesktopState } from '../src/core/desktop'

export type Position = { x: number; y: number }
type Area = Position & { width: number; height: number }
export const petSize = { width: 360, height: 352 }
export const defaultDailyTime = '18:00'

export function validTime(time: unknown): time is string {
  return typeof time === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(time)
}

export function preferences(data: unknown = {}) {
  const stored = (data && typeof data === 'object' ? data : {}) as Record<string, unknown>
  const position =
    Number.isSafeInteger(stored.x) && Number.isSafeInteger(stored.y)
      ? { x: stored.x as number, y: stored.y as number }
      : undefined
  return {
    enabled: stored.enabled !== false,
    progress: stored.progress === true,
    autoHide: stored.autoHide !== false,
    daily: { enabled: stored.daily === true, time: validTime(stored.time) ? stored.time : defaultDailyTime },
    skipDaily:
      typeof stored.skipDaily === 'string' && /^\d{4}-\d\d-\d\d$/.test(stored.skipDaily)
        ? stored.skipDaily
        : '',
    lastDaily:
      typeof stored.lastDaily === 'string' && /^\d{4}-\d\d-\d\d$/.test(stored.lastDaily)
        ? stored.lastDaily
        : '',
    position
  }
}

// Use local calendar fields. A civil day may be shorter or longer than 24 hours.
export function localMinute(now: Date) {
  const pad = (n: number) => String(n).padStart(2, '0')
  return {
    day: [now.getFullYear(), pad(now.getMonth() + 1), pad(now.getDate())].join('-'),
    time: pad(now.getHours()) + ':' + pad(now.getMinutes())
  }
}

export function dueDay(daily: DesktopState['daily'], last: string, now: Date) {
  if (!daily?.enabled) return
  const { day, time } = localMinute(now)
  if (day > last && time >= daily.time) return day
}

// Keep the entire transparent window on a single display. Only its artwork tucks
// away, so the dock can be recovered after a display is removed or rescaled.
export function dock(area: Area, position?: Position) {
  const maxX = area.x + Math.max(0, area.width - petSize.width)
  const maxY = area.y + Math.max(0, area.height - petSize.height)
  const x = Math.max(area.x, Math.min(maxX, position?.x ?? maxX))
  const y = Math.max(area.y, Math.min(maxY, position?.y ?? maxY - 12))
  const edge: DesktopState['edge'] = x - area.x <= 22 ? 'left' : maxX - x <= 22 ? 'right' : null
  return { edge, position: { x: edge === 'left' ? area.x : edge === 'right' ? maxX : x, y } }
}
