import { useEffect, useRef, useState, type CSSProperties, type PointerEvent } from 'react'
import { ChevronRight, Folder, Layers, Search, X } from 'lucide-react'
import { Crew, ToolMark } from './Crew'
import { roles, toolCount, type Connector, type Role } from './core/catalog'
import { last, type Task } from './core/runtime'
import { cell, toolPoint, type KitBox, type Toolkit } from './core/toolkits'
import { messages } from './i18n'
import zh from './locales/zh/network'
import en from './locales/en/network'

const t = messages(zh, en)

export const toolkitCount = (count: number) => t(count === 1 ? 'kitCount' : 'kitCountMany', { count })
export const kitLabel = (kit: Toolkit) => kit.path || t('defaultKit')

const normalize = (value: string) =>
  value
    .toLowerCase()
    .trim()
    .replace(/\s*\/\s*/g, '/')

export function KitMenu({
  role,
  kits,
  right,
  groups,
  open,
  close
}: {
  role?: Role
  kits: Toolkit[]
  right: boolean
  groups: Map<string, Task[]>
  open: (id: string) => void
  close: () => void
}) {
  const [query, setQuery] = useState('')
  const panel = useRef<HTMLDivElement>(null)
  const count = toolCount(kits.flatMap((kit) => kit.tools))
  const filter = normalize(query)
  const matches = kits
    .map((kit) => ({
      ...kit,
      tools: kit.tools.filter((tool) =>
        [kitLabel(kit), roles[kit.role].title, tool.name, tool.id, tool.description].some((value) =>
          normalize(value).includes(filter)
        )
      )
    }))
    .filter((kit) => kit.tools.length)
  useEffect(() => {
    const menu = panel.current!
    menu.querySelector<HTMLElement>('input, .kit-menu-item')?.focus({ preventScroll: true })
    function outside(event: Event) {
      if (
        !menu.contains(event.target as Node) &&
        !(event.target as Element).closest('.kit-stack, .find-tool')
      )
        close()
    }
    document.addEventListener('pointerdown', outside)
    return () => document.removeEventListener('pointerdown', outside)
  }, [role])
  return (
    <div
      ref={panel}
      className={'kit-pop pop' + (right ? ' align-end' : '')}
      role="region"
      aria-label={role ? t('openKits', { role: roles[role].title }) : t('allKits')}
      style={{ '--role': role ? roles[role].tone : 'var(--green)' } as CSSProperties}
    >
      <div className="kit-pop-title">
        {role ? <Crew role={role} size={44} /> : <Layers size={23} />}
        <div>
          <strong>{role ? roles[role].title : t('allKits')}</strong>
          <small>
            {toolkitCount(kits.length)} · {t(count === 1 ? 'oneTool' : 'tools', { count })}
          </small>
        </div>
        <button className="square" aria-label={t('closeKits')} onClick={close}>
          <X />
        </button>
      </div>
      {(!role || count > 6) && (
        <label className="search">
          <Search />
          <input
            type="search"
            aria-label={t('findTool')}
            placeholder={t('findTool')}
            value={query}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !event.nativeEvent.isComposing && matches.length) {
                event.preventDefault()
                open(matches[0].tools[0].id)
              }
            }}
            onChange={(event) => setQuery(event.target.value)}
          />
        </label>
      )}
      <div className="kit-pop-list">
        {matches.length === 0 && <p>{t('noMatchKit')}</p>}
        {matches.map((kit) => (
          <section key={kit.id}>
            <h4>
              <Folder />
              {!role && roles[kit.role].title + ' / '}
              {kitLabel(kit)} <span>{kit.tools.length}</span>
            </h4>
            {kit.tools.map((tool) => {
              const tasks = groups.get(tool.id) ?? []
              return (
                <button
                  key={tool.id}
                  className={'kit-menu-item' + (tool.planned ? ' reserved' : '')}
                  title={role ? tool.name : t('locateTool', { name: tool.name })}
                  data-tool={tool.id}
                  onClick={() => open(tool.id)}
                >
                  <ToolMark id={tool.id} size={16} />
                  <span>{tool.name}</span>
                  {tasks.length > 0 ? (
                    <b>{tasks.length}</b>
                  ) : tool.planned ? (
                    <small>{t('planned')}</small>
                  ) : null}
                  <ChevronRight />
                </button>
              )
            })}
          </section>
        ))}
      </div>
    </div>
  )
}

export type Stack = { front: Connector; kits: Toolkit[]; count: number }

export function StackLabel({ stack, label }: { stack: Stack; label: string }) {
  return (
    <>
      <rect className="stack-layer" x="-67" y="-30" width="134" height="30" rx="9" />
      <rect className="stack-layer" x="-74" y="-25" width="148" height="32" rx="9" />
      <rect className="tool-label" x="-81" y="-19" width="162" height="40" rx="10" />
      <g transform="translate(-70 -9)" className="tool-icon">
        {stack.kits.length > 1 ? <Layers size={19} /> : <ToolMark id={stack.front.id} size={19} />}
      </g>
      <text
        className="tool-name"
        x="-43"
        y="6"
        textLength={units(label) > 9 ? 84 : undefined}
        lengthAdjust="spacingAndGlyphs"
      >
        {label}
      </text>
      <rect className="stack-counter" x="45" y="-11" width="28" height="24" rx="7" />
      <text className="stack-total" x="59" y="6">
        {stack.count > 99 ? '99+' : stack.count}
      </text>
    </>
  )
}

// SVG labels have fixed space. Count wide characters twice and keep the full name in <title>.
export const units = (text: string) => text.replace(/[^\x00-\xff]/gu, 'xx').length
export function compact(text: string, max: number) {
  if (units(text) <= max) return text
  let remaining = max - 2
  let result = ''
  for (const character of text) {
    remaining -= units(character)
    if (remaining < 0) break
    result += character
  }
  return result.trimEnd() + '…'
}

export function KitNode({
  kit,
  groups,
  selected,
  replay,
  expanded,
  start,
  open,
  choose,
  focusKit,
  onHover
}: {
  kit: KitBox
  groups: Map<string, Task[]>
  selected: ReadonlySet<string>
  replay?: boolean
  expanded: string
  start: (event: PointerEvent, id: string) => void
  open: (id: string) => void
  choose: (id: string, tasks: Task[]) => void
  focusKit: () => void
  onHover: (role?: Role) => void
}) {
  const x = -kit.width / 2,
    y = -kit.height / 2
  const label = kitLabel(kit)
  const textWidth = kit.rail ? kit.rail - 38 : kit.width - 63
  const title = compact(label, Math.floor(textWidth / 8))
  return (
    <g
      className="kit-node"
      data-role={kit.role}
      onPointerEnter={() => onHover(kit.role)}
      onPointerLeave={() => onHover()}
      onFocus={() => onHover(kit.role)}
      onBlur={() => onHover()}
    >
      <g
        className="kit-surface"
        onPointerDown={(e) => start(e, kit.id)}
        role="button"
        tabIndex={0}
        aria-label={t('focusKit', { name: roles[kit.role].title + ' / ' + label })}
        onKeyDown={(event) => {
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault()
            focusKit()
          }
        }}
      >
        <title>
          {label} · {t('expandTip')}
        </title>
        <rect x={x} y={y} rx="14" width={kit.width} height={kit.height} className="kit-bg" />
        {(kit.header > 0 || kit.rail > 0) && (
          <>
            <g transform={'translate(' + (x + (kit.rail ? 10 : 14)) + ' ' + (y + (kit.rail ? 16 : 12)) + ')'}>
              <Folder size={16} />
            </g>
            <text
              className="kit-title"
              x={x + (kit.rail ? 32 : 37)}
              y={y + (kit.rail ? 29 : 25)}
              textLength={units(title) * 8 > textWidth ? textWidth : undefined}
              lengthAdjust="spacingAndGlyphs"
            >
              {title}
            </text>
            {!kit.rail && (
              <text className="kit-qty" x={-x - 13} y={y + 25}>
                {kit.tools.length}
              </text>
            )}
          </>
        )}
      </g>
      {kit.tools.map((tool, index) => {
        const [left, top] = toolPoint(kit, index)
        const members = groups.get(tool.id) ?? []
        const chosen = members.some((task) => selected.has(task.id))
        const tag = members.length > 0 && !replay
        const text = compact(tool.name, tag ? 9 : 14)
        const width = tag ? 74 : 104
        return (
          <g
            key={tool.id}
            data-tool={tool.id}
            transform={'translate(' + left + ' ' + top + ')'}
            className={
              'kit-tool' +
              (tool.planned ? ' reserved' : '') +
              (members.length ? ' working' : '') +
              (chosen ? ' picked' : '')
            }
            onPointerDown={(event) => event.stopPropagation()}
          >
            <g
              className="station-target"
              tabIndex={0}
              role="button"
              aria-label={[tool.name, roles[kit.role].title, label].join(' · ')}
              onClick={() => open(tool.id)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' || event.key === ' ') {
                  event.preventDefault()
                  open(tool.id)
                }
              }}
            >
              <title>{[roles[kit.role].title, label, tool.name].join(' / ')}</title>
              <rect className="kit-chip" rx="8" width={cell.width} height={cell.height} />
              <g transform="translate(10 9)" className="kit-glyph">
                <ToolMark id={tool.id} size={18} />
              </g>
              <text
                x="35"
                y="23"
                textLength={units(text) * 8 > width ? width : undefined}
                lengthAdjust="spacingAndGlyphs"
              >
                {text}
              </text>
            </g>
            {tag && (
              <g
                className="job-tag"
                tabIndex={0}
                role="button"
                transform={'translate(' + (cell.width - 20) + ' 18)'}
                aria-pressed={members.length === 1 ? chosen : undefined}
                aria-expanded={members.length > 1 ? expanded === tool.id : undefined}
                aria-label={[
                  tool.name,
                  roles[kit.role].title,
                  t(members.length === 1 ? 'trace' : 'traces', { count: members.length })
                ].join(' · ')}
                onClick={() => choose(tool.id, members)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault()
                    choose(tool.id, members)
                  }
                }}
              >
                <title>{members.map((task) => task.id + ' · ' + last(task).title).join(' / ')}</title>
                <rect x="-15" y="-13" width="30" height="26" rx="8" />
                <text y="5">{members.length}</text>
              </g>
            )}
          </g>
        )
      })}
    </g>
  )
}
