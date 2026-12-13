import { useEffect, useRef, useState } from 'react'
import {
  Activity,
  ArrowUp,
  ArrowUpRight,
  Check,
  ChevronRight,
  CircleAlert,
  Clock3,
  FileSearch,
  KeyRound,
  ListChecks,
  LoaderCircle,
  MessagesSquare,
  Plus,
  ShieldCheck,
  Terminal,
  Workflow,
  X
} from 'lucide-react'
import type { Conversation, Turn } from '../workspace/contracts'
import type { Task } from './core/runtime'
import { last } from './core/runtime'
import { hasAssistant } from './monitor'
import { time, Badge, Modal, waitLabel } from './panels'
import { Grok } from './avatars/Grok'

function launch() {
  if (!hasAssistant) return { token: '', sessionId: '' }
  const empty = { token: '', sessionId: crypto.randomUUID() }
  const token = new URLSearchParams(location.hash.slice(1)).get('access')
  if (token) history.replaceState(null, '', location.pathname)
  try {
    if (token && /^[a-f0-9]{64}$/.test(token)) sessionStorage.setItem('carton.access', token)
    const sessionId = sessionStorage.getItem('carton.session') || empty.sessionId
    sessionStorage.setItem('carton.session', sessionId)
    return { token: sessionStorage.getItem('carton.access') || '', sessionId }
  } catch {
    return { ...empty, token: token || '' }
  }
}
const access = launch()
export const chatLanding = !!access.token

async function request(route: string, data: object = {}): Promise<Conversation> {
  const resp = await fetch('/api/assistant/' + route, {
    method: 'POST',
    headers: {
      'X-Carton-Client': 'dashboard',
      'Content-Type': 'application/json',
      Authorization: 'Bearer ' + access.token
    },
    body: JSON.stringify({ ...data, sessionId: access.sessionId }),
    signal: AbortSignal.timeout(50000)
  })
  if (resp.status === 401) throw Error('本次授权已失效，请从桌面端或终端中的新链接进入。')
  if (resp.status === 409) throw Error('会话状态已变化，请刷新对话。')
  if (resp.status === 429) throw Error('工作台繁忙，请稍后重试。')
  if (!resp.ok) throw Error('未能获取结果，请核对执行记录。')
  return resp.json()
}

const starters = [
  { title: '运行工作台巡检', icon: ListChecks, name: 'workspace_check' },
  { title: '检查接入状态', icon: Activity, name: 'source_status' },
  { title: '查看最近失败', icon: FileSearch, name: 'recent_failures' }
]
const levels: Record<string, string> = { read: '只读', write: '写入', send: '发送', irreversible: '不可逆' }
const traceShort = (traceId: string) => traceId.slice(0, 8).toUpperCase()
type Props = { tasks: Task[]; inspect: (id: string) => void; locate: (id: string) => void }
type Capability = Conversation['capabilities'][number]

function Steps({ task }: { task: Task }) {
  const rail = useRef<HTMLDivElement>(null)
  const rows = task.events.filter((event, index, events) => {
    const next = events[index + 1]
    return !(event.summary.startsWith('TOOL_STARTED ·') && next?.op === event.op)
  })
  useEffect(() => {
    if (rail.current) rail.current.scrollTop = rail.current.scrollHeight
  }, [last(task).eventId])
  return (
    <div className="chat-steps" ref={rail}>
      {rows.map((event) => (
        <div key={event.eventId} data-status={event.status}>
          <i />
          <div>
            <strong>{event.title}</strong>
            <small title={event.summary}>
              {event.status === 'waiting' && event.wait
                ? waitLabel(event.wait)
                : event.summary.replace(/ · (executor|chat_entry)(?= · |$)/, '')}
            </small>
          </div>
          <time>{time(event.timestamp)}</time>
        </div>
      ))}
    </div>
  )
}

function ParametersForm({
  cap,
  close,
  fill
}: {
  cap: Capability
  close: () => void
  fill: (command: string) => void
}) {
  const [message, error] = useState('')
  return (
    <Modal title={cap.title} close={close}>
      <form
        className="tool-fields"
        autoComplete="off"
        onSubmit={(event) => {
          event.preventDefault()
          const data = new FormData(event.currentTarget)
          const args: Record<string, unknown> = Object.create(null)
          for (const field of cap.fields) {
            const raw = String(data.get(field.name) ?? '')
            if (!raw && !field.required) continue
            try {
              switch (field.kind) {
                case 'string':
                  args[field.name] = raw
                  break
                case 'number':
                case 'integer':
                  args[field.name] = Number(raw)
                  break
                default:
                  args[field.name] = JSON.parse(raw)
              }
            } catch {
              return error(field.name + ' 需要有效的 JSON。')
            }
          }
          const command = '/' + cap.name + ' ' + JSON.stringify(args)
          if (command.length > 1600) return error('指令太长，请缩短参数。')
          fill(command)
        }}
      >
        <p>{cap.description}</p>
        {cap.fields.map(({ name, kind, options, required, label }) => (
          <label key={name}>
            <strong>{label || name}</strong>
            <small>
              {label && name + ' · '}
              {required ? '必填' : '选填'}
            </small>
            {kind === 'boolean' || options ? (
              <select name={name} required={required} defaultValue="">
                <option value="">请选择</option>
                {options ? (
                  options.map((value) => <option key={value}>{value}</option>)
                ) : (
                  <>
                    <option value="true">是</option>
                    <option value="false">否</option>
                  </>
                )}
              </select>
            ) : (
              <input
                name={name}
                required={required}
                type={kind === 'integer' || kind === 'number' ? 'number' : 'text'}
                step={kind === 'integer' ? 1 : 'any'}
                placeholder={kind === 'json' ? '填写 JSON 值' : name}
              />
            )}
          </label>
        ))}
        {message && <p role="alert">{message}</p>}
        <div className="row">
          <small>{levels[cap.level]} · 发送前可再次修改</small>
          <button className="primary" type="submit">
            填入对话
          </button>
        </div>
      </form>
    </Modal>
  )
}

export function Chat({ tasks, inspect, locate }: Props) {
  const [data, setData] = useState<Conversation>()
  const [text, setText] = useState('')
  const [sending, setSending] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [chosen, choose] = useState('')
  const [clearing, setClearing] = useState(false)
  const [menu, setMenu] = useState(false)
  const [form, setForm] = useState<Capability>()
  const input = useRef<HTMLTextAreaElement>(null)
  const body = useRef<HTMLDivElement>(null)
  const turns = data?.turns ?? []
  const pending = turns.find((t) => t.pending)?.pending
  const blocked = busy || !!data?.busy
  const writable = !!data && !blocked && !pending && !error
  const selected = chosen || data?.running?.traceId || turns.at(-1)?.traceId
  const task = tasks.find((task) => task.traceId === selected)
  const available = data?.capabilities ?? []
  const presets = starters.filter((item) => available.some((c) => c.name === item.name))
  const [revision, refresh] = useState(0)

  useEffect(() => {
    if (!access.token) return
    let disposed = false
    let timer: number
    async function sync() {
      try {
        const next = await request('state')
        if (disposed) return
        setData(next)
        setError('')
        const card = next.turns.at(-1)?.pending
        if (next.busy || card)
          timer = window.setTimeout(sync, next.busy ? 1200 : Math.max(500, card!.expiresAt - Date.now() + 20))
      } catch (e) {
        if (!disposed) setError(e instanceof Error ? e.message : '连接中断')
      }
    }
    sync()
    return () => {
      disposed = true
      window.clearTimeout(timer)
    }
  }, [revision])
  useEffect(() => {
    if (body.current) body.current.scrollTop = body.current.scrollHeight
  }, [turns.length, sending, pending?.id, blocked])

  async function send(route = 'ask', payload?: object, question = text.trim()) {
    if (!data || blocked || (route === 'ask' && (!question || !writable))) return
    setBusy(true)
    setMenu(false)
    setClearing(false)
    if (route === 'ask') {
      setSending(question)
      setText('')
    }
    try {
      const next = await request(route, payload ?? { question })
      setData(next)
      choose('')
      if (route === 'clear') setText('')
      if (next.busy || next.turns.at(-1)?.pending) refresh((n) => n + 1)
    } catch (e) {
      setError(
        e instanceof Error && e.name === 'Error' ? e.message : '连接已中断，请刷新对话核对结果，勿重复提交。'
      )
      if (route === 'ask') setText(question)
    } finally {
      setBusy(false)
      setSending('')
      requestAnimationFrame(() => input.current?.focus())
    }
  }

  function fill(command: string) {
    setForm(undefined)
    setText(command)
    setMenu(false)
    requestAnimationFrame(() => input.current?.focus())
  }
  function select(cap: Capability) {
    if (cap.fields.length) {
      setMenu(false)
      setForm(cap)
    } else fill('/' + cap.name)
  }
  function approval(t: Turn) {
    if (!t.pending) return null
    const { details, tool, id, expiresAt } = t.pending
    return (
      <div className="approval">
        <strong>
          <ShieldCheck />
          确认操作 · {tool}
        </strong>
        {details.map((line, i) => (
          <p key={i}>{line}</p>
        ))}
        <small>{time(expiresAt)} 前有效，仅本次操作</small>
        <div className="inline">
          <button disabled={blocked} onClick={() => send('decide', { id, decision: 'rejected' })}>
            拒绝
          </button>
          <button
            className="primary"
            disabled={blocked}
            onClick={() => send('decide', { id, decision: 'approved' })}
          >
            <Check />
            批准
          </button>
        </div>
      </div>
    )
  }
  const capabilityList = (
    <div className="capabilities">
      {available.map((cap) => (
        <button key={cap.name} disabled={!writable} onClick={() => select(cap)}>
          <span className="cap-icon">{cap.type === 'flow' ? <Workflow /> : <Terminal />}</span>
          <span>
            <strong>{cap.title}</strong>
            <small>{cap.description}</small>
          </span>
          <em data-read={cap.level === 'read' ? '' : undefined}>{levels[cap.level]}</em>
        </button>
      ))}
    </div>
  )
  return (
    <main className="conversation">
      {form && <ParametersForm cap={form} close={() => setForm(undefined)} fill={fill} />}
      <div
        className="chat-canvas"
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            setMenu(false)
            setClearing(false)
          }
        }}
      >
        <div className="row chat-tools">
          <span>
            <MessagesSquare /> {turns.length ? '当前对话' : '新对话'}
          </span>
          {!!turns.length && (
            <button disabled={blocked || !!pending} onClick={() => setClearing(true)}>
              <Plus />
              新对话
            </button>
          )}
        </div>
        {clearing && (
          <div className="new-session">
            清除当前对话？执行轨迹和审计仍保留。
            <button onClick={() => setClearing(false)}>取消</button>
            <button onClick={() => send('clear', {})}>确认清除</button>
          </div>
        )}
        <div className="chat-scroll" ref={body} role="log" aria-label="对话记录">
          {!turns.length && !sending && !blocked ? (
            <div className="chat-welcome">
              <Grok />
              <h1>{!access.token ? '对话需要授权' : '今天想处理什么？'}</h1>
              <p>
                {!access.token
                  ? '从桌面端或启动终端中的专属链接进入。'
                  : !data
                    ? '正在读取本机能力…'
                    : data.model
                      ? '告诉我你的目标，执行过程可以随时追踪。'
                      : '从下方选择一项检查，或连接模型后用自然语言提问。'}
              </p>
              <div className="starters">
                {presets.map(({ title, icon: Icon }) => (
                  <button key={title} disabled={!writable} onClick={() => send('ask', undefined, title)}>
                    <Icon />
                    {title}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <div className="turns">
              {turns.map((t, index) => (
                <div key={t.traceId} className="chat-turn">
                  <div className="question">{t.question}</div>
                  <div className="response">
                    <Grok />
                    <div>
                      <strong>
                        Carton Bot <time>{time(t.at)}</time>
                      </strong>
                      <div className="reply">{t.text}</div>
                      {approval(t)}
                      {index === turns.length - 1 &&
                        t.options?.map((option, i) => (
                          <button
                            className="option"
                            disabled={!writable}
                            key={i}
                            onClick={() => {
                              if (!data?.model) return send('ask', undefined, option)
                              setText(option)
                              input.current?.focus()
                            }}
                          >
                            {option}
                          </button>
                        ))}
                      <div className="turn-meta">
                        {t.code === 'AI_ANSWER' || t.code === 'AI_CLARIFY' ? (
                          <small>{t.code === 'AI_ANSWER' ? '模型答复' : '需要补充'} · 未调用工具</small>
                        ) : (
                          <Badge status={t.status} />
                        )}
                        <button
                          title={t.traceId}
                          onClick={() =>
                            window.matchMedia('(max-width:940px)').matches
                              ? inspect(t.traceId)
                              : choose(t.traceId)
                          }
                          aria-pressed={selected === t.traceId}
                        >
                          <Activity />
                          {traceShort(t.traceId)}
                        </button>
                        <button onClick={() => inspect(t.traceId)}>
                          查看日志
                          <ArrowUpRight />
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              ))}
              {(sending || data?.running) && (
                <div className="question">{sending || data?.running?.question}</div>
              )}
              {blocked && (
                <div className="thinking">
                  <LoaderCircle />
                  正在处理…
                  {data?.running && <button onClick={() => inspect(data.running!.traceId)}>查看日志</button>}
                </div>
              )}
            </div>
          )}
        </div>
        <div className="composer-wrap">
          {error && (
            <div role="alert">
              <CircleAlert />
              {error}
              <button onClick={() => refresh((n) => n + 1)}>刷新对话</button>
            </div>
          )}
          <div className="composer">
            {menu && (
              <div className="cap-menu">
                <div className="row">
                  <strong>选择能力，填写参数后发送</strong>
                  <button className="square" aria-label="关闭能力列表" onClick={() => setMenu(false)}>
                    <X />
                  </button>
                </div>
                {capabilityList}
              </div>
            )}
            <textarea
              rows={2}
              maxLength={1600}
              ref={input}
              value={text}
              disabled={!writable}
              aria-label="输入消息"
              placeholder={
                pending
                  ? '请先在卡片中批准或拒绝'
                  : !access.token
                    ? '当前页面仅可查看监控'
                    : data?.model
                      ? '输入你的目标，或选择可用能力…'
                      : '输入指令，或选择可用能力…'
              }
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault()
                  send()
                }
              }}
            />
            <div className="row">
              <button
                className="cap-toggle"
                onClick={() => setMenu(!menu)}
                aria-expanded={menu}
                disabled={!writable}
              >
                <Plus />
                可用能力
              </button>
              <div className="inline">
                {text.length > 1400 && <small>{text.length}/1600</small>}
                <span className="model-mode">
                  <i />
                  {data?.model ? '模型对话' : access.token ? '本机指令' : '未授权'}
                </span>
                <button
                  className="chat-send"
                  disabled={!text.trim() || !writable}
                  onClick={() => send()}
                  aria-label="发送消息"
                >
                  <ArrowUp />
                </button>
              </div>
            </div>
          </div>
          <small className="privacy">
            <KeyRound />
            请勿输入密钥或密码。{data?.model ? '自由对话将发送至已配置的模型。' : '本机指令不调用模型。'}
          </small>
        </div>
      </div>
      <aside className="chat-side">
        <section className="chat-run">
          <div className="row">
            <h3>
              <Activity />
              执行轨迹
            </h3>
            {task && <Badge status={last(task).status} task={task} />}
          </div>
          {!selected ? (
            <div className="no-trace">
              <div className="mini-route">
                <MessagesSquare />
                <span />
                <Workflow />
                <span />
                <ListChecks />
              </div>
              <strong>等待第一条指令</strong>
              <p>每轮对话都有独立编号，可查看处理步骤、耗时和关联日志。</p>
            </div>
          ) : (
            <>
              <button className="trace-id" onClick={() => inspect(selected)}>
                日志 · {selected}
              </button>
              {task ? (
                <>
                  <Steps task={task} />
                  <button className="locate" onClick={() => locate(task.id)}>
                    在工作台查看 {task.id}
                    <ChevronRight />
                  </button>
                </>
              ) : (
                <p>当前快照中未找到轨迹，可按编号查看日志。</p>
              )}
            </>
          )}
        </section>
        <section className="chat-catalog">
          <h3>
            可用能力<span>{available.length}</span>
          </h3>
          {capabilityList}
          {!data && <p>授权后查看工具和流程。</p>}
        </section>
        <div className="chat-context">
          <Clock3 />
          对话暂存于本机内存，服务重启后清空
        </div>
      </aside>
    </main>
  )
}
