import { roleOf, type Connector, type Role } from './catalog'

export type Point = [number, number]
export type Toolkit = { id: string; role: Role; path: string; tools: Connector[] }
export type KitBox = Toolkit & {
  point: Point
  width: number
  height: number
  columns: number
  header: number
  rail: number
  padding: number
}
export type Branch = { role: Role; point: Point; kits: KitBox[] }

// A secondary role gets its own view of the kit. Neither titles nor translated paths are IDs.
export function toolkitsFor(tools: Connector[]) {
  const result = new Map<Role, Toolkit[]>()
  const kits = new Map<string, Toolkit>()
  for (const tool of tools) {
    const role = roleOf(tool)
    const id = 'kit:' + role + ':' + (tool.kitId ?? 'default')
    let kit = kits.get(id)
    if (!kit) {
      kit = { id, role, path: tool.group?.join(' / ') ?? '', tools: [] }
      kits.set(id, kit)
      const list = result.get(role) ?? []
      list.push(kit)
      result.set(role, list)
    }
    kit.tools.push(tool)
  }
  return result
}

export const cell = { width: 148, height: 36, gap: 6, padding: 10 }
export function toolPoint(kit: KitBox, index: number): Point {
  return [
    -kit.width / 2 + kit.padding + kit.rail + (index % kit.columns) * (cell.width + cell.gap),
    -kit.height / 2 + kit.padding + kit.header + Math.floor(index / kit.columns) * (cell.height + cell.gap)
  ]
}

// Balance the two sides by measured height. Activity and selection never reorder the graph.
export function toolkitLayout(order: Role[], directory: Map<Role, Toolkit[]>, narrow: boolean) {
  const dense = !narrow && [...directory.values()].flat().length > 12
  const lanes = [0, 0]
  const margin = narrow ? 12 : dense ? 14 : 20
  const inset = narrow ? 162 : dense ? 248 : 274
  const spacing = dense ? 7 : 12
  const deskGap = dense ? 16 : 23
  const padding = dense ? 6 : cell.padding
  const topMargin = narrow ? 181 : margin
  let extent = 0
  const roles = order.map((role) => {
    const kits = directory.get(role) ?? []
    const boxes = kits.map((kit) => {
      const count = kit.tools.length
      const columns = Math.min(count, narrow ? 2 : dense || count >= 10 ? 4 : count >= 5 ? 3 : 2)
      const caption = kit.path || kits.length > 1
      const rail = caption && dense ? 132 : 0
      const header = caption && !rail ? 29 : 0
      const size = (n: number, length: number) => n * (length + cell.gap) - cell.gap + 2 * padding
      const width = size(columns, cell.width) + rail
      const height = size(Math.ceil(count / columns), cell.height) + header
      extent = Math.max(extent, width)
      return { ...kit, width, height, columns, header, rail, padding }
    })
    const content = boxes.reduce((sum, box) => sum + box.height + spacing, 0) - spacing
    const span = Math.max(108, content)
    const lane = narrow || lanes[0] <= lanes[1] ? 0 : 1
    lanes[lane] += span + deskGap
    return { role, boxes, lane, span, content }
  })
  const width = narrow ? Math.max(400, inset + extent + margin) : Math.max(950, (inset + extent + margin) * 2)
  const height = Math.max(narrow ? 604 : 500, Math.max(...lanes) - deskGap + topMargin + margin)
  const center: Point = [width / 2, narrow ? 70 : height / 2]
  const counts = lanes.map((_, lane) => roles.filter((row) => row.lane === lane).length)
  const gaps = lanes.map((used, lane) =>
    Math.min(110, (height - topMargin - margin - used + deskGap) / Math.max(1, counts[lane] - 1))
  )
  const offsets = lanes.map(
    (used, lane) =>
      topMargin + (height - topMargin - margin - used + deskGap - gaps[lane] * (counts[lane] - 1)) / 2
  )
  const branches: Branch[] = roles.map(({ role, boxes, lane, span, content }) => {
    const side = lane ? 1 : -1
    const y = offsets[lane] + span / 2
    offsets[lane] += span + deskGap + gaps[lane]
    const point: Point = [narrow ? 82 : center[0] + side * (inset - 101), y]
    let top = y - content / 2
    const kits = boxes.map((box): KitBox => {
      const x = narrow ? inset + box.width / 2 : center[0] + side * (inset + box.width / 2)
      const point: Point = [x, top + box.height / 2]
      top += box.height + spacing
      return { ...box, point }
    })
    return { role, point, kits }
  })
  return { width, height, center, branches }
}
