import { useEffect, useRef, useState } from 'react'
import { AlertTriangle, ArrowUp, Copy, RefreshCw, Search, ShieldCheck, Trash2 } from 'lucide-react'
import type { ChatSession } from './assistant'
import { diagnostics, monitoring, type Diagnostics } from './monitor'
import { time } from './panels'
import { healthStatus } from './core/health'

const bytes = (value: number) =>
  value < 1024
    ? value + ' B'
    : value < 1048576
      ? (value / 1024).toFixed(1) + ' KB'
      : (value / 1048576).toFixed(1) + ' MB'
const levels: Record<string, string> = { info: '信息', warn: '警告', error: '错误' }

function Sources({ data }: { data: Diagnostics }) {
  return (
    <>
      <p>
        示例模板{data.template ? '已开启' : '已关闭'}　·　注册来源 <code>{data.registryOrigin}</code>
      </p>
      <div className="source-list">
        {data.sources.map((source) => {
          const seen = source.intervalSeconds ? source.lastPoll : source.lastSeen
          const duration = source.intervalSeconds ? source.pollMs : source.durationMs
          const status = healthStatus(source, data.startedAt)
          return (
            <div key={source.id} title={source.id}>
              <strong>{source.name}</strong>
              <span className={['已超时', '异常', '警告'].includes(status) ? 'bad' : ''}>{status}</span>
              <small>
                {source.intervalSeconds
                  ? source.intervalSeconds + 's · ' + source.polls + ' 次轮询 · ' + source.items + ' 项'
                  : source.steps + ' 个步骤'}{' '}
                · {source.errors} 错误
              </small>
              <small>
                {seen ? time(seen) : '尚无记录'}
                {duration !== undefined ? ' · ' + duration + ' ms' : ''}
              </small>
            </div>
          )
        })}
        {!data.sources.length && <p>尚无接入来源</p>}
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
          操作审批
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
            {action === 'approval' ? '保存中…' : required ? '已开启' : '已关闭'}
            <span aria-hidden="true" />
          </button>
        ) : (
          !error && <span>读取中…</span>
        )}
      </div>
      <p id="approval-detail">
        {data?.dryRun && '当前为演练模式，工具不会执行。'}
        {data?.dryRun ? '退出演练后，若审批关闭' : '关闭后'}，已授权的操作（含 AI
        发起的写入、发送和不可逆操作）将直接执行。仅影响本机新任务，待确认卡片仍需处理。
      </p>
      {error && (
        <div className="inline" role="alert">
          {error}
          <button onClick={refresh}>重新读取</button>
        </div>
      )}
    </section>
  )
}

export function Settings({ traceId, session }: { traceId: string; session?: ChatSession }) {
  const [data, setData] = useState<Diagnostics>()
  const [sources, setSources] = useState(false)
  const [query, setQuery] = useState(traceId)
  const [level, setLevel] = useState('')
  const [confirm, setConfirm] = useState(false)
  const [issue, setIssue] = useState('')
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
          setIssue('')
        }
      } catch {
        if (active) setIssue('读取日志失败，请检查本机服务是否运行。')
      }
      if (active && monitoring) timer = window.setTimeout(update, 2500)
    }
    if (!confirm) update()
    return () => {
      active = false
      window.clearTimeout(timer)
    }
  }, [confirm, refresh])
  async function clear() {
    try {
      setData(await diagnostics(true))
      latest()
      setConfirm(false)
      setIssue('')
    } catch {
      setIssue('清理失败，请检查日志目录权限和服务连接。')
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
          <div role="group" aria-label="设置视图" className="diagnostic-views">
            <button
              aria-pressed={!sources}
              onClick={() => {
                latest()
                setSources(false)
              }}
            >
              诊断日志
            </button>
            <button
              aria-pressed={sources}
              onClick={() => {
                latest()
                setConfirm(false)
                setSources(true)
              }}
            >
              接入状态
            </button>
          </div>
        ) : (
          <h3>演示与模拟</h3>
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
          刷新
        </button>
      </div>
      {issue && <p role="alert">{issue}</p>}
      {data?.error && <p role="alert">{data.error}</p>}
      {data && (
        <>
          <div
            ref={scroller}
            className="diagnostic-body"
            role="region"
            aria-label={sources ? '接入来源' : '日志记录'}
            tabIndex={0}
          >
            {sources ? (
              <Sources data={data} />
            ) : (
              <>
                {!monitoring && (
                  <p>
                    当前仅记录网页诊断，最多 200 条。使用 <code>node build/workspace/start.js</code>{' '}
                    启动本机工作台，可接收采集事件并写入用户目录。
                  </p>
                )}
                <div className="log-filters">
                  <div className="log-controls">
                    <label className="search">
                      <Search />
                      <input
                        type="search"
                        aria-label="筛选日志"
                        placeholder="来源、状态码、任务编号或 traceId"
                        value={query}
                        onChange={(event) => {
                          latest()
                          setQuery(event.target.value)
                        }}
                      />
                    </label>
                    <select
                      aria-label="日志级别"
                      value={level}
                      onChange={(event) => {
                        latest()
                        setLevel(event.target.value)
                      }}
                    >
                      <option value="">所有级别</option>
                      {Object.entries(levels).map(([key, name]) => (
                        <option key={key} value={key}>
                          {name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="log-stats">
                    <span>
                      {term || level
                        ? `匹配 ${rows.length} / ${recent.length} 条`
                        : `最近 ${recent.length} 条`}
                    </span>
                    {snapshot ? (
                      <button onClick={latest}>
                        <ArrowUp />
                        回到最新
                      </button>
                    ) : (
                      monitoring && (
                        <span>
                          去重 {data.duplicates} · 拒收 {data.rejected} · 丢弃 {data.dropped}
                        </span>
                      )
                    )}
                  </div>
                </div>
                <div className="log-table">
                  {!rows.length && <p>暂无匹配的日志</p>}
                  {rows.map((row, index) => (
                    <div key={index}>
                      <time title={new Date(row.time).toLocaleString()}>{time(row.time)}</time>
                      <span className={row.level}>{levels[row.level]}</span>
                      <div>
                        <strong>{row.code}</strong>
                        <small>
                          {[row.source, row.op, row.taskId, row.traceId].filter(Boolean).join(' · ')}
                        </small>
                        {row.polls !== undefined && (
                          <small>
                            累计 {row.polls} 次轮询 · {row.items} 项 · {row.errors} 错误
                          </small>
                        )}
                      </div>
                      <code>{row.durationMs === undefined ? '' : row.durationMs + ' ms'}</code>
                    </div>
                  ))}
                </div>
              </>
            )}
          </div>
          {!sources &&
            (confirm ? (
              <div className="clear-prompt">
                <AlertTriangle />
                <span>
                  永久清空{monitoring ? '本机全部轮转日志和待写入记录' : '浏览器诊断记录'}
                  ？任务、注册表和设置会保留。
                </span>
                <button onClick={() => setConfirm(false)}>取消</button>
                <button onClick={clear}>确认清空</button>
              </div>
            ) : (
              <div className="log-storage">
                <div>
                  <strong>
                    {bytes(data.bytes)}
                    {data.limit ? ' / ' + bytes(data.limit) : ''}
                  </strong>
                  <p>
                    {monitoring ? '~/.carton-bot/logs/' : data.directory}
                    {monitoring && (
                      <button
                        aria-label="复制日志目录"
                        title="复制日志目录"
                        onClick={async () => {
                          try {
                            await navigator.clipboard.writeText(data.directory)
                            setCopied(true)
                          } catch {
                            setIssue('复制失败，日志位于用户主目录的 .carton-bot/logs 文件夹')
                          }
                        }}
                      >
                        {copied ? '已复制' : <Copy />}
                      </button>
                    )}
                  </p>
                </div>
                <button
                  className="clear-log"
                  disabled={!data.bytes && !data.rows.length}
                  onClick={() => setConfirm(true)}
                >
                  <Trash2 />
                  清理日志
                </button>
              </div>
            ))}
        </>
      )}
    </section>
  )
}
