import { monitoring } from './monitor'
import { CrewDesk, type DeskProps } from './Crew'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Play, X, ArrowRight, Layers, Search } from 'lucide-react'
import { connectors, stages } from './core/catalog'
import { exampleText } from './simulator/examples'
import { scenarios, type Launch } from './simulator/scenarios'
import { labels, last, taskLabel, type Task, type Status, type Trace } from './core/runtime'
import { Icon, stageIcons } from './icons'
import { usageLabel } from './core/desktop'
import { locale, messages } from './i18n'
import zh from './locales/zh/network'
import en from './locales/en/network'

const t = messages(zh, en)

const dateLocale = () => (locale() === 'zh' ? 'zh-CN' : 'en-US')
export const time = (timestamp: number) =>
  new Date(timestamp).toLocaleTimeString(dateLocale(), { hourCycle: 'h23' })
export const source = (task: Task) => task.events[0].nodeId

export function waitLabel({ polls, elapsedMs }: NonNullable<Trace['wait']>) {
  const seconds = Math.floor(elapsedMs / 1000)
  const minutes = Math.floor(seconds / 60)
  const duration =
    minutes >= 60
      ? t('durationHours', { hours: Math.floor(minutes / 60), minutes: minutes % 60 })
      : minutes
        ? t('durationMinutes', { minutes })
        : seconds
          ? t('interval', { count: seconds })
          : t('durationBrief')
  return t(polls === 1 ? 'waitingOnce' : 'waiting', {
    count: polls,
    duration: locale() === 'zh' && seconds ? ' ' + duration : duration
  })
}

export function Badge({ status, task }: { status: Status; task?: Task }) {
  return (
    <span className={'badge ' + status}>
      <i />
      {task ? taskLabel(task) : monitoring && status === 'failed' ? t('failed') : labels[status]}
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
      aria-label={title}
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
          <button className="square" aria-label={t('close')} onClick={close}>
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
      <p>{t('chooseScenario')}</p>
      <button className="batch" disabled={remaining < 3} onClick={() => launch('workflows')}>
        <Layers />
        {t('simulateWorkflows')}
        <ArrowRight />
      </button>
      <div className="lab">
        {Object.entries(scenarios).map(([key, [title, description, icon]]) => (
          <button key={key} disabled={!remaining} onClick={() => launch(key as Launch)}>
            <Icon id={icon} />
            <div>
              <strong>{exampleText(title, locale())}</strong>
              <p>{exampleText(description, locale())}</p>
            </div>
            <Play size={15} />
          </button>
        ))}
      </div>
      <button className="batch" disabled={remaining < 3} onClick={() => launch('parallel')}>
        <Layers />
        {t('simulateParallel')}
        <ArrowRight />
      </button>
      {remaining < 3 && <p>{t('taskLimit')}</p>}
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
      <p>{t('historyHint')}</p>
      <label className="search">
        <Search />
        <input
          type="search"
          aria-label={t('searchHistory')}
          placeholder={t('historyPlaceholder')}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
      </label>
      <div className="history">
        {filtered.length === 0 && <p>{t('noHistory')}</p>}
        {filtered.map((task) => (
          <button key={task.id} onClick={() => replay(task)}>
            <Icon id={source(task)} size={25} />
            <div>
              <strong>{task.name}</strong>
              <p>
                {task.id} ·{' '}
                {new Date(task.events[0].timestamp).toLocaleString(dateLocale(), { hourCycle: 'h23' })} ·{' '}
                {t(task.events.length === 1 ? 'oneEvent' : 'events', { count: task.events.length })}
              </p>
              {task.usage && <p>{usageLabel(task.usage, locale(), true)}</p>}
            </div>
            <Badge status={last(task).status} task={task} />
            <span className="replay-link">
              <Play />
              {t('replay')}
            </span>
          </button>
        ))}
      </div>
    </>
  )
}

const stageInfo = [
  'collectInfo',
  'contextInfo',
  'analysisInfo',
  'approvalInfo',
  monitoring ? 'executionInfo' : 'simulationInfo',
  'verifyInfo',
  'feedbackInfo'
] as const

export function Directory({ id, select, tasks, launch, configure }: DeskProps) {
  const node = connectors.find((connector) => connector.id === id)
  if (/^stage[0-6]$/.test(id) && !node) {
    const index = Number(id.slice(5))
    return (
      <div className="stage-info">
        <Icon id={stageIcons[index]} size={42} />
        <h3>{stages[index]}</h3>
        <p>{t(stageInfo[index])}</p>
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
