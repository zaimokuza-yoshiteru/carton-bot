import {
  useMemo,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent
} from 'react'
import {
  Blocks,
  Layers,
  UnfoldHorizontal,
  Maximize2,
  Minimize2,
  Search,
  LocateFixed,
  Focus,
  Minus,
  Network as NetworkIcon,
  Plus,
  RotateCcw,
  ChevronLeft,
  ChevronRight,
  ChevronDown,
  Check,
  X,
  Upload,
  Settings2
} from 'lucide-react'
import { connectors, roleIds, toolCount, toolsFor, roles, stages, type Role } from './core/catalog'
import { last, taskLabel, active, type Status, type Task } from './core/runtime'
import { Grok } from './avatars/Grok'
import { Icon, stageIcons } from './icons'
import { Crew, ToolMark } from './Crew'
import { PetSetup, PetVideo, usePet } from './avatars/Pet'
import { KitMenu, KitNode, StackLabel, compact, units, toolkitCount, type Stack } from './Toolkits'
import {
  toolkitLayout,
  toolkitsFor,
  toolPoint,
  cell,
  type Toolkit,
  type KitBox,
  type Point
} from './core/toolkits'
import PaperField from './PaperField'
import { owner, pathFor, stackFront, signal, traffic, workload } from './core/traffic'
import { read, save } from './client'
import { groupKey, idle, monitoring } from './monitor'
import { playback, type Playback } from './core/playback'
import { messages } from './i18n'
import zh from './locales/zh/network'
import en from './locales/en/network'

const t = messages(zh, en)

type Props = {
  selectedIds: ReadonlySet<string>
  light: boolean
  tasks: Task[]
  paused: boolean
  replay?: boolean
  inspect: (id: string) => void
  focus: (id: string) => void
}
type Station = {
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
const limit = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value))
const coords = (point: Point) => 'translate(' + point.join(' ') + ')'
const actions = [
  'collecting',
  'buildingContext',
  'analyzing',
  'awaitingApproval',
  'runningTool',
  'verifying',
  'archiving'
] as const

const traceCount = (count: number) => t(count === 1 ? 'trace' : 'traces', { count })
const roleCount = (role: Role) => {
  const count = toolCount(toolsFor(role))
  return t(count === 1 ? 'oneTool' : 'tools', { count })
}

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

function workspace(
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
    const tools = toolsFor(role)
    const activeTools = tools.filter((tool) => groups.has(tool.id))
    const kits = directory.get(role) ?? []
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

function spreadNetwork(plan: ReturnType<typeof toolkitLayout>, groups: Map<string, Task[]>) {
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

function trunk([cx, cy]: Point, [x, y]: Point) {
  return `M${cx} ${cy} H38 Q14 ${cy} 14 ${cy + 24} V${y - 18} Q14 ${y} 32 ${y} H${x}`
}

function link(from: Point, to: Point, child: boolean, system: boolean, halfWidth = 78) {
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

function Thread({
  path,
  busy,
  running,
  primary,
  tone,
  parcel
}: {
  path: string
  busy: boolean
  running: boolean
  primary: boolean
  tone: string
  parcel: boolean
}) {
  const state = !busy ? 'idle' : running ? 'live' : 'held'
  return (
    <g
      className={'thread ' + state + (primary ? ' primary-path' : '')}
      style={{ '--role': tone } as CSSProperties}
    >
      <path d={path} className="thread-base" />
      {running && (
        <>
          <path d={path} pathLength="100" className="shuttle" />
          {parcel ? (
            <g className="package" style={{ offsetPath: 'path("' + path + '")' }}>
              <path
                d="M-9 -5L0 -10L9 -5V6L0 11L-9 6Z"
                fill="currentColor"
                stroke="var(--void)"
                strokeWidth="1.2"
              />
              <path d="M-9 -5L0 -10L9 -5L0 0Z" fill="#ffffff72" />
              <path d="M-9 -5L0 0V11L-9 6Z" fill="#15151d39" />
              <path d="M-4.5 -7.5L4.5 -2.5V2" stroke="#fff1ce" strokeWidth="3" fill="none" />
            </g>
          ) : (
            <path d={path} pathLength="100" className="shuttle-tip" />
          )}
        </>
      )}
    </g>
  )
}

function useNetworkPlayback(tasks: Task[], enabled: boolean) {
  const latest = useRef<Playback | undefined>(undefined)
  const [frame, setFrame] = useState<Playback>()
  useLayoutEffect(() => {
    if (!enabled) {
      latest.current = undefined
      setFrame(undefined)
      return
    }
    let timer: number | undefined
    function render() {
      window.clearTimeout(timer)
      const next = playback(latest.current, tasks, Date.now(), document.hidden)
      latest.current = next
      setFrame(next)
      if (next.nextAt !== undefined) timer = window.setTimeout(render, Math.max(0, next.nextAt - Date.now()))
    }
    render()
    document.addEventListener('visibilitychange', render)
    return () => {
      window.clearTimeout(timer)
      document.removeEventListener('visibilitychange', render)
    }
  }, [tasks, enabled])
  return enabled ? frame : undefined
}

const tagPrefix: Record<Status, string> = {
  running: 'CB-',
  waiting: 'Ⅱ ',
  completed: '✓ ',
  rejected: '× ',
  blocked: '! ',
  failed: '! '
}

export default function Network({
  selectedIds,
  light,
  tasks: liveTasks,
  paused,
  inspect,
  focus,
  replay
}: Props) {
  const frame = useNetworkPlayback(liveTasks, monitoring && !replay)
  const tasks = frame?.tasks ?? liveTasks
  const primaryId = selectedIds.values().next().value
  const selectedTask = liveTasks.find((item) => item.id === primaryId) ?? idle
  const task = tasks.find((item) => item.id === primaryId) ?? selectedTask
  const chosen = (item: Task) => selectedIds.has(item.id)
  const visible = (item: Task) => active(item) || !!frame?.lingering.has(item.id)
  const [full, setFull] = useState(() => read<boolean>('network.expanded', false) === true)
  const [kitMenu, setKitMenu] = useState<Role | 'all'>()
  const [wide, setWide] = useState(false)
  const findButton = useRef<HTMLButtonElement>(null)
  const positionsKey = monitoring ? groupKey + '.positions' : 'positions.v4'

  const [system, setSystem] = useState(false)
  const spread = full && !system
  const [avatar, setAvatar] = useState(() => read('avatar.v2', 'grok'))
  const [expanded, setExpanded] = useState('')
  const [hoverRole, setHoverRole] = useState<Role>()
  const [spin, setSpin] = useState(0)
  const pointer = useRef<Point | null>(null)
  const bot = useRef<SVGGElement>(null)
  const { clips, setClips } = usePet()
  const [configurePet, setConfigurePet] = useState(false)
  const [pick, setPick] = useState(false)
  const [narrow, setNarrow] = useState(window.innerWidth <= 620)
  const [zoom, setZoom] = useState(1)
  const [pan, setPan] = useState<Point>([0, 0])
  const [saved, setSaved] = useState<Record<string, Point>>(() => read(positionsKey, {}))
  const drawing = useRef<SVGSVGElement>(null)
  useEffect(() => {
    const media = window.matchMedia('(max-width:620px)')
    const resize = () => {
      setNarrow(media.matches)
      fit()
    }
    media.addEventListener('change', resize)
    return () => media.removeEventListener('change', resize)
  }, [])
  const directory = useMemo(() => toolkitsFor(connectors), [connectors])
  const order = useMemo(
    () =>
      [...seating, ...roleIds.filter((role) => !seating.includes(role))].filter(
        (role) => !monitoring || role.startsWith('custom_') || directory.has(role)
      ),
    [directory]
  )
  const plan = useMemo(
    () => (spread ? toolkitLayout(order, directory, narrow) : undefined),
    [order, directory, narrow, spread]
  )
  const pageCount = order.length <= 12 ? 1 : Math.ceil(order.length / 10)
  const [bank, setBank] = useState(0)
  const focusedRole = owner(task)
  const focusedPage = focusedRole ? Math.floor(order.indexOf(focusedRole) / 10) : 0
  const lastCount = useRef(order.length)
  const page = Math.min(bank, pageCount - 1)
  const desks = pageCount === 1 ? order : order.slice(page * 10, page * 10 + 10)
  const rows = Math.max(5, Math.ceil(desks.length / 2))
  useEffect(() => {
    if (lastCount.current < order.length) {
      setBank(pageCount - 1)
      fit()
    } else if (lastCount.current > order.length) setBank(page)
    lastCount.current = order.length
  }, [order.length, pageCount, page])
  const center: Point = plan
    ? plan.center
    : system
      ? narrow
        ? [280, 337]
        : [480, 265]
      : narrow
        ? [250, 61 + (rows - 1) * 84]
        : [540, 85 + (rows - 1) * 56]
  const width = plan ? plan.width : system ? (narrow ? 560 : 960) : narrow ? 500 : 1080
  const height = plan
    ? plan.height
    : system
      ? narrow
        ? 670
        : 554
      : narrow
        ? rows * 168 + 14
        : rows * 112 + 68
  const viewport: Point = [width / 2, height / 2]
  const radius = spread ? (narrow ? 60 : 80) : system ? 59 : narrow ? 77 : 95
  const layoutPrefix = spread ? 'full:' + width + ':' + height + ':' : width + ':' + (system ? 0 : rows) + ':'
  const layoutKey = (id: string) => layoutPrefix + id
  const drag = useRef<{ id: string; from: Point; origin: Point; moved: boolean } | null>(null)
  const current = last(task)
  const groups = traffic(tasks, selectedIds, system, frame?.lingering)
  const selected = pathFor(task, system).at(-1) ?? 'bot'
  const nodes: Station[] = plan
    ? spreadNetwork(plan, groups)
    : system
      ? stages.map((name, index) => ({
          id: 'stage' + index,
          name,
          stage: index,
          members: groups.get('stage' + index) ?? [],
          point: (narrow ? narrowStages : layout)[index]
        }))
      : workspace(desks, rows, narrow, groups, selected, directory)
  const byNode = new Map(nodes.map((node) => [node.id, node]))
  const boxes = plan?.branches.flatMap((branch) => branch.kits)
  const currentKit = boxes?.find((box) => box.tools.some((tool) => tool.id === selected))
  const position = (id: string): Point => saved[layoutKey(id)] ?? byNode.get(id)?.point ?? center
  const direction = nodes.find(
    (node) => node.id === selected || (node.worker && node.members.includes(task))
  )?.role
  const [left, top] = position(direction ? 'role:' + direction : selected)
  const activeJobs = liveTasks.filter(active)
  const showingStep = current.sequence !== last(selectedTask).sequence
  const parallel =
    (!system || !task.id) && activeJobs.length > 0 && (activeJobs.length > 1 || !active(selectedTask))
  const status = !liveTasks.length
    ? t('awaitingSource')
    : paused
      ? t('paused')
      : showingStep
        ? t('replayingAction', { action: t(actions[task.steps[current.index].stage]) })
        : !activeJobs.length && frame?.replaying
          ? t('stepReplay')
          : parallel || !task.id
            ? workload(activeJobs)
            : current.status === 'running'
              ? t(actions[task.steps[current.index].stage])
              : taskLabel(task)
  const statusWidth = limit(units(status) * 9 + 44, 116, narrow ? 162 : 188)
  const moving = parallel
    ? activeJobs.some((item) => last(item).status === 'running')
    : current.status === 'running'
  const clip = moving ? clips.working : activeJobs.length ? clips.waiting : clips.idle
  const pet = avatar === 'pet' && clips.idle ? (clip ?? clips.idle) : undefined
  function chooseAvatar(id: string) {
    setAvatar(id)
    save('avatar.v2', id)
    setPick(false)
  }
  const shared =
    byNode.get(expanded) ??
    (spread && groups.has(expanded)
      ? {
          name: connectors.find((tool) => tool.id === expanded)?.name ?? '',
          aggregate: false,
          role: undefined,
          members: groups.get(expanded)!
        }
      : undefined)
  // The map prioritizes selected tasks. Keep the picker rows still while toggling them.
  const sharedTasks = shared ? [...shared.members].sort((a, b) => b.number - a.number) : []
  const aim = Math.atan2(top - center[1], left - center[0])
  function look(angle: number) {
    bot.current?.style.setProperty('--eye-x', Math.cos(angle) * 17 + 'px')
    bot.current?.style.setProperty('--eye-y', Math.sin(angle) * 14 + 'px')
  }
  useEffect(() => look(aim), [current.eventId, aim, system, width])
  function toPoint(event: { clientX: number; clientY: number }): Point {
    const point = new DOMPoint(event.clientX, event.clientY).matrixTransform(
      drawing.current!.getScreenCTM()!.inverse()
    )
    return [point.x, point.y]
  }
  function open(id: string) {
    setExpanded('')
    setPick(false)
    const node = byNode.get(id)
    if (node?.stack) {
      setKitMenu(kitMenu === node.role ? undefined : node.role)
    } else if (node?.kit) {
      focusBox(node.kit)
    } else {
      setKitMenu(undefined)
      inspect(id)
    }
  }
  function choose(id: string, members: Task[]) {
    setKitMenu(undefined)
    setPick(false)
    if (members.length > 1) setExpanded(expanded === id ? '' : id)
    else if (members[0]) {
      setExpanded('')
      focus(members[0].id)
    }
  }
  function closeMenu() {
    setKitMenu(undefined)
    if (kitMenu === 'all') return findButton.current?.focus({ preventScroll: true })
    drawing.current
      ?.querySelector<SVGGElement>('.kit-stack .station-target[aria-expanded="true"]')
      ?.focus({ preventScroll: true })
  }
  function start(event: PointerEvent, id = '') {
    if (event.button !== 0) return
    event.stopPropagation()
    event.preventDefault()
    setExpanded('')
    setPick(false)
    if (!byNode.get(id)?.stack) setKitMenu(undefined)
    drawing.current!.setPointerCapture(event.pointerId)
    drag.current = { id, from: toPoint(event), origin: id ? position(id) : pan, moved: false }
  }
  function move(event: PointerEvent) {
    const [px, py] = toPoint(event)
    if (!paused) look(Math.atan2(py - center[1] - pan[1], px - center[0] - pan[0]))
    const currentDrag = drag.current
    if (!currentDrag) return
    const [dx, dy] = [px - currentDrag.from[0], py - currentDrag.from[1]]
    if (!currentDrag.moved && Math.hypot(dx, dy) < 5) return
    currentDrag.moved = true
    if (kitMenu) setKitMenu(undefined)
    const { origin, id } = currentDrag
    if (!id) return setPan([origin[0] + dx, origin[1] + dy])
    const box = byNode.get(id)?.kit
    const padX = box ? box.width / 2 + 6 : spread ? 56 : 90,
      padY = box ? box.height / 2 + 6 : 64
    setSaved({
      ...saved,
      [layoutKey(id)]: [
        limit(origin[0] + dx / zoom, padX, width - padX),
        limit(origin[1] + dy / zoom, padY, height - (box ? padY : 85))
      ]
    })
  }
  function end() {
    const movement = drag.current
    drag.current = null
    if (!movement?.id) return
    if (movement.moved) save(positionsKey, saved)
    else open(movement.id)
  }
  function fit() {
    setZoom(1)
    setPan([0, 0])
  }
  // Focus can fall back to the document after closing a tool or character dialog.
  useEffect(() => {
    if (!wide) return
    function restore(event: KeyboardEvent) {
      if (event.key !== 'Escape' || event.defaultPrevented || document.querySelector('dialog[open]')) return
      event.preventDefault()
      setWide(false)
      fit()
    }
    document.addEventListener('keydown', restore)
    return () => document.removeEventListener('keydown', restore)
  }, [wide])
  const maxZoom = spread ? Math.max(4, Math.ceil(height / 350), Math.ceil(width / 450)) : 2
  function scale(value: number, anchor: Point = viewport) {
    const next = limit(value, 0.6, maxZoom)
    const ratio = next / zoom
    setPan([0, 1].map((i) => pan[i] * ratio + (anchor[i] - viewport[i]) * (1 - ratio)) as Point)
    setZoom(next)
  }
  function locate(id: string) {
    const kit = boxes?.find((box) => box.tools.some((tool) => tool.id === id))
    if (!kit) return
    focusBox(kit, id)
    const target = drawing.current?.querySelector<SVGGElement>('[data-tool="' + id + '"] .station-target')
    target?.focus({ preventScroll: true })
  }
  function focusBox(kit: KitBox, id?: string) {
    const scaleToFit = Math.min(width / (kit.width + 80), height / (kit.height + 80))
    const readable = 1 / (drawing.current?.getScreenCTM()?.a ?? 1)
    const next = Math.min(maxZoom, Math.max(id ? readable : 1, Math.min(scaleToFit, readable * 1.25)))
    const [x, y] = position(kit.id)
    const [dx, dy] =
      id && scaleToFit < next
        ? toolPoint(
            kit,
            kit.tools.findIndex((tool) => tool.id === id)
          ).map((v, i) => v + (i ? cell.height : cell.width) / 2)
        : [0, 0]
    setPan([(viewport[0] - x - dx) * next, (viewport[1] - y - dy) * next])
    setZoom(next)
    setKitMenu(undefined)
    setExpanded('')
  }
  function changeMode(next: boolean) {
    if (!next) setWide(false)
    setFull(next)
    save('network.expanded', next)
    changeView(false)
    if (!next && focusedRole && pageCount > 1) setBank(focusedPage)
  }
  function changeView(showStages: boolean) {
    setKitMenu(undefined)
    setHoverRole(undefined)
    if (showStages) setWide(false)
    setSystem(showStages)
    setExpanded('')
    setPick(false)
    fit()
  }
  return (
    <section
      className={
        'network' + (system ? ' architecture' : spread ? ' spread' : ' stacked') + (wide ? ' enlarged' : '')
      }
      onPointerMove={(event) => {
        const bounds = event.currentTarget.getBoundingClientRect()
        pointer.current = [event.clientX - bounds.left, event.clientY - bounds.top]
      }}
      onPointerLeave={() => {
        pointer.current = null
        setHoverRole(undefined)
        look(aim)
      }}
      onKeyDown={(event) => {
        if (event.key === 'Escape' && (pick || expanded || kitMenu)) {
          if (kitMenu) closeMenu()
          event.preventDefault()
          setPick(false)
          setExpanded('')
        }
      }}
    >
      <PaperField paused={paused} muted={system || spread} light={light} pointer={pointer} />
      <div className="mapbar">
        <div className="switch">
          <button aria-pressed={!system} onClick={() => changeView(false)}>
            <NetworkIcon />
            {t('network')}
          </button>
          <button aria-pressed={system} onClick={() => changeView(true)}>
            <Blocks />
            {t('architecture')}
          </button>
        </div>
        <div className="map-actions">
          {!system && (
            <div className="switch kit-switch" role="group" aria-label={t('layout')}>
              <button
                aria-pressed={!full}
                aria-label={t('stack')}
                title={t('stackHint')}
                onClick={() => changeMode(false)}
              >
                <Layers />
                <span>{t('stack')}</span>
              </button>
              <button
                aria-pressed={full}
                aria-label={t('expandAll')}
                title={t('expandHint')}
                onClick={() => changeMode(true)}
              >
                <UnfoldHorizontal />
                <span>{t('expandAll')}</span>
              </button>
            </div>
          )}
          <button
            className="picker"
            aria-label={t('switchAvatar')}
            aria-expanded={pick}
            onClick={() => {
              setKitMenu(undefined)
              setPick(!pick)
              setExpanded('')
            }}
          >
            {pet ? (
              <span className="character">
                <PetVideo file={pet} paused={paused} />
              </span>
            ) : (
              <span className="character">
                <Grok />
              </span>
            )}
            <ChevronDown />
          </button>
        </div>
        {pick && (
          <div className="avatars pop">
            <div className="row">
              <strong>{t('switchAvatar')}</strong>
              <button className="square" aria-label={t('closeAvatars')} onClick={() => setPick(false)}>
                <X />
              </button>
            </div>
            <button aria-pressed={!pet} onClick={() => chooseAvatar('grok')}>
              <span className="character">
                <Grok />
              </span>
              {t('inkball')}
              {!pet && <Check />}
            </button>
            <div className="pet-option">
              <button
                aria-pressed={!!pet}
                onClick={() => {
                  if (clips.idle) chooseAvatar('pet')
                  else {
                    setPick(false)
                    setConfigurePet(true)
                  }
                }}
              >
                {clips.idle ? (
                  <span className="character">
                    <PetVideo file={clips.idle} paused={paused} />
                  </span>
                ) : (
                  <span className="pet-add">
                    <Upload />
                  </span>
                )}
                <span>
                  {t('petName')}
                  <small>{clips.idle ? t('localAnimation') : t('importMedia')}</small>
                </span>
                {pet && <Check />}
              </button>
              {clips.idle && (
                <button
                  className="square"
                  aria-label={t('configurePet')}
                  title={t('configurePet')}
                  onClick={() => {
                    setPick(false)
                    setConfigurePet(true)
                  }}
                >
                  <Settings2 />
                </button>
              )}
            </div>
          </div>
        )}
        {shared && sharedTasks.length > 0 && (
          <div className="pop group-pop">
            <div className="row">
              <strong>
                {shared.aggregate ? roles[shared.role!].title : shared.name} ·{' '}
                {traceCount(sharedTasks.length)}
              </strong>
              <button className="square" aria-label={t('closeTasks')} onClick={() => setExpanded('')}>
                <X />
              </button>
            </div>
            {sharedTasks.map((item) => (
              <button key={item.id} aria-pressed={chosen(item)} onClick={() => focus(item.id)}>
                <i style={{ background: signal(item) }} />
                <code>{item.id}</code>
                {last(item).title}
                {chosen(item) && <Check />}
              </button>
            ))}
          </div>
        )}
      </div>
      {kitMenu === 'all' && boxes ? (
        <KitMenu kits={boxes} right={false} groups={groups} open={locate} close={closeMenu} />
      ) : (
        kitMenu &&
        kitMenu !== 'all' &&
        directory.has(kitMenu) && (
          <KitMenu
            key={kitMenu}
            role={kitMenu}
            kits={directory.get(kitMenu)!}
            right={position('stack:' + kitMenu)[0] > center[0]}
            open={open}
            close={closeMenu}
            groups={groups}
          />
        )
      )}
      <svg
        ref={drawing}
        className="drawing"
        viewBox={'0 0 ' + width + ' ' + height}
        aria-label={t('dragNetwork')}
        onPointerDown={(event) => start(event)}
        onPointerMove={move}
        onPointerUp={end}
        onPointerCancel={() => (drag.current = null)}
        onWheel={(event) => scale(zoom * (event.deltaY < 0 ? 1.12 : 1 / 1.12), toPoint(event))}
      >
        <defs>
          <radialGradient id="bloom">
            <stop stopColor="white" stopOpacity=".75" />
            <stop offset="1" stopColor="white" stopOpacity="0" />
          </radialGradient>
          <mask id="halo">
            <circle r="110" fill="url(#bloom)" />
          </mask>
        </defs>
        <g
          key={width}
          transform={
            coords(pan) + coords(viewport) + ' scale(' + zoom + ') ' + coords([-viewport[0], -viewport[1]])
          }
        >
          {nodes.map((node) => {
            const child = !system && !node.worker
            if (child && narrow && !spread) return null
            const parent = child ? position('role:' + node.role) : center
            const [x, y] = position(node.id)
            const busy = node.members.some(visible)
            const primary = node.members.some(chosen)
            const running = node.members.some((member) => last(member).status === 'running')
            const tone = node.role
              ? roles[node.role].tone
              : node.members.length
                ? signal(node.members[0])
                : 'currentColor'
            return (
              <Thread
                key={node.id}
                path={
                  spread && narrow && node.worker
                    ? trunk(center, [x, y])
                    : link(
                        parent,
                        position(node.id),
                        child,
                        system,
                        node.kit ? node.kit.width / 2 : undefined
                      )
                }
                busy={busy}
                running={running}
                primary={primary || (!!node.role && hoverRole === node.role)}
                tone={tone}
                parcel={!!node.worker || system}
              />
            )
          })}
          {nodes.map((node) => {
            const members = node.members
            const primary = members.some(chosen)
            const busy = members.some(visible)
            const tone = node.role
              ? roles[node.role].tone
              : node.members.length
                ? signal(node.members[0])
                : 'currentColor'
            const member = members[0]
            const running = members.some((item) => last(item).status === 'running')
            const [px, py] = position(node.id)
            if (node.kit)
              return (
                <g
                  key={node.id}
                  transform={coords([px, py])}
                  className={'station kit-station' + (busy ? ' busy' : '') + (primary ? ' chosen' : '')}
                  style={{ '--role': tone } as CSSProperties}
                >
                  <KitNode
                    kit={node.kit}
                    groups={groups}
                    selected={selectedIds}
                    replay={replay}
                    expanded={expanded}
                    start={start}
                    open={open}
                    choose={choose}
                    focusKit={() => focusBox(node.kit!)}
                    onHover={setHoverRole}
                  />
                </g>
              )
            const size = narrow ? 84 : 80
            const workerLabel =
              node.role === hoverRole && node.role ? roleCount(node.role) : compact(node.name, 13)
            const caption =
              members.length > 1
                ? members.every(active)
                  ? workload(members)
                  : traceCount(members.length)
                : member
                  ? last(member).title
                  : ''
            const label = compact(node.name, system ? 17 : 14)
            return (
              <g
                key={node.id}
                transform={coords([px, py])}
                data-role={node.role}
                style={{ '--role': tone } as CSSProperties}
                className={
                  'station' +
                  (node.stack ? ' kit-stack' : '') +
                  (busy ? ' busy' : '') +
                  (primary ? ' chosen' : '') +
                  (running ? ' live' : '') +
                  (node.planned ? ' reserved' : '') +
                  (!system && !node.worker ? ' leaf' : '')
                }
              >
                <g
                  tabIndex={0}
                  role="button"
                  aria-label={node.stack ? t('openKits', { role: roles[node.role!].title }) : node.name}
                  aria-expanded={node.stack ? kitMenu === node.role : undefined}
                  className="station-target"
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' || event.key === ' ') {
                      event.preventDefault()
                      open(node.id)
                    }
                  }}
                  onPointerEnter={() => setHoverRole(node.role)}
                  onPointerLeave={() => setHoverRole(undefined)}
                  onFocus={() => setHoverRole(node.role)}
                  onBlur={() => setHoverRole(undefined)}
                  onPointerDown={(event) => start(event, node.id)}
                >
                  <title>
                    {node.name} ·{' '}
                    {node.worker && node.role
                      ? t('openRole', { tools: roleCount(node.role) })
                      : node.stack
                        ? toolkitCount(node.stack.kits.length) + ' · ' + roleCount(node.role!)
                        : t(system ? 'openStage' : 'openCapabilities')}
                  </title>
                  {node.worker && node.role ? (
                    <>
                      <circle r="110" className="worker-halo" transform="scale(.62)" mask="url(#halo)" />
                      <rect x={-size / 2} y={-size / 2} width={size} height={size} fill="transparent" />
                      <ellipse cy={size * 0.4} rx="24" ry="4" className="ground" />
                      <g transform={coords([-size / 2, -size / 2])}>
                        <g className="paper-toy">
                          <Crew role={node.role} size={size} />
                        </g>
                      </g>
                      <g
                        transform={coords([0, size * 0.43 + 15])}
                        className={node.role === hoverRole ? 'worker-tag show-count' : 'worker-tag'}
                      >
                        <rect x="-53" y="-14" width="106" height="28" rx="14" />
                        <text
                          y="6"
                          textLength={
                            units(workerLabel) > 9 ? (node.role === hoverRole ? 74 : 90) : undefined
                          }
                          lengthAdjust="spacingAndGlyphs"
                        >
                          {workerLabel}
                        </text>
                        <path d="M39 -4l4 4-4 4" />
                      </g>
                    </>
                  ) : node.stack ? (
                    <>
                      <StackLabel stack={node.stack} label={compact(node.name, 12)} />
                      {!narrow && (busy || node.stack.kits.length > 1) && (
                        <text className="activity-caption" y="43">
                          {busy && <title>{caption}</title>}
                          {busy ? compact(caption, 20) : toolkitCount(node.stack.kits.length)}
                        </text>
                      )}
                    </>
                  ) : !system ? (
                    <>
                      <rect className="tool-label" x="-78" y="-19" width="156" height="38" rx="10" />
                      <g transform="translate(-65 -10)" className="tool-icon">
                        <ToolMark id={node.id} size={20} />
                      </g>
                      <text
                        className="tool-name"
                        x="-37"
                        y="6"
                        textLength={units(label) > 9 ? 88 : undefined}
                        lengthAdjust="spacingAndGlyphs"
                      >
                        {label}
                      </text>
                      <path className="chevron" d="M60 -4l4 4-4 4" />
                      {busy && !narrow && (
                        <text className="activity-caption" y="40">
                          <title>{caption}</title>
                          {compact(caption, 20)}
                        </text>
                      )}
                    </>
                  ) : (
                    <>
                      <rect className="tool-label" x="-88" y="-24" width="176" height="48" rx="12" />
                      <g transform="translate(-73 -11)" className="tool-icon">
                        <Icon id={stageIcons[node.stage!]} size={22} />
                      </g>
                      <text
                        className="tool-name"
                        x="-41"
                        y="6"
                        textLength={units(label) > 10 ? 98 : undefined}
                        lengthAdjust="spacingAndGlyphs"
                      >
                        {label}
                      </text>
                      <path className="chevron" d="M66 -5l5 5-5 5" />
                    </>
                  )}
                </g>
                {!!members.length && !node.worker && !replay && (
                  <g
                    className="job-tag"
                    tabIndex={0}
                    role="button"
                    aria-pressed={members.length === 1 ? primary : undefined}
                    aria-expanded={members.length > 1 ? expanded === node.id : undefined}
                    aria-label={
                      (node.aggregate ? roles[node.role!].title : node.name) +
                      ' · ' +
                      traceCount(members.length)
                    }
                    transform={coords([
                      narrow && !system ? (px < center[0] ? -49 : 49) : px < center[0] ? -45 : 45,
                      narrow && !system ? -132 : node.stack ? -31 : system ? -25 : -22
                    ])}
                    onPointerDown={(event) => {
                      event.preventDefault()
                      event.stopPropagation()
                    }}
                    onClick={() => choose(node.id, members)}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter' || event.key === ' ') {
                        event.preventDefault()
                        choose(node.id, members)
                      }
                    }}
                  >
                    <title>{members.map((item) => item.id + ' · ' + last(item).title).join(' / ')}</title>
                    <rect x="-36" y="-12" width="72" height="24" rx="12" />
                    <text
                      y="5"
                      textLength={
                        members.length > 1 && units(traceCount(members.length)) > 7 ? 60 : undefined
                      }
                      lengthAdjust="spacingAndGlyphs"
                    >
                      {members.length > 1
                        ? traceCount(members.length)
                        : tagPrefix[last(member).status] + member.number}
                    </text>
                  </g>
                )}
              </g>
            )
          })}
          <g transform={coords(center)} className="command-core" ref={bot}>
            {!!activeJobs.length && !paused && (
              <g className="ripples">
                <circle r={radius * 0.81} />
              </g>
            )}
            <g key={pet ? 'pet' : current.eventId + ':' + spin} className={current.status + ' core-pulse'}>
              <circle r={radius * 0.84} className="blast" />
              <g className="turn">
                {pet ? (
                  <foreignObject x={-radius} y={-radius} width={radius * 2} height={radius * 2}>
                    <PetVideo file={pet} paused={paused} />
                  </foreignObject>
                ) : (
                  <svg
                    x={-radius}
                    y={-radius}
                    width={radius * 2}
                    height={radius * 2}
                    className={'character ' + current.status}
                  >
                    <Grok />
                  </svg>
                )}
              </g>
            </g>
            <g transform={coords([0, radius + 21])} className="dispatch-status">
              <rect x={-statusWidth / 2} y="-16" width={statusWidth} height="32" rx="16" />
              {[14, 19, 24].map((offset, index) => (
                <path
                  key={offset}
                  d={'M' + (offset - statusWidth / 2) + ' -5v10'}
                  className={moving ? 'equalize' : ''}
                  style={{ animationDelay: -index * 0.32 + 's' }}
                />
              ))}
              <text
                x="12"
                y="6"
                textLength={units(status) * 9 > statusWidth - 44 ? statusWidth - 44 : undefined}
                lengthAdjust="spacingAndGlyphs"
                style={narrow && statusWidth > 116 ? { fontSize: 14 } : undefined}
              >
                {status}
              </text>
            </g>
            <circle
              r={radius * 0.87}
              className="focus-ring"
              role="button"
              tabIndex={0}
              aria-label={t('playWithAvatar')}
              onClick={() => setSpin((value) => value + 1)}
              onPointerDown={(event) => {
                event.preventDefault()
                event.stopPropagation()
              }}
              onKeyDown={(event) => {
                if (event.key === 'Enter' || event.key === ' ') {
                  event.preventDefault()
                  setSpin((value) => value + 1)
                }
              }}
            />
          </g>
        </g>
      </svg>
      {configurePet && (
        <PetSetup
          title={t(clips.idle ? 'configurePet' : 'importMedia')}
          clips={clips}
          close={() => setConfigurePet(false)}
          commit={(next) => {
            setClips(next)
            chooseAvatar(next.idle ? 'pet' : 'grok')
            setConfigurePet(false)
          }}
        />
      )}
      {!system && !spread && pageCount > 1 && (
        <div className="group-pages">
          <button
            aria-label={t('previousGroups')}
            disabled={!page}
            onClick={() => {
              setBank(page - 1)
              fit()
            }}
          >
            <ChevronLeft />
          </button>
          {focusedRole && focusedPage !== page ? (
            <button
              className="find-job"
              title={t('locateGroup')}
              onClick={() => {
                setBank(focusedPage)
                fit()
              }}
            >
              {t('locateTask')}
            </button>
          ) : (
            <>{t('groupPage', { page: page + 1, total: pageCount })}</>
          )}
          <button
            aria-label={t('nextGroups')}
            disabled={page === pageCount - 1}
            onClick={() => {
              setBank(page + 1)
              fit()
            }}
          >
            <ChevronRight />
          </button>
        </div>
      )}
      <div className="mapfoot">
        <div className="zoom">
          {spread && (
            <>
              <button
                ref={findButton}
                className="find-tool"
                aria-label={t('findTool')}
                title={t('findTool')}
                aria-expanded={kitMenu === 'all'}
                onClick={() => {
                  setExpanded('')
                  setPick(false)
                  setKitMenu(kitMenu === 'all' ? undefined : 'all')
                }}
              >
                <Search />
              </button>
              <button
                aria-label={t(wide ? 'restore' : 'maximize')}
                title={t(wide ? 'restore' : 'maximize')}
                onClick={() => {
                  setWide(!wide)
                  fit()
                }}
              >
                {wide ? <Minimize2 /> : <Maximize2 />}
              </button>
              {currentKit && primaryId && (
                <button title={t('locateTask')} aria-label={t('locateTask')} onClick={() => locate(selected)}>
                  <LocateFixed />
                </button>
              )}
            </>
          )}
          <button aria-label={t('zoomOut')} onClick={() => scale(spread ? zoom / 1.25 : zoom - 0.1)}>
            <Minus />
          </button>
          <button title={t('resetZoom')} onClick={fit}>
            {Math.round(zoom * 100)}%
          </button>
          <button aria-label={t('zoomIn')} onClick={() => scale(spread ? zoom * 1.25 : zoom + 0.1)}>
            <Plus />
          </button>
          <button aria-label={t('center')} onClick={fit}>
            <Focus />
          </button>
          <button
            aria-label={t('resetLayout')}
            onClick={() => {
              fit()
              const reset = Object.fromEntries(
                Object.entries(saved).filter(([key]) => !key.startsWith(layoutPrefix))
              )
              setSaved(reset)
              save(positionsKey, reset)
            }}
          >
            <RotateCcw />
          </button>
        </div>
        <div className="map-index">
          {system ? t('stageCount') : t('mapSummary', { groups: order.length, tools: toolCount(connectors) })}
        </div>
      </div>
    </section>
  )
}
