import { cell, toolPoint, type KitBox, type Point, type toolkitLayout } from '../core/toolkits'

export const limit = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value))
export const coords = (point: Point) => 'translate(' + point.join(' ') + ')'

// Each layout keeps its own node positions. Preserve the keys of earlier versions.
export function dimensions(
  narrow: boolean,
  system: boolean,
  rows: number,
  plan?: ReturnType<typeof toolkitLayout>
) {
  const layout = { narrow, system, spread: !!plan }
  if (plan) {
    const { width, height, center } = plan
    return {
      ...layout,
      width,
      height,
      center,
      radius: narrow ? 60 : 80,
      prefix: 'full:' + width + ':' + height + ':',
      maxZoom: Math.max(4, Math.ceil(height / 350), Math.ceil(width / 450))
    }
  }
  if (system) {
    const width = narrow ? 560 : 960
    const center: Point = narrow ? [280, 337] : [480, 265]
    return {
      ...layout,
      width,
      height: narrow ? 670 : 554,
      center,
      radius: 59,
      prefix: width + ':0:',
      maxZoom: 2
    }
  }
  const width = narrow ? 500 : 1080
  const center: Point = narrow ? [250, 61 + (rows - 1) * 84] : [540, 85 + (rows - 1) * 56]
  return {
    ...layout,
    width,
    height: narrow ? rows * 168 + 14 : rows * 112 + 68,
    center,
    radius: narrow ? 77 : 95,
    prefix: width + ':' + rows + ':',
    maxZoom: 2
  }
}

export type Dimensions = ReturnType<typeof dimensions>
export type View = { zoom: number; pan: Point }

// Ignore malformed preferences rather than losing an entire canvas to one bad coordinate.
export function restorePositions(value: unknown): Record<string, Point> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
  return Object.fromEntries(
    Object.entries(value).filter(
      ([, point]) => Array.isArray(point) && point.length === 2 && point.every(Number.isFinite)
    )
  )
}

// The world point under the cursor stays fixed while zooming.
export function zoomAround(view: View, zoom: number, [cx, cy]: Point, [x, y]: Point): View {
  const ratio = zoom / view.zoom
  return {
    zoom,
    pan: [view.pan[0] * ratio + (x - cx) * (1 - ratio), view.pan[1] * ratio + (y - cy) * (1 - ratio)]
  }
}

export function kitView(
  { width, height, maxZoom }: Dimensions,
  kit: KitBox,
  [x, y]: Point,
  readable: number,
  toolId?: string
): View {
  const fit = Math.min(width / (kit.width + 80), height / (kit.height + 80))
  const zoom = Math.min(maxZoom, Math.max(toolId ? readable : 1, Math.min(fit, readable * 1.25)))
  // Large toolkits may extend beyond the viewport at a legible zoom. Center the exact match.
  const index = toolId && fit < zoom ? kit.tools.findIndex((tool) => tool.id === toolId) : -1
  if (index >= 0) {
    const [dx, dy] = toolPoint(kit, index)
    x += dx + cell.width / 2
    y += dy + cell.height / 2
  }
  return { zoom, pan: [(width / 2 - x) * zoom, (height / 2 - y) * zoom] }
}
