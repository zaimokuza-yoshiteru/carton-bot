import { monitoring, templateEnabled } from './monitor'
import { useId, useState } from 'react'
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
import { scenarioForFlow, type FlowId } from './core/workflows'
import { pathFor } from './core/traffic'
import crew from './avatars/crew.png'
import {
  connectors,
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
  const Symbol = icons[id] ?? (connectors.find((tool) => tool.id === id)?.workflow ? Workflow : Boxes)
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
  for (const tool of list) {
    const folder = tool.group?.[level]
    if (folder) {
      if (!folders.has(folder)) folders.set(folder, [])
      folders.get(folder)!.push(tool)
    } else direct.push(tool)
  }
  return (
    <>
      {direct.map((tool) => (
        <button key={tool.id} aria-pressed={tool.id === selected} onClick={() => select(tool.id)}>
          <ToolMark id={tool.id} />
          <span>{tool.name}</span>
          <small>{tool.planned ? '预留' : tool.workflow ? '流程' : tool.capabilities.length}</small>
        </button>
      ))}
      {[...folders].map(([name, tools]) => (
        <details key={name} open={!!filter || tools.some((tool) => tool.id === selected)}>
          <summary>
            {name} · {tools.length}
          </summary>
          <ToolTree level={level + 1} list={tools} selected={selected} select={select} filter={filter} />
        </details>
      ))}
    </>
  )
}

export type DeskProps = {
  configure: (role?: Role) => void
  id: string
  tasks: Task[]
  select: (id: string) => void
  launch?: (scenario: FlowId) => void
}

function matches(tool: Connector, filter: string) {
  return [
    tool.id,
    tool.name,
    tool.description,
    roles[roleOf(tool)].title,
    ...(tool.group ?? []),
    ...tool.capabilities.flatMap((capability) => [capability.name, capability.id]),
    ...(tool.workflow?.steps.flatMap((step) => [step.title, step.op, names.get(step.op.split('.')[0])]) ?? [])
  ]
    .join(' ')
    .toLowerCase()
    .includes(filter)
}

const available = monitoring ? '已注册' : '可模拟'
const modes = ['全部', available, ...(monitoring ? [] : ['流程' as const]), '预留', '任务中'] as const

export function CrewDesk({ id, tasks, select, launch, configure }: DeskProps) {
  const [query, setQuery] = useState('')
  const [mode, setMode] = useState<(typeof modes)[number]>('全部')
  if (id !== 'view:matrix')
    return <ToolDetails id={id} tasks={tasks} select={select} launch={launch} configure={configure} />
  const counts = new Map<string, number>()
  for (const task of tasks.filter(active)) {
    const current = pathFor(task, false).at(-1)
    if (current) counts.set(current, (counts.get(current) ?? 0) + 1)
  }
  const sets = {
    全部: connectors,
    已注册: connectors.filter((tool) => tool.observed),
    可模拟: connectors.filter((tool) => !tool.planned),
    流程: connectors.filter((tool) => tool.workflow),
    预留: connectors.filter((tool) => tool.planned),
    任务中: connectors.filter((tool) => counts.has(tool.id))
  }
  const entries = sets[mode].filter((tool) => matches(tool, query.trim().toLowerCase()))
  const columns = Math.max(
    1,
    ...roleIds.map((role) => entries.filter((tool) => roleOf(tool) === role).length)
  )
  return (
    <div className="matrix">
      <button className="configure" onClick={() => configure()}>
        <Settings2 />
        分组配置
      </button>
      <div className="matrix-toolbar">
        <div className="matrix-filters">
          {modes
            .filter((option) => option !== '预留' || templateEnabled || sets.预留.length > 0)
            .map((option) => (
              <button key={option} aria-pressed={mode === option} onClick={() => setMode(option)}>
                {option}
                <span>{sets[option].length}</span>
              </button>
            ))}
        </div>
        <label className="search">
          <Search />
          <input
            type="search"
            aria-label="搜索工具矩阵"
            placeholder="查找工具、岗位或流程依赖"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
        </label>
      </div>
      <div className="matrix-body" style={{ '--columns': columns } as React.CSSProperties}>
        {!entries.length && <p className="empty">没有符合条件的工具</p>}
        {roleIds.map((role) => {
          const tools = toolsFor(role).filter((tool) => entries.includes(tool))
          if (!tools.length && (!templateEnabled || mode !== '全部' || query.trim() || toolsFor(role).length))
            return null
          return (
            <div
              className="matrix-row"
              key={role}
              style={{ '--role': roles[role].tone } as React.CSSProperties}
            >
              <button className="matrix-role" onClick={() => select('role:' + role)}>
                <Crew role={role} size={38} />
                {roles[role].title}
              </button>
              {!tools.length && (
                <button className="empty-kit" onClick={() => configure(role)}>
                  添加工具
                </button>
              )}
              {tools.map((tool) => {
                const count = counts.get(tool.id)
                const type = tool.planned ? '预留' : tool.workflow ? '流程' : available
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
        <span>
          显示 {entries.length} / {connectors.length} 个工具
        </span>
        <span>
          <i />
          {available}　
          {(templateEnabled || sets.预留.length > 0) && (
            <>
              <i className="planned" />
              预留　
            </>
          )}
          {!monitoring && (
            <>
              <Workflow />
              流程　
            </>
          )}
          <b>1</b> 任务数
        </span>
      </div>
    </div>
  )
}

function ToolDetails({ id, tasks, select, launch, configure }: DeskProps) {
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
  const matching = tool ? live.filter((task) => last(task).nodeId === tool.id) : []
  const recent = tool
    ? tasks
        .flatMap((task) =>
          scenario
            ? task.scenario === scenario
              ? task.events
              : []
            : task.events.filter((event) => event.nodeId === tool.id)
        )
        .sort((before, after) => after.timestamp - before.timestamp || after.sequence - before.sequence)
        .slice(0, 4)
    : []
  const kinds = {
    collector: '采集',
    read: '只读',
    approval: '需确认',
    local: '本地',
    analysis: '分析',
    reply: '反馈'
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
          <button onClick={() => select('view:matrix')}>
            <Grid3X3 />
            工具矩阵
          </button>
          <button className="edit-folder" onClick={() => configure(folder)}>
            <Settings2 />
            分组配置
          </button>
          <button aria-pressed={!folder} onClick={() => choose()}>
            <ListFilter />
            全部岗位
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
          aria-label="搜索岗位工具"
          value={query}
          placeholder="在当前岗位范围内查找工具、分组或操作"
          onChange={(event) => setQuery(event.target.value)}
        />
      </label>
      {!tool ? (
        <p className="empty">没有匹配的工具</p>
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
                  启动模拟
                </button>
              )}
            </div>
            <p>{tool.description}</p>
            {tool.planned && <p className="reserve-note">预留 · {tool.id} · 尚未绑定操作</p>}
            {tool.workflow && (
              <>
                <h4>流程步骤 · {tool.workflow.steps.length}</h4>
                <ol className="flow-steps">
                  {tool.workflow.steps.map((step, index) => {
                    const node = step.op.split('.')[0]
                    const current = live.filter(
                      (task) => task.scenario === scenario && last(task).index === index
                    )
                    return (
                      <li key={index} title={step.summary} className={current.length ? 'present' : ''}>
                        <code>{String(index + 1).padStart(2, '0')}</code>
                        <span>{step.title}</span>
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
              <p className="warning">模拟会话已过期，请在失败任务中重新连接。</p>
            )}
            {!tool.workflow && !!tool.capabilities.length && <h4>工具能力 · {tool.capabilities.length}</h4>}
            {!tool.workflow &&
              tool.capabilities.map((cap) => {
                const running = matching.filter((item) => last(item).op === tool.id + '.' + cap.id)
                return (
                  <div className="capability" key={cap.id}>
                    <div>
                      <strong>{cap.name}</strong>
                      <p>
                        {tool.id}.{cap.id}
                      </p>
                    </div>
                    <span>
                      {running.length ? running.map((item) => item.id).join(' · ') + ' / ' : ''}
                      {cap.intervalSeconds ? cap.intervalSeconds + ' 秒 · ' : ''}
                      {cap.stage !== undefined ? stages[cap.stage] : kinds[cap.kind]}
                    </span>
                  </div>
                )
              })}
            <h4>近期事件</h4>
            {recent.map((event) => (
              <div className="recent" key={event.eventId}>
                <code>{event.taskId}</code>
                {event.title}
              </div>
            ))}
            {!recent.length && <p>尚未产生事件</p>}
          </section>
        </div>
      )}
      <small>
        {monitoring
          ? '工具目录仅展示操作，实际可用能力以执行器授权为准'
          : '仅本机模拟 · 采集间隔为声明值，未连接外部服务'}
      </small>
    </div>
  )
}
