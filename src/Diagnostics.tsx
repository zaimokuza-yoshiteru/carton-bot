import { useEffect, useRef, useState } from 'react'
import type { Inspection } from './DiagnosticDrawer'
import type { Task } from './core/runtime'
import { describeCode, recordText } from './records'
import {
  ChevronRight,
  AlertTriangle,
  ArrowUp,
  Copy,
  RefreshCw,
  Search,
  ShieldCheck,
  Trash2
} from 'lucide-react'
import type { ChatSession } from './assistant'
import { taskHistory, diagnostics, isolatedDemo, monitoring, type Diagnostics } from './monitor'
import { time } from './panels'
import { usePromptFocus } from './focus'
import { healthStatus } from './core/health'
import { locale, messages } from './i18n'
import zh from './locales/zh/diagnostics'
import en from './locales/en/diagnostics'

const tr = messages(zh, en)
const statuses = ['starting', 'idle', 'timedOut', 'unhealthy', 'warn', 'reporting'] as const

const bytes = (value: number) =>
  value < 1024
    ? value + ' B'
    : value < 1048576
      ? (value / 1024).toFixed(1) + ' KB'
      : (value / 1048576).toFixed(1) + ' MB'
const levels = ['info', 'warn', 'error'] as const
function levelName(value: string) {
  const level = levels.find((key) => key === value)
  return level ? tr(level) : value
}

function Sources({ data }: { data: Diagnostics }) {
  return (
    <>
      <p>
        {tr(isolatedDemo ? 'preview' : data.template ? 'templateOn' : 'templateOff')} · {tr('registry')}{' '}
        <code>{data.registryOrigin}</code>
      </p>
      <div className="source-list">
        {data.sources.map((source) => {
          const seen = source.intervalSeconds ? source.lastPoll : source.lastSeen
          const duration = source.intervalSeconds ? source.pollMs : source.durationMs
          const value = healthStatus(source, data.startedAt)
          const status = statuses.find((key) => zh[key] === value)
          return (
            <div key={source.id} title={source.id}>
              <strong>{source.name}</strong>
              <span className={status && ['timedOut', 'unhealthy', 'warn'].includes(status) ? 'bad' : ''}>
                {status ? tr(status) : value}
              </span>
              <small>
                {source.intervalSeconds
                  ? tr('pollStats', {
                      seconds: source.intervalSeconds,
                      polls: source.polls,
                      items: source.items,
                      errors: source.errors
                    })
                  : tr('stepStats', { steps: source.steps, errors: source.errors })}
              </small>
              <small>
                {seen ? time(seen) : tr('emptyHistory')}
                {duration !== undefined ? ' · ' + duration + ' ms' : ''}
              </small>
            </div>
          )
        })}
        {!data.sources.length && <p>{tr('emptySources')}</p>}
      </div>
    </>
  )
}

function ApprovalSetting({ session }: { session: ChatSession }) {
  const { data, action, error, refresh, submit } = session
  const required = data?.approvalRequired
  return (
    <section className="approval-setting">
      <div className="row">
        <strong id="approval-title" className="inline">
          <ShieldCheck />
          {tr('approval')}
        </strong>
        {typeof required === 'boolean' ? (
          <button
            role="switch"
            aria-labelledby="approval-title"
            aria-describedby="approval-detail"
            aria-checked={required}
            aria-disabled={!!action || !!error}
            onClick={() => {
              if (!action && !error) submit('approval', { approvalRequired: !required })
            }}
          >
            {tr(action === 'approval' ? 'saving' : required ? 'enabled' : 'disabled')}
            <span aria-hidden="true" />
          </button>
        ) : (
          !error && <span>{tr('loading')}</span>
        )}
      </div>
      <p id="approval-detail">
        {tr(data?.dryRun ? 'approvalDryRun' : 'approvalDetails')}
        {tr('approvalScope')}
      </p>
      {error && (
        <div className="inline" role="alert">
          {error}
          <button onClick={refresh}>{tr('retry')}</button>
        </div>
      )}
    </section>
  )
}

export function Settings({
  traceId,
  session,
  inspect,
  inspectTask
}: {
  traceId: string
  session?: ChatSession
  inspect: (inspection: Inspection) => void
  inspectTask: (task: Task) => void
}) {
  const [archive, setArchive] = useState<Task>()
  useEffect(() => {
    if (!monitoring || !traceId) return
    let current = true
    taskHistory({ traceId })
      .then((page) => {
        if (current) setArchive(page.tasks[0])
      })
      .catch(() => {})
    return () => {
      current = false
    }
  }, [traceId])
  const language = locale()
  const [data, setData] = useState<Diagnostics>()
  const [sources, setSources] = useState(false)
  const [query, setQuery] = useState(traceId)
  const [level, setLevel] = useState('')
  const [confirm, setConfirm] = useState(false)
  const prompt = usePromptFocus(confirm)
  const [issue, setIssue] = useState<keyof typeof zh>()
  const [copied, setCopied] = useState(false)
  const [refresh, setRefresh] = useState(0)
  const panel = useRef<HTMLElement>(null)
  const scroller = useRef<HTMLDivElement>(null)
  // Keep the current page stable while newer entries rotate through the server's bounded journal.
  const [snapshot, setSnapshot] = useState<Diagnostics['rows']>()
  function latest() {
    panel.current?.scrollTo(0, 0)
    scroller.current?.scrollTo(0, 0)
    setSnapshot(undefined)
  }
  useEffect(() => {
    let active = true
    let timer: number
    async function update() {
      try {
        const next = await diagnostics()
        if (active) {
          setData(next)
          setIssue(undefined)
        }
      } catch {
        if (active) setIssue('readFailed')
      }
      if (active && monitoring) timer = window.setTimeout(update, 2500)
    }
    if (!confirm) update()
    return () => {
      active = false
      window.clearTimeout(timer)
    }
  }, [confirm, refresh, language])
  async function clear() {
    try {
      setData(await diagnostics(true))
      latest()
      setConfirm(false)
      setIssue(undefined)
    } catch {
      setIssue('clearFailed')
    }
  }
  const recent = snapshot ?? data?.rows ?? []
  const term = query.trim().toLowerCase()
  const rows = recent.filter(
    (row) =>
      (!level || row.level === level) &&
      (!term ||
        [row.traceId, row.taskId, row.source, row.code, row.op].join(' ').toLowerCase().includes(term))
  )
  return (
    <section
      className="diagnostic"
      ref={panel}
      onKeyDown={(event) => {
        if (confirm && event.key === 'Escape') {
          event.preventDefault()
          setConfirm(false)
        }
      }}
      onScrollCapture={(event) => {
        if (sources || !monitoring || !data || !(event.target instanceof HTMLElement)) return
        if (event.target !== panel.current && event.target !== scroller.current) return
        if (event.target.scrollTop <= 1) setSnapshot(undefined)
        else if (!snapshot) setSnapshot(data.rows)
      }}
    >
      {session && <ApprovalSetting session={session} />}
      <div className="row diagnostic-toolbar">
        {monitoring ? (
          <div role="group" aria-label={tr('views')} className="diagnostic-views">
            <button
              aria-pressed={!sources}
              onClick={() => {
                latest()
                setSources(false)
              }}
            >
              {tr('logs')}
            </button>
            <button
              aria-pressed={sources}
              onClick={() => {
                latest()
                setConfirm(false)
                setSources(true)
              }}
            >
              {tr('status')}
            </button>
          </div>
        ) : (
          <h3>{tr('simulation')}</h3>
        )}
        <button
          className="refresh-log"
          disabled={confirm}
          onClick={() => {
            latest()
            setRefresh((value) => value + 1)
          }}
        >
          <RefreshCw />
          {tr('refresh')}
        </button>
      </div>
      {issue && <p role="alert">{tr(issue)}</p>}
      {data?.error && <p role="alert">{data.error}</p>}
      {data && (
        <>
          <div
            ref={scroller}
            className="diagnostic-body"
            role="region"
            aria-label={tr(sources ? 'sources' : 'entries')}
            tabIndex={0}
          >
            {sources ? (
              <Sources data={data} />
            ) : (
              <>
                {!monitoring && (
                  <p>
                    {tr('browserLimit')} <code>node build/workspace/start.js</code> {tr('localLogs')}
                  </p>
                )}
                <div className="log-filters">
                  <div className="log-controls">
                    <label className="search">
                      <Search />
                      <input
                        type="search"
                        aria-label={tr('filter')}
                        placeholder={tr('search')}
                        value={query}
                        onChange={(event) => {
                          latest()
                          setQuery(event.target.value)
                        }}
                      />
                    </label>
                    <select
                      aria-label={tr('level')}
                      value={level}
                      onChange={(event) => {
                        latest()
                        setLevel(event.target.value)
                      }}
                    >
                      <option value="">{tr('allLevels')}</option>
                      {levels.map((key) => (
                        <option key={key} value={key}>
                          {tr(key)}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="log-stats">
                    <span>
                      {term || level
                        ? tr('matches', { count: rows.length, total: recent.length })
                        : tr('recent', { total: recent.length })}
                    </span>
                    {snapshot ? (
                      <button onClick={latest}>
                        <ArrowUp />
                        {tr('latest')}
                      </button>
                    ) : (
                      monitoring && (
                        <span>
                          {tr('counts', {
                            duplicates: data.duplicates,
                            rejected: data.rejected,
                            dropped: data.dropped
                          })}
                        </span>
                      )
                    )}
                  </div>
                </div>
                <div className="log-table">
                  {!rows.length && <p>{tr('noResults')}</p>}
                  {archive && traceId === query && !level && !rows.some((row) => row.kind === 'step') && (
                    <section className="archive-fallback">
                      <p>{recordText('inArchive')}</p>
                      <button onClick={() => inspectTask(archive)}>
                        {recordText('archivedSteps')}
                        <ChevronRight />
                      </button>
                    </section>
                  )}
                  {rows.map((row, index) => {
                    const entry = describeCode(row.code)
                    const open = () => {
                      if (!snapshot) setSnapshot(recent)
                      inspect({ row, events: recent })
                    }
                    return (
                      <div
                        key={row.source + ':' + (row.eventId ?? row.time + ':' + index)}
                        className="diagnostic-row"
                        onClick={() => {
                          if (!window.getSelection()?.toString()) open()
                        }}
                      >
                        <time title={new Date(row.time).toLocaleString(language)}>{time(row.time)}</time>
                        <span className={row.level}>{levelName(row.level)}</span>
                        <div>
                          <button
                            className="inspect-row"
                            aria-label={recordText('detail') + ' · ' + row.code}
                            onClick={(e) => {
                              e.stopPropagation()
                              open()
                            }}
                          >
                            <strong>{row.code}</strong>
                            <ChevronRight />
                          </button>
                          {entry && <span className="business-label">{entry.title}</span>}
                          <small>
                            {[row.source, row.op, row.taskId, row.traceId].filter(Boolean).join(' · ')}
                          </small>
                          {row.polls !== undefined && (
                            <small>
                              {tr('totals', {
                                polls: row.polls,
                                items: row.items ?? 0,
                                errors: row.errors ?? 0
                              })}
                            </small>
                          )}
                        </div>
                        <code>{row.durationMs === undefined ? '' : row.durationMs + ' ms'}</code>
                      </div>
                    )
                  })}
                </div>
              </>
            )}
          </div>
          {!sources &&
            (confirm ? (
              <div className="clear-prompt">
                <AlertTriangle />
                <span>{tr(monitoring ? 'clearLocal' : 'clearBrowser')}</span>
                <button ref={prompt.cancel} onClick={() => setConfirm(false)}>
                  {tr('cancel')}
                </button>
                <button onClick={clear}>{tr('confirm')}</button>
              </div>
            ) : (
              <div className="log-storage">
                <div>
                  <strong>
                    {bytes(data.bytes)}
                    {data.limit ? ' / ' + bytes(data.limit) : ''}
                  </strong>
                  <p>
                    {isolatedDemo ? tr('temporaryLogs') : monitoring ? '~/.carton-bot/logs/' : data.directory}
                    {monitoring && (
                      <button
                        aria-label={tr('copy')}
                        title={tr('copy')}
                        onClick={async () => {
                          try {
                            await navigator.clipboard.writeText(data.directory)
                            setCopied(true)
                          } catch {
                            setIssue(isolatedDemo ? 'copyTempFailed' : 'copyFailed')
                          }
                        }}
                      >
                        {copied ? tr('copied') : <Copy />}
                      </button>
                    )}
                  </p>
                </div>
                <button
                  ref={prompt.trigger}
                  className="clear-log"
                  disabled={!data.bytes && !data.rows.length}
                  onClick={() => setConfirm(true)}
                >
                  <Trash2 />
                  {tr('clear')}
                </button>
              </div>
            ))}
        </>
      )}
    </section>
  )
}
