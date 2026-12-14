import { useEffect, useState } from 'react'
import { ChevronLeft, ChevronRight, Play, RefreshCw, Search, FileSearch, X } from 'lucide-react'
import { ActivityPage } from './shell/ActivityPage'
import { monitoring, taskHistory } from './monitor'
import { active, last, taskLabel, type Task } from './core/runtime'
import { displayTask } from './core/presentation'
import { historyPageSize, type HistoryQuery, type HistoryPage } from './core/history'
import { usageLabel } from './core/desktop'
import { Badge, source } from './panels'
import { Icon } from './icons'
import { locale, messages } from './i18n'
import { dayOf, recordText as r, describeCode } from './records'
import zh from './locales/zh/network'
import en from './locales/en/network'

const t = messages(zh, en)
type Props = {
  tasks: Task[]
  replay: (task: Task) => void
  query: HistoryQuery
  setQuery: (query: HistoryQuery) => void
  inspect: (task: Task) => void
}

function matches(task: Task, { q, traceId, source, tool, date }: HistoryQuery) {
  if (traceId && traceId !== task.traceId) return false
  if (source && !task.events.some((e) => e.source === source)) return false
  if (tool && !task.events.some((e) => e.op.split('.')[0] === tool)) return false
  if (date && (active(task) || dayOf(last(task).timestamp) !== date)) return false
  return [
    task.name,
    task.id,
    task.traceId,
    taskLabel(task),
    ...task.events.flatMap((e) => [e.op, e.source, e.code])
  ]
    .join(' ')
    .toLowerCase()
    .includes(q?.trim().toLowerCase() ?? '')
}

export function History({ tasks, query, setQuery: set, inspect, replay }: Props) {
  const [loaded, show] = useState<{ query: HistoryQuery; page: HistoryPage }>()
  const page = loaded?.query === query ? loaded.page : undefined
  const [failed, fail] = useState(false)
  const { q = '', offset = 0, date = '', tool, source: origin, traceId } = query
  // Refresh only after a task reaches a terminal state, never on every live poll.
  const latest = tasks
    .filter((task) => !active(task))
    .map((task) => task.traceId)
    .join(':')
  useEffect(() => {
    if (!monitoring) return
    let disposed = false
    fail(false)
    let timer = window.setTimeout(refresh, q ? 170 : 0)
    async function refresh() {
      try {
        const page = await taskHistory(query)
        if (disposed) return
        if (offset && offset >= page.total) return set({ ...query, offset: 0 })
        show({ query, page })
        if (page.sync === 'importing') timer = window.setTimeout(refresh, 1500)
      } catch {
        if (!disposed) {
          show(undefined)
          fail(true)
        }
      }
    }
    return () => {
      disposed = true
      window.clearTimeout(timer)
    }
  }, [query, latest, set])
  const archived = (page?.tasks ?? []).map(displayTask)
  const local =
    offset && !failed
      ? []
      : tasks.filter((task) => (!monitoring || failed || active(task)) && matches(task, query))
  const visible = [
    ...local,
    ...archived.filter((task) => !local.some((current) => current.traceId === task.traceId))
  ]
  const filter = tool || origin || traceId
  const loading = monitoring && !page && !failed
  return (
    <ActivityPage
      title={r('history')}
      hint={
        monitoring
          ? traceId
            ? r('historyHint')
            : filter
              ? r('scopeHint')
              : r('archiveHint')
          : t('historyHint')
      }
    >
      <section className="activity-card history-panel">
        <div className="archive-search">
          <label className="search">
            <Search />
            <input
              type="search"
              maxLength={128}
              aria-label={t('searchHistory')}
              placeholder={t('historyPlaceholder')}
              value={q}
              onChange={(e) => set({ ...query, q: e.target.value, offset: 0 })}
            />
          </label>
          {monitoring && (
            <>
              <input
                type="date"
                aria-label={r('completedOn')}
                title={r('completedOn')}
                value={date}
                onChange={(e) => set({ ...query, date: e.target.value, offset: 0 })}
              />
              <button
                className="square"
                aria-label={r('refresh')}
                title={r('refresh')}
                onClick={() => set({ ...query })}
              >
                <RefreshCw />
              </button>
            </>
          )}
        </div>
        {(filter || date || q) && (
          <div className="archive-scope">
            <code>{filter}</code>
            <button onClick={() => set({})}>
              <X />
              {r('reset')}
            </button>
          </div>
        )}
        {failed && <p role="alert">{r('archiveFailed')}</p>}
        {page?.sync && <p role="status">{r(page.sync)}</p>}
        <div className="history" aria-busy={loading}>
          {loading && <p role="status">{r('loading')}</p>}
          {!loading && !page?.sync && !failed && !visible.length && (
            <p>{traceId ? r('expired') : t('noHistory')}</p>
          )}
          {visible.map((task) => {
            const end = last(task)
            const problem = end.code && ['failed', 'blocked'].includes(end.status) ? end.code : ''
            return (
              <div key={task.id} className="archive-entry">
                <button className="archive-play" onClick={() => replay(task)}>
                  <Icon id={source(task)} size={25} />
                  <div>
                    <strong>{task.name}</strong>
                    <p>
                      {task.imported && <b>{r('imported')} · </b>}
                      {task.id} · {new Date(end.timestamp).toLocaleString(locale(), { hourCycle: 'h23' })} ·{' '}
                      {t(task.events.length === 1 ? 'oneEvent' : 'events', { count: task.events.length })}
                    </p>
                    {problem && <p className="archive-code">{describeCode(problem)?.title ?? problem}</p>}
                    {task.usage && <p>{usageLabel(task.usage, locale(), true)}</p>}
                  </div>
                  <Badge status={end.status} task={task} />
                  <span className="replay-link">
                    <Play />
                    {t('replay')}
                  </span>
                </button>
                {task.traceId && (
                  <button
                    className="archive-inspect"
                    aria-label={r('detail') + ' · ' + task.id}
                    title={r('detail')}
                    onClick={() => inspect(task)}
                  >
                    <FileSearch />
                  </button>
                )}
              </div>
            )
          })}
        </div>
        {visible.some((task) => task.imported) && <p>{r('importedHint')}</p>}
        {!!page?.total && (
          <div className="archive-pager">
            <span role="status">
              {r('page', {
                page: 1 + offset / historyPageSize,
                pages: Math.ceil(page.total / historyPageSize),
                count: page.total
              })}
            </span>
            <button
              className="square"
              aria-label={r('previous')}
              disabled={!offset}
              onClick={() => set({ ...query, offset: offset - historyPageSize })}
            >
              <ChevronLeft />
            </button>
            <button
              className="square"
              aria-label={r('next')}
              disabled={offset + historyPageSize >= page.total}
              onClick={() => set({ ...query, offset: offset + historyPageSize })}
            >
              <ChevronRight />
            </button>
          </div>
        )}
      </section>
    </ActivityPage>
  )
}
