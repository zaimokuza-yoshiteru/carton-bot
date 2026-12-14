import { useRef, useState, type FocusEvent, type PointerEvent, type WheelEvent } from 'react'
import { read, save } from '../client'
import type { KitBox, Point } from '../core/toolkits'
import type { Station } from './layout'
import { coords, kitView, limit, restorePositions, zoomAround, type Dimensions, type View } from './geometry'

type Drag = {
  pointerId: number
  id: string
  from: Point
  origin: Point
  moved: boolean
  point?: Point
}

const initial: View = { zoom: 1, pan: [0, 0] }

export function useViewport(bounds: Dimensions, nodes: Map<string, Station>, positionsKey: string) {
  const { width, height, center, prefix, maxZoom } = bounds
  const midpoint: Point = [width / 2, height / 2]
  const drawing = useRef<SVGSVGElement>(null)
  const drag = useRef<Drag | null>(null)
  const [saved, setSaved] = useState(() => restorePositions(read(positionsKey, {})))
  const [preview, setPreview] = useState<{ id: string; point: Point }>()
  const [{ zoom, pan }, setView] = useState(initial)

  function position(id: string): Point {
    if (preview?.id === id) return preview.point
    return saved[prefix + id] ?? nodes.get(id)?.point ?? center
  }

  function toPoint(event: PointerEvent | WheelEvent): Point {
    const point = new DOMPoint(event.clientX, event.clientY).matrixTransform(
      drawing.current!.getScreenCTM()!.inverse()
    )
    return [point.x, point.y]
  }

  function start(event: PointerEvent, id = '') {
    if (event.button !== 0 || !event.isPrimary) return
    event.stopPropagation()
    event.preventDefault()
    drawing.current!.setPointerCapture(event.pointerId)
    drag.current = {
      pointerId: event.pointerId,
      id,
      from: toPoint(event),
      origin: id ? position(id) : pan,
      moved: false
    }
  }

  function move(event: PointerEvent, [px, py]: Point) {
    const action = drag.current
    if (!action || action.pointerId !== event.pointerId) return false
    const [dx, dy] = [px - action.from[0], py - action.from[1]]
    if (!action.moved && Math.hypot(dx, dy) < 5) return false
    action.moved = true
    const { origin, id } = action
    if (!id) {
      setView({ zoom, pan: [origin[0] + dx, origin[1] + dy] })
    } else {
      const box = nodes.get(id)?.kit
      const padX = box ? box.width / 2 + 6 : bounds.spread ? 56 : 90
      const padY = box ? box.height / 2 + 6 : 64
      action.point = [
        limit(origin[0] + dx / zoom, padX, width - padX),
        limit(origin[1] + dy / zoom, padY, height - (box ? padY : 85))
      ]
      setPreview({ id, point: action.point })
    }
    return true
  }

  function commit(positions: Record<string, Point>) {
    setSaved(positions)
    save(positionsKey, positions)
  }

  // A cancelled drag leaves the previous layout untouched, including on touch screens.
  function cancel() {
    drag.current = null
    setPreview(undefined)
  }

  function end(event: PointerEvent) {
    const action = drag.current
    if (!action || action.pointerId !== event.pointerId) return
    cancel()
    if (action.point) commit({ ...saved, [prefix + action.id]: action.point })
    else if (action.id && !action.moved) return action.id
  }

  function fit() {
    cancel()
    setView(initial)
  }

  function reset() {
    fit()
    commit(Object.fromEntries(Object.entries(saved).filter(([key]) => !key.startsWith(prefix))))
  }

  function scale(value: number, anchor: Point = midpoint) {
    setView((view) => zoomAround(view, limit(value, 0.6, maxZoom), midpoint, anchor))
  }

  function focusBox(kit: KitBox, toolId?: string) {
    const readable = 1 / (drawing.current?.getScreenCTM()?.a ?? 1)
    setView(kitView(bounds, kit, position(kit.id), readable, toolId))
  }

  // Tab can reach a node clipped by a zoomed SVG. Native scrolling cannot reveal it.
  function reveal(event: FocusEvent<SVGSVGElement>) {
    const target = event.target
    if (!target.matches(':focus-visible')) return
    const svg = event.currentTarget
    const area = svg.getBoundingClientRect()
    const item = target.getBoundingClientRect()
    if (
      item.left >= area.left &&
      item.right <= area.right &&
      item.top >= area.top &&
      item.bottom <= area.bottom
    )
      return
    const unit = svg.getScreenCTM()?.a
    if (!unit) return
    const dx = (area.left + area.width / 2 - item.left - item.width / 2) / unit
    const dy = (area.top + area.height / 2 - item.top - item.height / 2) / unit
    setView({ zoom, pan: [pan[0] + dx, pan[1] + dy] })
  }

  const transform =
    coords(pan) + coords(midpoint) + ' scale(' + zoom + ') ' + coords([-midpoint[0], -midpoint[1]])
  return {
    drawing,
    zoom,
    pan,
    transform,
    position,
    start,
    move,
    end,
    cancel,
    fit,
    reset,
    scale,
    focusBox,
    toPoint,
    reveal
  }
}
