import { monitoring } from './monitor'
import { CrewDesk, type DeskProps } from './Crew'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Play, X, ArrowRight, Layers, Search } from 'lucide-react'
import { connectors, stages } from './core/catalog'
import { scenarios, type Launch } from './core/scenarios'
import { labels, last, taskLabel, type Task, type Status, type Trace } from './core/runtime'
import { Icon, stageIcons } from './icons'

export const time = (timestamp: number) => new Date(timestamp).toLocaleTimeString('zh-CN', { hour12: false })
export const source = (task: Task) => task.events[0].nodeId

export function waitLabel({ polls, elapsedMs }: NonNullable<Trace['wait']>) {
  const seconds = Math.floor(elapsedMs / 1000)
  const minutes = Math.floor(seconds / 60)
  const duration =
    minutes >= 60
      ? Math.floor(minutes / 60) + ' 小时 ' + (minutes % 60) + ' 分钟'
      : minutes
        ? minutes + ' 分钟'
        : seconds
          ? seconds + ' 秒'
          : '不足 1 秒'
  return '已检查 ' + polls + ' 次 · 等待' + (seconds ? ' ' : '') + duration
}

export function Badge({ status, task }: { status: Status; task?: Task }) {
  return (
    <span className={'badge ' + status}>
      <i />
      {task ? taskLabel(task) : monitoring && status === 'failed' ? '执行失败' : labels[status]}
    </span>
  )
}

export function Modal({
  children,
  close,
  title,
  wide
}: {
  children: ReactNode
  close: () => void
  title: string
  wide?: boolean
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const element = dialog.current!
    element.showModal()
    return () => element.close()
  }, [])
  return (
    <dialog
      ref={dialog}
      className={wide ? 'wide' : ''}
      onCancel={(event) => {
        event.preventDefault()
        close()
      }}
      onMouseDown={(event) => {
        if (event.target === dialog.current) close()
      }}
    >
      <div className="modal">
        <div className="row">
          <h2>{title}</h2>
          <button className="square" aria-label="关闭" onClick={close}>
            <X />
          </button>
        </div>
        {children}
      </div>
    </dialog>
  )
}

export function Lab({ launch, remaining }: { launch: (scenario: Launch) => void; remaining: number }) {
  return (
    <>
      <p>选择一个场景启动模拟任务。所有数据均为虚构，不连接外部服务。</p>
      <button className="batch" disabled={remaining < 3} onClick={() => launch('workflows')}>
        <Layers />
        并行模拟应用部署、异常排查、每日同步
        <ArrowRight />
      </button>
      <div className="lab">
        {Object.entries(scenarios).map(([key, [title, description, icon]]) => (
          <button key={key} disabled={!remaining} onClick={() => launch(key as Launch)}>
            <Icon id={icon} />
            <div>
              <strong>{title}</strong>
              <p>{description}</p>
            </div>
            <Play size={15} />
          </button>
        ))}
      </div>
      <button className="batch" disabled={remaining < 3} onClick={() => launch('parallel')}>
        <Layers />
        并行启动 PR、邮件、Jira 三个任务
        <ArrowRight />
      </button>
      {remaining < 3 && <p>最多同时保留 30 个未处理任务，请先处理待确认或失败任务。</p>}
    </>
  )
}

export function History({ tasks, replay }: { tasks: Task[]; replay: (task: Task) => void }) {
  const [query, setQuery] = useState('')
  const filtered = tasks.filter((task) =>
    [task.name, task.id, task.traceId, taskLabel(task)]
      .join(' ')
      .toLowerCase()
      .includes(query.trim().toLowerCase())
  )
  return (
    <>
      <p>选取一段已记录的轨迹进行回放。回放不会执行工具，也不会暂停后台任务。</p>
      <label className="search">
        <Search />
        <input
          type="search"
          aria-label="搜索任务历史"
          placeholder="搜索任务、编号或状态"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
      </label>
      <div className="history">
        {filtered.length === 0 && <p>没有匹配的记录</p>}
        {filtered.map((task) => (
          <button key={task.id} onClick={() => replay(task)}>
            <Icon id={source(task)} size={25} />
            <div>
              <strong>{task.name}</strong>
              <p>
                {task.id}　{new Date(task.events[0].timestamp).toLocaleString('zh-CN', { hour12: false })} ·{' '}
                {task.events.length} 条事件
              </p>
            </div>
            <Badge status={last(task).status} task={task} />
            <span className="replay-link">
              <Play />
              回放
            </span>
          </button>
        ))}
      </div>
    </>
  )
}

const stageInfo = [
  '采集器产生事件，保留消息来源、时间和可去重标识。',
  '聚合补充消息、引用链与同一业务对象的资料。',
  '模型提出意图与计划。读取 PR 不等于已完成代码审查。',
  '等待确认本次操作的版本、环境或批次。拒绝后任务终止。',
  monitoring ? '记录执行器正在处理的工具操作。' : '对确认范围内的审批、发布或跑批进行模拟。',
  '核对审批状态、测试结果、日志或数据差异。',
  '核验后引用原消息回复。反馈失败只重试反馈。'
]

export function Directory({ id, select, tasks, launch, configure }: DeskProps) {
  const node = connectors.find((connector) => connector.id === id)
  if (/^stage[0-6]$/.test(id) && !node) {
    const index = Number(id.slice(5))
    return (
      <div className="stage-info">
        <Icon id={stageIcons[index]} size={42} />
        <h3>{stages[index]}</h3>
        <p>{stageInfo[index]}</p>
        {tasks
          .filter((task) => task.steps[last(task).index].stage === index)
          .slice(0, 5)
          .map((task) => (
            <div className="row" key={task.id}>
              <span>
                {task.id} · {task.name}
              </span>
              <Badge status={last(task).status} task={task} />
            </div>
          ))}
      </div>
    )
  }
  return <CrewDesk configure={configure} id={id} tasks={tasks} select={select} launch={launch} />
}
