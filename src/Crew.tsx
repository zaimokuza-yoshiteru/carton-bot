import { monitoring, templateEnabled } from './monitor'
import { useId, useState } from 'react'
import { ActivityPage } from './shell/ActivityPage'
import zhApp from './locales/zh/app'
import enApp from './locales/en/app'
import {
  AlarmClock,
  BookOpen,
  Boxes,
  Cloud,
  Folder,
  Grid3X3,
  Settings2,
  ListFilter,
  Play,
  Radar,
  Scale,
  Workflow,
  GitBranch,
  ListChecks,
  Mails,
  MessagesSquare,
  Search,
  SquareTerminal,
  type LucideIcon
} from 'lucide-react'
import operations from './avatars/operations.png'
import { scenarioForFlow, type FlowId } from './simulator/workflows'
import { exampleText } from './simulator/examples'
import { pathFor } from './core/traffic'
import crew from './avatars/crew.png'
import {
  connectors,
  nodeFor,
  toolCount,
  roleIds,
  roleOf,
  roles,
  stages,
  toolsFor,
  names,
  type Role,
  type Connector
} from './core/catalog'
import { active, last, type Task } from './core/runtime'
import { locale, messages } from './i18n'
import zh from './locales/zh/network'
import en from './locales/en/network'

const t = messages(zh, en)
const appText = messages(zhApp, enApp)

const icons: Record<string, LucideIcon> = {
  teams: MessagesSquare,
  outlook: Mails,
  bitbucket: GitBranch,
  jira: ListChecks,
  confluence: BookOpen,
  memory: Folder,
  devin: SquareTerminal,
  skills: Boxes,
  kibana: Radar,
  openshift: Cloud,
  smoke: ListChecks,
  reconcile: Scale,
  'batch-runner': AlarmClock
}

export function ToolMark({ id, size = 20 }: { id: string; size?: number }) {
  const key = id.split('@')[0]
  const Symbol = Object.hasOwn(icons, key)
    ? icons[key]
    : connectors.find((tool) => tool.id === id)?.workflow
      ? Workflow
      : Boxes
  return <Symbol size={size} strokeWidth={1.85} aria-hidden="true" />
}

export function Crew({ role, size }: { role: Role; size: number }) {
  return <CrewSprite slot={roles[role].slot} size={size} />
}

export function CrewSprite({ slot, size }: { slot: number; size: number }) {
  const id = useId()
  const centers = [
    [286, 260],
    [768, 266],
    [1256, 260],
    [284, 754],
    [766, 792],
    [1258, 754]
  ]
  const [horizontal, vertical] = centers[slot - 4] ?? centers[0]
  const extent = slot === 8 ? 425 : 510
  const frame =
    slot < 4
      ? [(slot % 2) * 100, Math.floor(slot / 2) * 100, 100, 100]
      : [horizontal - extent / 2, vertical - extent / 2, extent, extent]
  return (
    <svg width={size} height={size} viewBox="0 0 100 100" className="crew-image" aria-hidden="true">
      <defs>
        <pattern id={id} width="100" height="100" patternUnits="userSpaceOnUse" viewBox={frame.join(' ')}>
          <image
            href={slot < 4 ? crew : operations}
            width={slot < 4 ? 200 : 1536}
            height={slot < 4 ? 200 : 1024}
          />
        </pattern>
      </defs>
      <rect width="100" height="100" fill={'url(#' + id + ')'} />
    </svg>
  )
}

function ToolTree({
  list,
  level = 0,
  selected,
  select,
  filter
}: {
  list: Connector[]
  level?: number
  selected: string
  select: (id: string) => void
  filter: string
}) {
  const folders = new Map<string, Connector[]>()
  const direct: Connector[] = []
  const nameCounts = new Map<string, number>()
  for (const tool of list) {
    const folder = tool.group?.[level]
    if (folder) {
      if (!folders.has(folder)) folders.set(folder, [])
      folders.get(folder)!.push(tool)
    } else {
      direct.push(tool)
      nameCounts.set(tool.name, (nameCounts.get(tool.name) ?? 0) + 1)
    }
  }
  return (
    <>
      {direct.map((tool) => (
        <button key={tool.id} aria-pressed={tool.id === selected} onClick={() => select(tool.id)}>
          <ToolMark id={tool.id} />
          <span>
            {tool.name}
            {nameCounts.get(tool.name)! > 1 && <span className="tree-role">{roles[roleOf(tool)].title}</span>}
          </span>
          <small>
            {tool.planned ? t('planned') : tool.workflow ? t('flowType') : tool.capabilities.length}
          </small>
        </button>
      ))}
      {[...folders].map(([name, tools]) => (
        <details key={name} open={!!filter || tools.some((tool) => tool.id === selected)}>
          <summary>
            {name} · {toolCount(tools)}
          </summary>
          <ToolTree level={level + 1} list={tools} selected={selected} select={select} filter={filter} />
        </details>
      ))}
    </>
  )
}

export type DeskProps = {
  showMatrix: () => void
  configure: (role?: Role) => void
  id: string
  tasks: Task[]
  select: (id: string) => void
  launch?: (scenario: FlowId) => void
}

function matches(tool: Connector, filter: string) {
  const id = tool.toolId ?? tool.id
  return [
    id,
    tool.name,
    tool.description,
    roles[roleOf(tool)].title,
    ...(tool.group ?? []),
    ...tool.capabilities.flatMap((capability) => [capability.name, id + '.' + capability.id]),
    ...(tool.workflow?.steps.flatMap((step) => [
      exampleText(step.title, locale()),
      step.op,
      names.get(step.op.split('.')[0])
    ]) ?? [])
  ]
    .join(' ')
    .toLowerCase()
    .includes(filter)
}

const available = monitoring ? 'registered' : 'simulatable'
const modes = [
  'allTools',
  available,
  ...(monitoring ? [] : ['workflow' as const]),
  'planned',
  'inUse'
] as const

export function ToolMatrix({ tasks, select, configure }: Pick<DeskProps, 'tasks' | 'select' | 'configure'>) {
  const [query, setQuery] = useState('')
  const [mode, setMode] = useState<(typeof modes)[number]>('allTools')
  const counts = new Map<string, number>()
  for (const task of tasks.filter(active)) {
    const current = pathFor(task, false).at(-1)
    if (current) counts.set(current, (counts.get(current) ?? 0) + 1)
  }
  const sets = {
    allTools: connectors,
    registered: connectors.filter((tool) => tool.observed),
    simulatable: connectors.filter((tool) => !tool.planned),
    workflow: connectors.filter((tool) => tool.workflow),
    planned: connectors.filter((tool) => tool.planned),
    inUse: connectors.filter((tool) => counts.has(tool.id))
  }
  const entries = sets[mode].filter((tool) => matches(tool, query.trim().toLowerCase()))
  const columns = Math.max(
    1,
    ...roleIds.map((role) => entries.filter((tool) => roleOf(tool) === role).length)
  )
  return (
    <ActivityPage
      className="matrix"
      title={appText('tools')}
      hint={t('matrixHint')}
      actions={
        <button className="configure" onClick={() => configure()}>
          <Settings2 />
          {t('configureGroups')}
        </button>
      }
    >
      <section className="activity-card">
        <div className="matrix-toolbar">
          <div className="matrix-filters">
            {modes
              .filter((option) => option !== 'planned' || templateEnabled || sets.planned.length > 0)
              .map((option) => (
                <button key={option} aria-pressed={mode === option} onClick={() => setMode(option)}>
                  {t(option)}
                  <span>{toolCount(sets[option])}</span>
                </button>
              ))}
          </div>
          <label className="search">
            <Search />
            <input
              type="search"
              aria-label={t('searchMatrix')}
              placeholder={t('matrixPlaceholder')}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
          </label>
        </div>
        <div className="matrix-body" style={{ '--columns': columns } as React.CSSProperties}>
          {!entries.length && <p className="empty">{t('matrixEmpty')}</p>}
          {roleIds.map((role) => {
            const tools = toolsFor(role).filter((tool) => entries.includes(tool))
            if (
              !tools.length &&
              (!templateEnabled || mode !== 'allTools' || query.trim() || toolsFor(role).length)
            )
              return null
            return (
              <div
                className="matrix-row"
                key={role}
                role="group"
                aria-label={roles[role].title}
                style={{ '--role': roles[role].tone } as React.CSSProperties}
              >
                <button className="matrix-role" onClick={() => select('role:' + role)}>
                  <Crew role={role} size={38} />
                  {roles[role].title}
                </button>
                {!tools.length && (
                  <button className="empty-kit" onClick={() => configure(role)}>
                    {t('addTool')}
                  </button>
                )}
                {tools.map((tool) => {
                  const count = counts.get(tool.id)
                  const type = t(tool.planned ? 'planned' : tool.workflow ? 'flowType' : available)
                  return (
                    <button
                      className={'cell' + (tool.planned ? ' planned' : '') + (count ? ' occupied' : '')}
                      key={tool.id}
                      title={tool.name + ' · ' + type + ' · ' + tool.description}
                      aria-label={tool.name + ' · ' + type}
                      onClick={() => select(tool.id)}
                    >
                      {tool.workflow && <Workflow />}
                      <span>{tool.name}</span>
                      {!!count && <b>{count}</b>}
                    </button>
                  )
                })}
              </div>
            )
          })}
        </div>
        <div className="matrix-note">
          <span>{t('toolsShown', { count: toolCount(entries), total: toolCount(connectors) })}</span>
          <span className="matrix-legend">
            <span>
              <i />
              {t(available)}
            </span>
            {(templateEnabled || sets.planned.length > 0) && (
              <span>
                <i className="planned" />
                {t('planned')}
              </span>
            )}
            {!monitoring && (
              <span>
                <Workflow />
                {t('flowType')}
              </span>
            )}
            <span>
              <b>1</b> {t('taskCount')}
            </span>
          </span>
        </div>
      </section>
    </ActivityPage>
  )
}

export function ToolDetails({ id, tasks, select, showMatrix, launch, configure }: DeskProps) {
  const [query, setQuery] = useState('')
  const [folder, setFolder] = useState<Role | undefined>(() => {
    const member = roleIds.find((role) => 'role:' + role === id)
    const tool = connectors.find((item) => item.id === id)
    return member ?? (tool && roleOf(tool))
  })
  const filter = query.toLowerCase().trim()
  const live = tasks.filter(active)
  const entries = connectors.filter((tool) => (!folder || roleOf(tool) === folder) && matches(tool, filter))
  const tool = entries.find((item) => item.id === id) ?? entries[0]
  const scenario = !monitoring && tool && scenarioForFlow.get(tool.id)
  const matching = tool ? live.filter((task) => nodeFor(last(task)) === tool.id) : []
  const recent = tool
    ? tasks
        .flatMap((task) =>
          scenario
            ? task.scenario === scenario
              ? task.events
              : []
            : task.events.filter((event) => nodeFor(event) === tool.id)
        )
        .sort((before, after) => after.timestamp - before.timestamp || after.sequence - before.sequence)
        .slice(0, 4)
    : []
  const kinds = {
    collector: t('kindCollector'),
    read: t('kindRead'),
    approval: t('kindApproval'),
    local: t('kindLocal'),
    analysis: t('kindAnalysis'),
    reply: t('kindReply')
  }
  function choose(role?: Role) {
    setFolder(role)
    setQuery('')
    select(role ? 'role:' + role : '')
  }
  return (
    <div className="desk">
      <div className="crew-tabs">
        <div className="desk-nav">
          <button onClick={showMatrix}>
            <Grid3X3 />
            {t('toolMatrix')}
          </button>
          <button className="edit-folder" onClick={() => configure(folder)}>
            <Settings2 />
            {t('configureGroups')}
          </button>
          <button aria-pressed={!folder} onClick={() => choose()}>
            <ListFilter />
            {t('allRoles')}
          </button>
        </div>
        {roleIds
          .filter((role) => templateEnabled || toolsFor(role).length > 0)
          .map((role) => (
            <button
              key={role}
              aria-pressed={role === folder}
              style={{ '--role': roles[role].tone } as React.CSSProperties}
              onClick={() => choose(role)}
            >
              <Crew role={role} size={36} />
              {roles[role].title}
            </button>
          ))}
      </div>
      <label className="search">
        <Search />
        <input
          type="search"
          aria-label={t('searchRole')}
          value={query}
          placeholder={t('rolePlaceholder')}
          onChange={(event) => setQuery(event.target.value)}
        />
      </label>
      {!tool ? (
        <p className="empty">{t('roleEmpty')}</p>
      ) : (
        <div className="desk-body" style={{ '--role': roles[roleOf(tool)].tone } as React.CSSProperties}>
          <div className="tree">
            <ToolTree list={entries} selected={tool.id} select={select} filter={filter} />
          </div>
          <section className="spec" key={tool.id}>
            <small>{[roles[roleOf(tool)].title, ...(tool.group ?? []), tool.name].join('   /   ')}</small>
            <div className="row">
              <h3>
                <ToolMark id={tool.id} size={22} />
                {tool.name}
              </h3>
              {scenario && launch && (
                <button className="primary start-flow" onClick={() => launch(scenario)}>
                  <Play />
                  {t('startSimulation')}
                </button>
              )}
            </div>
            <p>{tool.description}</p>
            {tool.planned && (
              <p className="reserve-note">{t('toolNotBound', { id: tool.toolId ?? tool.id })}</p>
            )}
            {tool.workflow && (
              <>
                <h4>{t('flowSteps', { count: tool.workflow.steps.length })}</h4>
                <ol className="flow-steps">
                  {tool.workflow.steps.map((step, index) => {
                    const node = step.op.split('.')[0]
                    const current = live.filter(
                      (task) => task.scenario === scenario && last(task).index === index
                    )
                    return (
                      <li
                        key={index}
                        title={exampleText(step.summary, locale())}
                        className={current.length ? 'present' : ''}
                      >
                        <code>{String(index + 1).padStart(2, '0')}</code>
                        <span>{exampleText(step.title, locale())}</span>
                        <small>
                          {names.get(node)}
                          {current.length > 0 && ' · ' + current.map((task) => task.id).join(' · ')}
                        </small>
                      </li>
                    )
                  })}
                </ol>
              </>
            )}
            {matching.some((item) => item.scenario === 'offline' && last(item).status === 'failed') && (
              <p className="warning">{t('sessionExpired')}</p>
            )}
            {!tool.workflow && !!tool.capabilities.length && (
              <h4>{t('toolCapabilities', { count: tool.capabilities.length })}</h4>
            )}
            {!tool.workflow &&
              tool.capabilities.map((cap) => {
                const running = matching.filter(
                  (item) => last(item).op === (tool.toolId ?? tool.id) + '.' + cap.id
                )
                return (
                  <div className="capability" key={cap.id}>
                    <div>
                      <strong>{cap.name}</strong>
                      <p>
                        {tool.toolId ?? tool.id}.{cap.id}
                      </p>
                    </div>
                    <span>
                      {running.length ? running.map((item) => item.id).join(' · ') + ' / ' : ''}
                      {cap.intervalSeconds ? t('interval', { count: cap.intervalSeconds }) + ' · ' : ''}
                      {cap.stage !== undefined ? stages[cap.stage] : kinds[cap.kind]}
                    </span>
                  </div>
                )
              })}
            <h4>{t('recentEvents')}</h4>
            {recent.map((event) => (
              <div className="recent" key={event.eventId}>
                <code>{event.taskId}</code>
                {event.title}
              </div>
            ))}
            {!recent.length && <p>{t('noEvents')}</p>}
          </section>
        </div>
      )}
      <small>{t(monitoring ? 'catalogNote' : 'simulationNote')}</small>
    </div>
  )
}
