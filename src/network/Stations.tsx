import { useState, type CSSProperties, type FocusEvent, type PointerEvent } from 'react'
import { roles, type Role } from '../core/catalog'
import { active, last, type Status, type Task } from '../core/runtime'
import { signal, workload } from '../core/traffic'
import type { Point } from '../core/toolkits'
import { Crew, ToolMark } from '../Crew'
import { Icon, stageIcons } from '../icons'
import { KitNode, StackLabel, compact, units, toolkitCount } from '../Toolkits'
import { coords, type Dimensions } from './geometry'
import { link, trunk, type Station } from './layout'
import { roleCount, traceCount, t } from './labels'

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

const tagPrefix: Record<Status, string> = {
  running: 'CB-',
  waiting: 'Ⅱ ',
  completed: '✓ ',
  rejected: '× ',
  blocked: '! ',
  failed: '! '
}

type Props = {
  nodes: Station[]
  position: (id: string) => Point
  bounds: Dimensions
  groups: Map<string, Task[]>
  selectedIds: ReadonlySet<string>
  lingering?: ReadonlySet<string>
  replay?: boolean
  expanded: string
  kitMenu?: Role | 'all'
  start: (event: PointerEvent, id: string) => void
  open: (id: string) => void
  choose: (id: string, members: Task[]) => void
}

export function Stations({
  nodes,
  position,
  bounds: { center, narrow, spread, system },
  groups,
  selectedIds,
  lingering,
  replay,
  expanded,
  kitMenu,
  start,
  open,
  choose
}: Props) {
  const [pointed, setPointed] = useState<Role>()
  const [focused, setFocused] = useState<Role>()
  // Moving the pointer away must not clear the path still followed with the keyboard.
  const hoverRole = pointed ?? focused
  function highlight(role?: Role) {
    return {
      onPointerEnter(event: PointerEvent) {
        if (event.pointerType !== 'touch') setPointed(role)
      },
      onPointerLeave: () => setPointed(undefined),
      onFocus(event: FocusEvent<SVGGElement>) {
        if (!event.target.matches(':focus-visible')) return
        setPointed(undefined)
        setFocused(role)
      },
      onBlur: () => setFocused(undefined)
    }
  }
  // Draw links behind every station, sharing the exact same snapshot and highlights.
  const scene = nodes.map((node) => {
    const { members, role } = node
    return {
      node,
      point: position(node.id),
      primary: members.some((member) => selectedIds.has(member.id)),
      busy: members.some((member) => active(member) || lingering?.has(member.id)),
      running: members.some((member) => last(member).status === 'running'),
      tone: role ? roles[role].tone : members.length ? signal(members[0]) : 'currentColor'
    }
  })
  return (
    <>
      {scene.map(({ node, point, busy, primary, running, tone }) => {
        const child = !system && !node.worker
        if (child && narrow && !spread) return null
        const parent = child ? position('role:' + node.role) : center
        return (
          <Thread
            key={node.id}
            path={
              spread && narrow && node.worker
                ? trunk(center, point)
                : link(parent, point, child, system, node.kit ? node.kit.width / 2 : undefined)
            }
            busy={busy}
            running={running}
            primary={primary || (!!node.role && hoverRole === node.role)}
            tone={tone}
            parcel={!!node.worker || system}
          />
        )
      })}

      {scene.map(({ node, point, busy, primary, running, tone }) => {
        const { members } = node
        const member = members[0]
        const [px] = point
        if (node.kit)
          return (
            <g
              key={node.id}
              transform={coords(point)}
              className={'station kit-station' + (busy ? ' busy' : '') + (primary ? ' chosen' : '')}
              style={{ '--role': tone } as CSSProperties}
              {...highlight(node.role)}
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
                focusKit={() => open(node.id)}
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
            transform={coords(point)}
            data-role={node.role}
            style={{ '--role': tone } as CSSProperties}
            {...highlight(node.role)}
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
                      textLength={units(workerLabel) > 9 ? (node.role === hoverRole ? 74 : 90) : undefined}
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
                  (node.aggregate ? roles[node.role!].title : node.name) + ' · ' + traceCount(members.length)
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
                  textLength={members.length > 1 && units(traceCount(members.length)) > 7 ? 60 : undefined}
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
    </>
  )
}
