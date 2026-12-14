import { roles, roleIds, stages, type Connector, type Role } from '../core/catalog'
import { stackFront } from '../core/traffic'
import type { Task } from '../core/runtime'
import type { toolkitLayout, Point, KitBox, Toolkit } from '../core/toolkits'

export type Stack = { front: Connector; kits: Toolkit[]; count: number }

export type Station = {
  id: string
  name: string
  point: Point
  members: Task[]
  role?: Role
  stage?: number
  worker?: boolean
  stack?: Stack
  kit?: KitBox
  aggregate?: boolean
  planned?: boolean
}
const layout: Point[] = [
  [160, 118],
  [475, 75],
  [800, 118],
  [870, 317],
  [662, 457],
  [315, 457],
  [98, 317]
]
const narrowStages: Point[] = [
  [110, 170],
  [280, 66],
  [450, 170],
  [464, 360],
  [380, 540],
  [172, 540],
  [91, 360]
]

const seating: Role[] = [
  'library',
  'insight',
  'inbox',
  'engineering',
  'observe',
  'platform',
  'batch',
  'release',
  'data',
  'quality'
]

export function roleOrder(directory: Map<Role, Toolkit[]>, monitoring: boolean) {
  return [...seating, ...roleIds.filter((role) => !seating.includes(role))].filter(
    (role) => !monitoring || role.startsWith('custom_') || directory.has(role)
  )
}

export function stageStations(narrow: boolean, groups: Map<string, Task[]>): Station[] {
  return stages.map((name, index) => ({
    id: 'stage' + index,
    name,
    stage: index,
    members: groups.get('stage' + index) ?? [],
    point: (narrow ? narrowStages : layout)[index]
  }))
}

export function stackedStations(
  desks: Role[],
  rows: number,
  narrow: boolean,
  groups: Map<string, Task[]>,
  selected: string,
  directory: Map<Role, Toolkit[]>
) {
  const nodes: Station[] = []
  desks.forEach((role, index) => {
    const left = index % 2 === 0
    const row = Math.floor(index / 2)
    const side = left ? -1 : 1
    const seats = left ? Math.ceil(desks.length / 2) : Math.floor(desks.length / 2)
    const spread = Math.min(2, (rows - 1) / Math.max(1, seats - 1))
    const offset = (rows - 1) / 2 + (row - (seats - 1) / 2) * spread
    const edge = Math.abs((offset / (rows - 1)) * 2 - 1)
    const kits = directory.get(role) ?? []
    const tools = kits.flatMap((kit) => kit.tools)
    const activeTools = tools.filter((tool) => groups.has(tool.id))
    const front = stackFront(tools, activeTools, selected)
    const all = activeTools.flatMap((tool) => groups.get(tool.id) ?? [])
    const origin: Point = narrow
      ? [250 + side * (164 - edge * 60), 61 + offset * 168]
      : [540 + side * (269 - edge * edge * 108), 85 + offset * 112]
    nodes.push({
      id: 'role:' + role,
      name: roles[role].title,
      point: origin,
      role,
      worker: true,
      members: all
    })
    if (!front) return
    const stack = tools.length > 1 || kits[0]?.path ? { front, kits, count: tools.length } : undefined
    const point: Point = narrow
      ? [origin[0], origin[1] + 88]
      : [540 + side * (436 - edge * edge * 106), origin[1]]
    nodes.push({
      id: stack ? 'stack:' + role : front.id,
      name: front.name,
      point,
      role,
      stack,
      aggregate: activeTools.length > 1,
      planned: tools.every((tool) => tool.planned),
      members: all
    })
  })
  return nodes
}

export function toolkitStations(plan: ReturnType<typeof toolkitLayout>, groups: Map<string, Task[]>) {
  const nodes: Station[] = []
  for (const { role, kits, point } of plan.branches) {
    const boxes = kits.map((kit) => ({
      kit,
      role,
      id: kit.id,
      name: kit.path,
      point: kit.point,
      members: kit.tools.flatMap((tool) => groups.get(tool.id) ?? [])
    }))
    nodes.push(
      {
        id: 'role:' + role,
        role,
        worker: true,
        point,
        name: roles[role].title,
        members: boxes.flatMap((box) => box.members)
      },
      ...boxes
    )
  }
  return nodes
}

export function trunk([cx, cy]: Point, [x, y]: Point) {
  return `M${cx} ${cy} H38 Q14 ${cy} 14 ${cy + 24} V${y - 18} Q14 ${y} 32 ${y} H${x}`
}

export function link(from: Point, to: Point, child: boolean, system: boolean, halfWidth = 78) {
  const [ax, ay] = from
  const [bx, by] = to
  if (child) {
    const port = bx + Math.sign(ax - bx) * halfWidth
    const middle = (ax + port) / 2
    return 'M' + from + ' C' + [middle, ay] + ' ' + [middle, by] + ' ' + [port, by]
  }
  if (system)
    return 'M' + from + ' C' + [ax + (bx - ax) * 0.54, ay] + ' ' + [bx - (bx - ax) * 0.38, by] + ' ' + to
  return (
    'M' +
    from +
    ' C' +
    [ax + (bx - ax) * 0.42, ay + (by - ay) * 0.35] +
    ' ' +
    [bx - (bx - ax) * 0.42, by] +
    ' ' +
    to
  )
}
