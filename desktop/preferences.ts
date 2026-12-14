import type { DesktopState, PetDrag } from '../src/core/desktop'

export type Position = { x: number; y: number }
type Area = Position & { width: number; height: number }
export const petSize = { width: 360, height: 352 }
export const defaultDailyTime = '18:00'

export function validTime(time: unknown): time is string {
  return typeof time === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(time)
}

// Display coordinates and pointer deltas can be negative on secondary displays.
function coordinate(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && Math.abs(value) <= 1_000_000
}

export function validDrag(value: unknown): value is PetDrag {
  if (!value || typeof value !== 'object') return false
  const { dx, dy, phase, gripX } = value as Partial<PetDrag>
  return (
    coordinate(dx) &&
    coordinate(dy) &&
    (gripX === undefined || (coordinate(gripX) && Math.abs(gripX) <= 120)) &&
    (phase === 'move' || phase === 'drop' || phase === 'cancel')
  )
}

export function preferences(data: unknown = {}) {
  const stored = (data && typeof data === 'object' ? data : {}) as Record<string, unknown>
  const position = coordinate(stored.x) && coordinate(stored.y) ? { x: stored.x, y: stored.y } : undefined
  return {
    enabled: stored.enabled !== false,
    progress: stored.progress === true,
    snap: stored.snap === true,
    autoHide: stored.autoHide !== false,
    center:
      coordinate(stored.centerX) && coordinate(stored.centerY)
        ? { x: stored.centerX, y: stored.centerY }
        : undefined,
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

// Legacy desktop.json stored the window origin and mirrored the artwork only at the left edge.
export function dock(area: Area, position?: Position) {
  const maxX = area.x + Math.max(0, area.width - petSize.width)
  const maxY = area.y + Math.max(0, area.height - petSize.height)
  const x = Math.max(area.x, Math.min(maxX, position?.x ?? maxX))
  const y = Math.max(area.y, Math.min(maxY, position?.y ?? maxY - 12))
  const edge: DesktopState['edge'] = x - area.x <= 22 ? 'left' : maxX - x <= 22 ? 'right' : null
  return { edge, position: { x: edge === 'left' ? area.x : edge === 'right' ? maxX : x, y } }
}

const inset = 62 // Half the 104px button plus the shadow margin.
const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value))

export function legacyCenter(area: Area, origin: Position): Position {
  const { position, edge } = dock(area, origin)
  return {
    x: position.x + (edge === 'left' ? inset : petSize.width - inset),
    y: position.y + petSize.height - inset
  }
}

// A handle press may start farther from the face than the margin at the edge.
// Keep 1:1 motion until the dock needs to flip, then taper the offset so the
// pointer's last reachable pixel places the face flush with that edge.
function handleCenter(area: Area, x: number, gripX: number) {
  if (!gripX) return x
  const pointer = x + gripX
  const remaining = gripX < 0 ? pointer - area.x : area.x + area.width - 1 - pointer
  const span = petSize.width / 2 - Math.abs(gripX)
  const excess = Math.max(0, Math.abs(gripX) - inset + 1)
  return x + Math.sign(gripX) * Math.round(excess * clamp(1 - remaining / span, 0, 1))
}

// Place the face first. The transparent window reserves room for the menu on the
// side with more space. Moving the window must never move the chosen face center.
export function placePet(area: Area, requested?: Position, snap = false, dragging = false, gripX = 0) {
  const left = area.x + inset
  const right = area.x + area.width - inset
  const top = area.y + inset
  const bottom = area.y + area.height - inset
  let x = clamp(handleCenter(area, requested?.x ?? right, gripX), left, right)
  const y = clamp(requested?.y ?? bottom - 12, top, bottom)
  if (snap && !dragging) {
    if (x - left <= 22) x = left
    else if (right - x <= 22) x = right
  }
  const edge: DesktopState['edge'] = x === left ? 'left' : x === right ? 'right' : null
  const below = y - top < bottom - y
  const width = Math.min(area.width, petSize.width)
  const height = Math.min(area.height, petSize.height)
  const offsetY = dragging ? Math.floor(height / 2) : below ? inset : height - inset
  const origin = {
    x: clamp(x - Math.floor(width / 2), area.x, area.x + area.width - width),
    y: clamp(y - offsetY, area.y, area.y + area.height - height)
  }
  return { center: { x, y }, origin, width, height, anchor: { x: x - origin.x, y: y - origin.y }, edge }
}
