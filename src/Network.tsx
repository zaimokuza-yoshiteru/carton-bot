import { useMemo, useEffect, useLayoutEffect, useRef, useState, type PointerEvent } from 'react'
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
  ChevronDown
} from 'lucide-react'
import { connectors, roles, toolCount, type Role } from './core/catalog'
import type { Task } from './core/runtime'
import { Grok } from './avatars/Grok'
import { PetSetup, PetVideo, usePet } from './avatars/Pet'
import { KitMenu } from './Toolkits'
import { toolkitLayout, toolkitsFor, type KitBox, type Point } from './core/toolkits'
import PaperField from './PaperField'
import { owner, pathFor, traffic } from './core/traffic'
import { read, save } from './client'
import { groupKey, idle, monitoring } from './monitor'
import { playback, type Playback } from './core/playback'
import { dimensions } from './network/geometry'
import { roleOrder, stageStations, stackedStations, toolkitStations } from './network/layout'
import { Stations } from './network/Stations'
import { AvatarOptions, Dispatcher, dispatchState } from './network/Dispatcher'
import { TaskPicker } from './network/TaskPicker'
import { t } from './network/labels'
import { useViewport } from './network/useViewport'

type Props = {
  selectedIds: ReadonlySet<string>
  light: boolean
  tasks: Task[]
  paused: boolean
  replay?: boolean
  inspect: (id: string) => void
  focus: (id: string) => void
}

type Popover = { type: 'avatar' } | { type: 'kits'; role: Role | 'all' } | { type: 'tasks'; id: string }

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
  const [full, setFull] = useState(() => read<boolean>('network.expanded', false) === true)

  const [popover, show] = useState<Popover>()
  const pick = popover?.type === 'avatar'
  const kitMenu = popover?.type === 'kits' ? popover.role : undefined
  const expanded = popover?.type === 'tasks' ? popover.id : ''
  const picker = useRef<HTMLButtonElement>(null)
  const [wide, setWide] = useState(false)
  const findButton = useRef<HTMLButtonElement>(null)
  const positionsKey = monitoring ? groupKey + '.positions' : 'positions.v4'

  const [system, setSystem] = useState(false)
  const spread = full && !system
  const [avatar, setAvatar] = useState(() => read('avatar.v2', 'grok'))
  const pointer = useRef<Point | null>(null)
  const bot = useRef<SVGGElement>(null)
  const { clips, setClips } = usePet()
  const [configurePet, setConfigurePet] = useState(false)
  const [narrow, setNarrow] = useState(window.innerWidth <= 620)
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

  const order = useMemo(() => roleOrder(directory, monitoring), [directory])
  const plan = useMemo(
    () => (spread ? toolkitLayout(order, directory, narrow) : undefined),
    [order, directory, narrow, spread]
  )
  const pageCount = order.length <= 12 ? 1 : Math.ceil(order.length / 10)
  const [bank, setBank] = useState(0)
  const focusedRole = owner(task)

  const focusIndex = focusedRole ? order.indexOf(focusedRole) : -1
  const focusedPage = focusIndex < 0 ? undefined : Math.floor(focusIndex / 10)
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

  const bounds = dimensions(narrow, system, rows, plan)
  const { width, height, center } = bounds
  const groups = traffic(tasks, selectedIds, system, frame?.lingering)
  const selected = pathFor(task, system).at(-1) ?? 'bot'

  const nodes = plan
    ? toolkitStations(plan, groups)
    : system
      ? stageStations(narrow, groups)
      : stackedStations(desks, rows, narrow, groups, selected, directory)
  const byNode = new Map(nodes.map((node) => [node.id, node]))
  const boxes = plan?.branches.flatMap((branch) => branch.kits)
  const currentKit = boxes?.find((box) => box.tools.some((tool) => tool.id === selected))

  const canvas = useViewport(bounds, byNode, positionsKey)
  const { drawing, fit, position, scale, zoom } = canvas
  const direction = nodes.find(
    (node) => node.id === selected || (node.worker && node.members.includes(task))
  )?.role
  const [left, top] = position(direction ? 'role:' + direction : selected)

  const state = dispatchState(liveTasks, selectedTask, task, system, paused, frame?.replaying)
  const clip = state.moving ? clips.working : state.busy ? clips.waiting : clips.idle
  const pet = avatar === 'pet' && clips.idle ? (clip ?? clips.idle) : undefined
  function chooseAvatar(id: string) {
    setAvatar(id)
    save('avatar.v2', id)
    closePopover()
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
  const aim = Math.atan2(top - center[1], left - center[0])
  function look(angle: number) {
    bot.current?.style.setProperty('--eye-x', Math.cos(angle) * 17 + 'px')
    bot.current?.style.setProperty('--eye-y', Math.sin(angle) * 14 + 'px')
  }
  useEffect(() => look(aim), [state.current.eventId, aim, system, width])

  function closePopover() {
    show(undefined)
    if (pick) return picker.current?.focus({ preventScroll: true })
    if (kitMenu === 'all') return findButton.current?.focus({ preventScroll: true })
    const trigger = expanded ? '.job-tag' : '.kit-stack .station-target'
    drawing.current
      ?.querySelector<SVGGElement>(trigger + '[aria-expanded="true"]')
      ?.focus({ preventScroll: true })
  }

  function open(id: string) {
    const node = byNode.get(id)
    if (node?.stack && node.role) {
      show(kitMenu === node.role ? undefined : { type: 'kits', role: node.role })
    } else if (node?.kit) {
      focusBox(node.kit)
    } else {
      if (kitMenu) closePopover()
      else show(undefined)
      inspect(id)
    }
  }
  function choose(id: string, members: Task[]) {
    if (members.length > 1) {
      show(expanded === id ? undefined : { type: 'tasks', id })
    } else if (members[0]) {
      show(undefined)
      focus(members[0].id)
    }
  }
  function start(event: PointerEvent, id = '') {
    if (!byNode.get(id)?.stack) show(undefined)
    canvas.start(event, id)
  }
  function move(event: PointerEvent) {
    const point = canvas.toPoint(event)
    if (!paused) look(Math.atan2(point[1] - center[1] - canvas.pan[1], point[0] - center[0] - canvas.pan[0]))
    if (canvas.move(event, point) && kitMenu) show(undefined)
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
  function locate(id: string) {
    const kit = boxes?.find((box) => box.tools.some((tool) => tool.id === id))
    if (!kit) return
    const target = drawing.current?.querySelector<SVGGElement>('[data-tool="' + id + '"] .station-target')
    // A pointer search also needs a visible result. Ordinary clicks should not leave one behind.
    if (target) {
      target.dataset.located = 'true'
      target.focus({ preventScroll: true })
    }
    focusBox(kit, id)
  }
  function focusBox(kit: KitBox, id?: string) {
    canvas.focusBox(kit, id)
    show(undefined)
  }
  function pageTo(index: number) {
    setBank(index)
    show(undefined)
    fit()
  }
  function changeMode(next: boolean) {
    if (!next) setWide(false)
    setFull(next)
    save('network.expanded', next)
    changeView(false)
    if (!next && focusedPage !== undefined && pageCount > 1) setBank(focusedPage)
  }
  function changeView(showStages: boolean) {
    show(undefined)
    if (showStages) setWide(false)
    setSystem(showStages)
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
        look(aim)
      }}
      onKeyDown={(event) => {
        if (event.key === 'Escape' && popover) {
          event.preventDefault()
          closePopover()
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
            ref={picker}
            aria-label={t('switchAvatar')}
            aria-expanded={pick}
            onClick={() => show(pick ? undefined : { type: 'avatar' })}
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
          <AvatarOptions
            pet={pet}
            idle={clips.idle}
            paused={paused}
            chooseAvatar={chooseAvatar}
            close={closePopover}
            configure={() => {
              closePopover()
              setConfigurePet(true)
            }}
          />
        )}
        {shared && shared.members.length > 0 && (
          <TaskPicker
            key={expanded}
            title={shared.aggregate ? roles[shared.role!].title : shared.name}
            tasks={shared.members}
            selectedIds={selectedIds}
            focus={focus}
            close={closePopover}
          />
        )}
      </div>
      {kitMenu === 'all' && boxes ? (
        <KitMenu kits={boxes} right={false} groups={groups} open={locate} close={closePopover} />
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
            close={closePopover}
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
        onPointerUp={(event) => {
          const id = canvas.end(event)
          if (id) open(id)
        }}
        onPointerCancel={canvas.cancel}
        onFocus={canvas.reveal}
        onWheel={(event) => scale(zoom * (event.deltaY < 0 ? 1.12 : 1 / 1.12), canvas.toPoint(event))}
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
        <g key={width} transform={canvas.transform}>
          <Stations
            nodes={nodes}
            position={position}
            bounds={bounds}
            groups={groups}
            selectedIds={selectedIds}
            lingering={frame?.lingering}
            replay={replay}
            expanded={expanded}
            kitMenu={kitMenu}
            start={start}
            open={open}
            choose={choose}
          />
          <Dispatcher bot={bot} bounds={bounds} state={state} paused={paused} pet={pet} />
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
          <button aria-label={t('previousGroups')} disabled={!page} onClick={() => pageTo(page - 1)}>
            <ChevronLeft />
          </button>
          {focusedPage !== undefined && focusedPage !== page ? (
            <button className="find-job" title={t('locateGroup')} onClick={() => pageTo(focusedPage)}>
              {t('locateTask')}
            </button>
          ) : (
            <>{t('groupPage', { page: page + 1, total: pageCount })}</>
          )}
          <button
            aria-label={t('nextGroups')}
            disabled={page === pageCount - 1}
            onClick={() => pageTo(page + 1)}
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
                onClick={() => show(kitMenu === 'all' ? undefined : { type: 'kits', role: 'all' })}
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
          <button aria-label={t('resetLayout')} onClick={canvas.reset}>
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
