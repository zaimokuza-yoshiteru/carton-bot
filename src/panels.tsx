import { monitoring } from './monitor'
import { ToolDetails, type DeskProps } from './Crew'
import type { ReactNode } from 'react'
import { useModal } from './focus'
import { Play, X, ArrowRight, Layers } from 'lucide-react'
import { connectors, stages } from './core/catalog'
import { exampleText } from './simulator/examples'
import { scenarios, type Launch } from './simulator/scenarios'
import { labels, last, taskLabel, type Task, type Status, type Trace } from './core/runtime'
import { Icon, stageIcons } from './icons'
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
  const dialog = useModal()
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

const stageInfo = [
  'collectInfo',
  'contextInfo',
  'analysisInfo',
  'approvalInfo',
  monitoring ? 'executionInfo' : 'simulationInfo',
  'verifyInfo',
  'feedbackInfo'
] as const

export function Directory(props: DeskProps) {
  const { id, tasks } = props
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
  return <ToolDetails {...props} />
}
