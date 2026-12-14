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
import { describeCode } from './records'
import { bridge } from './client'
import { names, nodeFor, roleByNode, roles } from './core/catalog'
import { last, type Task } from './core/runtime'
import { repo, revision } from './simulator/scenarios'
import { signal } from './core/traffic'
import { hasAssistant, monitoring } from './monitor'
import { Badge, time, waitLabel } from './panels'
import { usageLabel } from './core/desktop'
import alertZh from './locales/zh/desktop'
import alertEn from './locales/en/desktop'
import { locale, messages } from './i18n'
import zh from './locales/zh/network'
import en from './locales/en/network'

const t = messages(zh, en)

function Steps({ task, readOnly, paused }: { task: Task; readOnly: boolean; paused: boolean }) {
  const event = last(task)
  const allowed = !paused && !readOnly
  const act = (type: 'accept' | 'reject' | 'retry') => {
    if (allowed) bridge.send({ type, id: task.id, eventId: event.eventId })
  }
  return (
    <>
      <div className="trace-steps">
        {task.truncated && <small>{t('recentSteps')}</small>}
        {task.events.map((item, index) => {
          const definition = item.code && describeCode(item.code)
          const current = index === task.events.length - 1
          const node = nodeFor(item)
          const role = roleByNode.get(node)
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
                <small>{role ? roles[role].title + '  /  ' + names.get(node) : t('localDispatcher')}</small>
                {(monitoring || item.status !== 'waiting') && (
                  <p title={item.summary}>
                    {definition && <>{definition.title} · </>}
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
            ? t('respondInChat')
            : t('awaitingExecutor')}
        </p>
      )}
      {!monitoring && event.status === 'waiting' && (
        <div className="confirmation">
          <strong>
            <ShieldCheck />
            {task.confirmation?.title ?? t('confirmPullRequest', { number: task.number })}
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
                {t('reject')}
              </button>
              <button disabled={!allowed} className="primary" onClick={() => act('accept')}>
                <Check />
                {task.confirmation ? t('confirmSimulation') : t('approve')}
              </button>
            </div>
          )}
        </div>
      )}
      {event.status === 'failed' && !readOnly && (
        <button disabled={!allowed} className="retry" onClick={() => act('retry')}>
          <RotateCcw />
          {task.scenario === 'reply'
            ? t('retryReply')
            : task.scenario === 'offline'
              ? t('reconnect')
              : t('retryStep')}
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

function UsageLine({ task }: { task: Task }) {
  if (!task.usage) return null
  return (
    <div className="task-usage">
      <span>{(locale() === 'en' ? alertEn : alertZh).usage}</span> {usageLabel(task.usage, locale(), true)}
    </div>
  )
}

function TraceLink({ task, inspect }: Pick<Props, 'inspect'> & { task: Task }) {
  if (!task.traceId) return null
  return (
    <button
      className="trace-id"
      title={t('viewRelatedLogs', { id: task.traceId })}
      onClick={() => inspect(task.traceId)}
    >
      {t('logsForTrace', { id: task.traceId })}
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
        <button
          className="square"
          aria-label={t('deselectTask', { id: task.id })}
          onClick={() => remove(task.id)}
        >
          <X />
        </button>
      </div>
      {open && (
        <>
          <UsageLine task={task} />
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
    <section className="detail" aria-label={t('tracesTitle')}>
      <div className="row">
        <h3>
          {t('tracesTitle')}
          {multiple && <span>{tasks.length}</span>}
        </h3>
        {first && (
          <div className="inline">
            {!multiple && <code>{first.id}</code>}
            {!replay && (
              <button className="filter clear-picks" onClick={clear} title={t('clearSelectionHint')}>
                <X />
                {multiple ? t('clearSelection') : t('deselect')}
              </button>
            )}
          </div>
        )}
      </div>
      {!first ? (
        <div className="trace-placeholder">
          <ListChecks />
          <strong>{t('tracePlaceholder')}</strong>
          <p>{t('howToSelect')}</p>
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
          <UsageLine task={first} />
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
