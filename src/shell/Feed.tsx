import { useState, useRef, useEffect } from 'react'
import { Activity, ChevronUp, ChevronDown, ListFilter } from 'lucide-react'
import { active, last, type Task } from '../core/runtime'
import { names, nodeFor, roleByNode, roles, stages } from '../core/catalog'
import { signal } from '../core/traffic'
import { time } from '../panels'
import { messages } from '../i18n'
import zh from '../locales/zh/app'
import en from '../locales/en/app'

const t = messages(zh, en)

export function useRevealSelected(selected: ReadonlySet<string>, visible = true) {
  const scroll = useRef<HTMLDivElement>(null)
  const first = selected.values().next().value
  useEffect(() => {
    const panel = scroll.current
    if (!visible || !panel || !first) return
    const row = panel.querySelector<HTMLElement>(`[data-task="${CSS.escape(first)}"]`)
    if (!row) return
    if (row.offsetTop < panel.scrollTop) panel.scrollTop = row.offsetTop
    else if (row.offsetTop + row.offsetHeight > panel.scrollTop + panel.clientHeight)
      panel.scrollTop = row.offsetTop + row.offsetHeight - panel.clientHeight
  }, [first, visible])
  return scroll
}

function Tracks({
  tasks,
  selected,
  focus
}: {
  tasks: Task[]
  selected: ReadonlySet<string>
  focus: (id: string) => void
}) {
  const visible = tasks.filter((item) => active(item) || selected.has(item.id))
  const scroll = useRevealSelected(selected)
  return (
    <div className="tracks">
      <div className="track-heading">
        <span>{t('task')}</span>
        {stages.map((stage, index) => (
          <span key={stage} title={stage} data-stage={index + 1}>
            {stage}
          </span>
        ))}
        <span>{t('currentStep')}</span>
      </div>
      <div className="track-list" ref={scroll}>
        {visible.map((item) => {
          const event = last(item)
          const current = item.steps[event.index].stage
          const reached = new Map(
            item.events.map((trace) => [item.steps[trace.index].stage, roleByNode.get(nodeFor(trace))])
          )
          const path = new Set(item.steps.map((step) => step.stage))
          return (
            <button
              key={item.id}
              data-task={item.id}
              aria-pressed={selected.has(item.id)}
              className={'track ' + (selected.has(item.id) ? 'chosen ' : '') + event.status}
              style={{ '--tone': signal(item) } as React.CSSProperties}
              onClick={() => focus(item.id)}
            >
              <code>
                <i />
                {item.id}
              </code>
              {stages.map((stage, index) => (
                <span
                  key={stage}
                  title={stage}
                  style={
                    index === current
                      ? undefined
                      : ({ '--active': roles[reached.get(index)!]?.tone ?? '#858277' } as React.CSSProperties)
                  }
                  className={
                    index === current
                      ? 'here'
                      : reached.has(index)
                        ? 'visited'
                        : path.has(index)
                          ? 'future'
                          : 'skip'
                  }
                >
                  <b />
                </span>
              ))}
              <strong>{event.title}</strong>
            </button>
          )
        })}
      </div>
    </div>
  )
}

export function Feed({
  tasks,
  selected,
  focus,
  replay
}: {
  tasks: Task[]
  selected: ReadonlySet<string>
  focus: (id: string) => void
  replay: boolean
}) {
  const [folded, setFolded] = useState(false)
  const [logs, setLogs] = useState(false)
  const [onlySelected, setOnlySelected] = useState(false)
  useEffect(() => {
    if (!selected.size) setOnlySelected(false)
  }, [selected.size])
  const filtering = onlySelected && !replay && selected.size > 0
  const filtered = filtering ? tasks.filter((item) => selected.has(item.id)) : tasks
  const totalEvents = filtered.reduce((count, item) => count + item.events.length, 0)
  const events =
    !folded && (logs || replay)
      ? filtered
          .flatMap((item) => item.events)
          .sort((before, after) => after.timestamp - before.timestamp || after.sequence - before.sequence)
          .slice(0, 100)
      : []
  return (
    <section className={'feed ' + (folded ? 'folded' : '')}>
      <div className="row">
        <div className="feed-nav">
          {!replay && (
            <button
              aria-pressed={!logs}
              onClick={() => {
                setLogs(false)
                setFolded(false)
              }}
            >
              <Activity />
              {t('tracks')}
              <span>{tasks.filter((task) => active(task) || selected.has(task.id)).length}</span>
            </button>
          )}
          <button
            aria-pressed={logs || replay}
            onClick={() => {
              setLogs(true)
              setFolded(false)
            }}
          >
            {replay ? t('pastEvents') : t('liveEvents')}
            <span>{totalEvents}</span>
          </button>
        </div>
        <div className="inline">
          {!replay && logs && (
            <button
              className="filter"
              disabled={!selected.size}
              title={selected.size ? t('selectedOnly') : t('pickFirst')}
              onClick={() => setOnlySelected(!filtering)}
              aria-pressed={filtering}
            >
              <ListFilter />
              {filtering ? t('picked', { count: selected.size }) : t('allTasks')}
            </button>
          )}
          <button
            className="square"
            aria-label={folded ? t('expand') : t('collapse')}
            onClick={() => setFolded(!folded)}
          >
            {folded ? <ChevronUp /> : <ChevronDown />}
          </button>
        </div>
      </div>
      {!folded && !logs && !replay && <Tracks tasks={tasks} selected={selected} focus={focus} />}
      {!folded && (logs || replay) && (
        <div className="logs">
          {events.map((event) => (
            <button
              key={event.eventId}
              disabled={replay}
              aria-pressed={selected.has(event.taskId)}
              title={event.summary}
              onClick={() => focus(event.taskId)}
              style={
                { '--tone': roles[roleByNode.get(nodeFor(event))!]?.tone ?? '#56514e' } as React.CSSProperties
              }
            >
              <time>{time(event.timestamp)}</time>
              <span className={'log-source ' + event.status}>{names.get(event.nodeId)}</span>
              <span className="log-text">{event.summary}</span>
              <code>{event.taskId}</code>
            </button>
          ))}
        </div>
      )}
    </section>
  )
}
