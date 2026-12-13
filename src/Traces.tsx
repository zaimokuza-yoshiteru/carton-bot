import { useLayoutEffect, useRef, useState } from 'react'
import {
  AlarmClock,
  Check,
  ChevronDown,
  Circle,
  CircleAlert,
  ListChecks,
  RotateCcw,
  ShieldCheck,
  X
} from 'lucide-react'
import { bridge } from './client'
import { names, roleByNode, roles } from './core/catalog'
import { last, type Task } from './core/runtime'
import { repo, revision } from './core/scenarios'
import { signal } from './core/traffic'
import { hasAssistant, monitoring } from './monitor'
import { Badge, time, waitLabel } from './panels'

function Steps({ task, readOnly, paused }: { task: Task; readOnly: boolean; paused: boolean }) {
  const event = last(task)
  const allowed = !paused && !readOnly
  const act = (type: 'accept' | 'reject' | 'retry') => {
    if (allowed) bridge.send({ type, id: task.id, eventId: event.eventId })
  }
  return (
    <>
      <div className="trace-steps">
        {task.truncated && <small>仅显示最近 24 个步骤</small>}
        {task.events.map((item, index) => {
          const current = index === task.events.length - 1
          const role = roleByNode.get(item.nodeId)
          return (
            <div
              key={item.eventId}
              className={'trace ' + (current ? item.status : 'past')}
              style={{ '--tone': role ? roles[role].tone : '#514e47' } as React.CSSProperties}
            >
              <span className="marker">
                {current && item.status === 'waiting' ? (
                  <AlarmClock />
                ) : current && item.status === 'running' ? (
                  <Circle />
                ) : ['failed', 'blocked'].includes(item.status) ? (
                  <CircleAlert />
                ) : item.status === 'rejected' ? (
                  <X />
                ) : (
                  <Check />
                )}
              </span>
              <div className="trace-body">
                <div className="row">
                  <strong>{item.title}</strong>
                  <time>{time(item.timestamp)}</time>
                </div>
                <small>{role ? roles[role].title + '  /  ' + names.get(item.nodeId) : '本地调度'}</small>
                {(monitoring || item.status !== 'waiting') && (
                  <p title={item.summary}>
                    {item.status === 'waiting' && item.wait ? waitLabel(item.wait) : item.summary}
                  </p>
                )}
              </div>
            </div>
          )
        })}
      </div>
      {monitoring && event.status === 'waiting' && (
        <p className="readonly-note">
          {event.summary.startsWith('CONFIRM_REQUIRED') && hasAssistant
            ? '请返回发起操作的对话，在确认卡上批准或拒绝。'
            : '等待执行器更新状态。'}
        </p>
      )}
      {!monitoring && event.status === 'waiting' && (
        <div className="confirmation">
          <strong>
            <ShieldCheck />
            {task.confirmation?.title ?? '确认模拟批准 PR #' + task.number + '？'}
          </strong>
          <p>
            {task.confirmation?.scope ?? (
              <>
                {repo} <span>·</span> <code>{revision}</code>
              </>
            )}
          </p>
          {!readOnly && (
            <div className="buttons">
              <button disabled={!allowed} onClick={() => act('reject')}>
                拒绝
              </button>
              <button disabled={!allowed} className="primary" onClick={() => act('accept')}>
                <Check />
                {task.confirmation ? '确认模拟' : '确认批准'}
              </button>
            </div>
          )}
        </div>
      )}
      {event.status === 'failed' && !readOnly && (
        <button disabled={!allowed} className="retry" onClick={() => act('retry')}>
          <RotateCcw />
          {task.scenario === 'reply'
            ? '仅重试回复'
            : task.scenario === 'offline'
              ? '模拟重新连接'
              : '重试当前步骤'}
        </button>
      )}
    </>
  )
}

type Props = {
  tasks: Task[]
  paused: boolean
  readOnly: boolean
  replay: boolean
  inspect: (query?: string) => void
  remove: (id: string) => void
  clear: () => void
}

function TraceLink({ task, inspect }: Pick<Props, 'inspect'> & { task: Task }) {
  if (!task.traceId) return null
  return (
    <button
      className="trace-id"
      title={'查看关联日志 · ' + task.traceId}
      onClick={() => inspect(task.traceId)}
    >
      日志 · {task.traceId}
    </button>
  )
}

function TraceGroup({
  task,
  paused,
  readOnly,
  inspect,
  remove
}: Omit<Props, 'tasks' | 'clear' | 'replay'> & { task: Task }) {
  const [open, setOpen] = useState(true)
  return (
    <section className="trace-group" style={{ '--tone': signal(task) } as React.CSSProperties}>
      <div className="row">
        <button className="trace-expand" onClick={() => setOpen(!open)} aria-expanded={open}>
          <ChevronDown />
          <code>{task.id}</code>
          <strong>{last(task).title}</strong>
          <Badge task={task} status={last(task).status} />
        </button>
        <button className="square" aria-label={'取消选择 ' + task.id} onClick={() => remove(task.id)}>
          <X />
        </button>
      </div>
      {open && (
        <>
          <TraceLink task={task} inspect={inspect} />
          <Steps task={task} readOnly={readOnly} paused={paused} />
        </>
      )}
    </section>
  )
}

export function Traces({ tasks, paused, readOnly, replay, inspect, remove, clear }: Props) {
  const [first] = tasks
  const multiple = tasks.length > 1
  const scroll = useRef<HTMLDivElement>(null)
  const follow = useRef(true)
  const latest = !multiple && first ? last(first).eventId : undefined
  useLayoutEffect(() => {
    follow.current = true
    if (scroll.current) scroll.current.scrollTop = multiple ? 0 : scroll.current.scrollHeight
  }, [first?.id, multiple])
  useLayoutEffect(() => {
    if (latest && follow.current && scroll.current) scroll.current.scrollTop = scroll.current.scrollHeight
  }, [latest])
  return (
    <section className="detail" aria-label="执行轨迹">
      <div className="row">
        <h3>执行轨迹{multiple && <span>{tasks.length}</span>}</h3>
        {first && (
          <div className="inline">
            {!multiple && <code>{first.id}</code>}
            {!replay && (
              <button className="filter clear-picks" onClick={clear} title="清空选择 (Esc)">
                <X />
                {multiple ? '清空选择' : '取消选择'}
              </button>
            )}
          </div>
        )}
      </div>
      {!first ? (
        <div className="trace-placeholder">
          <ListChecks />
          <strong>选择任务查看轨迹</strong>
          <p>在队列或轨道中点选多个任务，再点一次即可取消。</p>
        </div>
      ) : multiple ? (
        <div className="trace-groups" ref={scroll}>
          {tasks.map((task) => (
            <TraceGroup
              key={task.id}
              task={task}
              paused={paused}
              readOnly={readOnly}
              inspect={inspect}
              remove={remove}
            />
          ))}
        </div>
      ) : (
        <>
          <TraceLink task={first} inspect={inspect} />
          <div
            className="timeline"
            ref={scroll}
            onScroll={(event) => {
              const el = event.currentTarget
              follow.current = el.scrollHeight - el.scrollTop - el.clientHeight < 30
            }}
          >
            <Steps task={first} paused={paused} readOnly={readOnly} />
          </div>
        </>
      )}
    </section>
  )
}
