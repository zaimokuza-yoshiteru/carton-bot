import { useEffect, useId, useRef, useState } from 'react'
import {
  Activity,
  ArrowUp,
  ArrowUpRight,
  Check,
  ChevronRight,
  CircleAlert,
  Clock3,
  FileSearch,
  FlaskConical,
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
import { chatLanding, type ChatSession } from './assistant'
import { time, Badge, Modal, waitLabel } from './panels'
import { usePromptFocus } from './focus'
import { Grok } from './avatars/Grok'
import { messages } from './i18n'
import zh from './locales/zh/chat'
import en from './locales/en/chat'

const tr = messages(zh, en)

const starters = [
  { icon: ListChecks, name: 'workspace_check' },
  { icon: Activity, name: 'source_status' },
  { icon: FileSearch, name: 'recent_failures' }
]
const levels = ['read', 'write', 'send', 'irreversible'] as const
function levelName(value: string) {
  const level = levels.find((item) => item === value)
  return level ? tr(level) : value
}
const traceShort = (traceId: string) => traceId.slice(0, 8).toUpperCase()
type Props = {
  draft: string
  setDraft: (value: string) => void
  session: ChatSession
  tasks: Task[]
  inspect: (id: string) => void
  locate: (id: string) => void
}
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
  const [message, setMessage] = useState<{ field: string } | 'commandTooLong'>()
  const errorId = useId()
  const invalidField = typeof message === 'object' ? message.field : undefined
  return (
    <Modal title={cap.title} close={close}>
      <form
        className="tool-fields"
        autoComplete="off"
        onChange={(event) => {
          if (
            message === 'commandTooLong' ||
            (event.target instanceof HTMLInputElement && event.target.name === invalidField)
          )
            setMessage(undefined)
        }}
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
              setMessage({ field: field.name })
              const control = event.currentTarget.elements.namedItem(field.name)
              if (control instanceof HTMLInputElement) control.focus()
              return
            }
          }
          const command = '/' + cap.name + ' ' + JSON.stringify(args)
          if (command.length > 1600) return setMessage('commandTooLong')
          fill(command)
        }}
      >
        <p>{cap.description}</p>
        {cap.fields.map(({ name, kind, options, required, label }) => (
          <label key={name}>
            <strong>{label || name}</strong>
            <small>
              {label && name + ' · '}
              {tr(required ? 'required' : 'optional')}
            </small>
            {kind === 'boolean' || options ? (
              <select name={name} required={required} defaultValue="">
                <option value="">{tr('choose')}</option>
                {options ? (
                  options.map((value) => <option key={value}>{value}</option>)
                ) : (
                  <>
                    <option value="true">{tr('yes')}</option>
                    <option value="false">{tr('no')}</option>
                  </>
                )}
              </select>
            ) : (
              <input
                name={name}
                required={required}
                aria-invalid={name === invalidField || undefined}
                aria-describedby={name === invalidField ? errorId : undefined}
                type={kind === 'integer' || kind === 'number' ? 'number' : 'text'}
                step={kind === 'integer' ? 1 : 'any'}
                placeholder={kind === 'json' ? tr('jsonValue') : name}
              />
            )}
          </label>
        ))}
        {message && (
          <p id={errorId} role="alert">
            {message === 'commandTooLong' ? tr(message) : tr('invalidJson', message)}
          </p>
        )}
        <div className="row">
          <small>{tr('editBeforeSending', { level: levelName(cap.level) })}</small>
          <button className="primary" type="submit">
            {tr('addToChat')}
          </button>
        </div>
      </form>
    </Modal>
  )
}

export function Chat({ session, tasks, inspect, locate, draft: text, setDraft: setText }: Props) {
  const { data, action, error, refresh, submit } = session
  const [sending, setSending] = useState('')
  const [chosen, choose] = useState('')
  const [clearing, setClearing] = useState(false)
  const prompt = usePromptFocus(clearing)
  const [menu, setMenu] = useState(false)
  const menuId = useId()
  const picker = useRef<HTMLDivElement>(null)
  const toggle = useRef<HTMLButtonElement>(null)
  const [form, setForm] = useState<Capability>()
  const input = useRef<HTMLTextAreaElement>(null)
  const body = useRef<HTMLDivElement>(null)
  const turns = data?.turns ?? []
  const pending = turns.find((t) => t.pending)?.pending
  const thinking = (!!action && action !== 'approval') || !!data?.busy
  const blocked = thinking || action === 'approval'
  const writable = !!data && !blocked && !pending && !error
  const selected = chosen || data?.running?.traceId || turns.at(-1)?.traceId
  const task = tasks.find((task) => task.traceId === selected)
  const available = data?.capabilities ?? []
  const changes = levels
    .filter((level) => level !== 'read' && available.some((cap) => cap.level === level))
    .map((level) => tr(level))
    .join(tr('levelSeparator'))
  const presets = starters.flatMap(({ name, icon }) => {
    const cap = available.find((item) => item.name === name)
    return cap ? [{ title: cap.title, icon, name }] : []
  })
  useEffect(() => {
    if (body.current) body.current.scrollTop = body.current.scrollHeight
  }, [turns.length, sending, pending?.id, thinking])
  useEffect(() => {
    if (!menu) return
    const panel = picker.current!
    const first =
      panel.querySelector<HTMLButtonElement>('.capabilities button:enabled') ?? panel.querySelector('button')
    first?.focus({ preventScroll: true })
    function dismissOutside(event: Event) {
      const target = event.target
      if (target instanceof Node && !panel.contains(target) && !toggle.current?.contains(target))
        setMenu(false)
    }
    document.addEventListener('focusin', dismissOutside)
    document.addEventListener('pointerdown', dismissOutside)
    return () => {
      document.removeEventListener('focusin', dismissOutside)
      document.removeEventListener('pointerdown', dismissOutside)
    }
  }, [menu])

  function closePicker() {
    setMenu(false)
    toggle.current?.focus({ preventScroll: true })
  }

  async function send(route: 'ask' | 'clear' | 'decide' = 'ask', payload?: object, question = text.trim()) {
    if (!data || blocked || (route === 'ask' && (!question || !writable))) return
    setMenu(false)
    setClearing(false)
    if (route === 'ask') {
      setSending(question)
      setText('')
    }
    if (await submit(route, payload ?? { question })) {
      choose('')
      if (route === 'clear') setText('')
    } else if (route === 'ask') setText(question)
    setSending('')
    requestAnimationFrame(() => input.current?.focus())
  }

  function fill(command: string) {
    setForm(undefined)
    setText(command)
    setMenu(false)
    requestAnimationFrame(() => input.current?.focus())
  }
  function select(cap: Capability) {
    if (cap.fields.length) {
      if (menu) closePicker()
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
          {tr('confirmAction', { tool })}
        </strong>
        {details.map((line, i) => (
          <p key={i}>{line}</p>
        ))}
        <small>{tr('approvalExpires', { time: time(expiresAt) })}</small>
        <div className="inline">
          <button disabled={blocked} onClick={() => send('decide', { id, decision: 'rejected' })}>
            {tr('reject')}
          </button>
          <button
            className="primary"
            disabled={blocked}
            onClick={() => send('decide', { id, decision: 'approved' })}
          >
            <Check />
            {tr('approve')}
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
          <em data-read={cap.level === 'read' ? '' : undefined}>{levelName(cap.level)}</em>
        </button>
      ))}
    </div>
  )
  return (
    <main id="page-start" aria-labelledby="nav-chat" tabIndex={-1} data-focus-anchor className="conversation">
      {form && <ParametersForm cap={form} close={() => setForm(undefined)} fill={fill} />}
      <div
        className="chat-canvas"
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            if (menu) closePicker()
            setClearing(false)
          }
        }}
      >
        <div className="row chat-tools">
          <span>
            <MessagesSquare /> {tr(turns.length ? 'currentChat' : 'newChat')}
          </span>
          {!!turns.length && (
            <button ref={prompt.trigger} disabled={blocked || !!pending} onClick={() => setClearing(true)}>
              <Plus />
              {tr('newChat')}
            </button>
          )}
        </div>
        {clearing && (
          <div className="new-session">
            {tr('clearPrompt')}
            <button ref={prompt.cancel} onClick={() => setClearing(false)}>
              {tr('cancel')}
            </button>
            <button onClick={() => send('clear', {})}>{tr('confirmClear')}</button>
          </div>
        )}
        <div className="chat-scroll" ref={body} role="log" aria-label={tr('chatHistory')}>
          {!turns.length && !sending && !thinking ? (
            <div className="chat-welcome">
              <Grok />
              <h1>{tr(!chatLanding ? 'accessRequired' : 'welcome')}</h1>
              <p>
                {!chatLanding
                  ? tr('openWithAccess')
                  : !data
                    ? tr('loading')
                    : data.model
                      ? tr('welcomeWithModel')
                      : tr('welcomeCommands')}
              </p>
              <div className="starters">
                {presets.map(({ title, icon: Icon, name }) => (
                  <button key={name} disabled={!writable} onClick={() => send('ask', undefined, title)}>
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
                          <small>{tr(t.code === 'AI_ANSWER' ? 'modelReply' : 'clarification')}</small>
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
                          {tr('viewLogs')}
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
              {thinking && (
                <div className="thinking">
                  <LoaderCircle />
                  {tr('working')}
                  {data?.running && (
                    <button onClick={() => inspect(data.running!.traceId)}>{tr('viewLogs')}</button>
                  )}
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
              <button onClick={refresh}>{tr('refresh')}</button>
            </div>
          )}
          {data?.dryRun ? (
            <div className="approval-mode" role="status">
              <FlaskConical />
              {tr('dryRun')}
            </div>
          ) : (
            data &&
            !error &&
            changes && (
              <div className="approval-mode" role="status" data-required={data.approvalRequired}>
                {data.approvalRequired ? <ShieldCheck /> : <CircleAlert />}
                {tr(data.approvalRequired ? 'requireApproval' : 'directExecution', { operations: changes })}
              </div>
            )
          )}
          <div className="composer">
            {menu && (
              <div
                className="cap-menu"
                id={menuId}
                ref={picker}
                role="group"
                aria-label={tr('selectCapability')}
              >
                <div className="row">
                  <strong>{tr('selectCapability')}</strong>
                  <button className="square" aria-label={tr('closeCapabilities')} onClick={closePicker}>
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
              aria-label={tr('message')}
              placeholder={
                pending
                  ? tr('pendingApproval')
                  : !chatLanding
                    ? tr('monitorOnly')
                    : data?.model
                      ? tr('goalPlaceholder')
                      : tr('commandPlaceholder')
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
                ref={toggle}
                aria-controls={menu ? menuId : undefined}
                onClick={() => setMenu(!menu)}
                aria-expanded={menu}
                disabled={!writable}
              >
                <Plus />
                {tr('capabilities')}
              </button>
              <div className="inline">
                {text.length > 1400 && <small>{text.length}/1600</small>}
                <span className="model-mode">
                  <i />
                  {tr(data?.model ? 'modelMode' : chatLanding ? 'localMode' : 'unauthorized')}
                </span>
                <button
                  className="chat-send"
                  disabled={!text.trim() || !writable}
                  onClick={() => send()}
                  aria-label={tr('sendMessage')}
                >
                  <ArrowUp />
                </button>
              </div>
            </div>
          </div>
          <small className="privacy">
            <KeyRound />
            {tr(data?.model ? 'modelPrivacy' : 'localPrivacy')}
          </small>
        </div>
      </div>
      <aside className="chat-side">
        <section className="chat-run">
          <div className="row">
            <h3>
              <Activity />
              {tr('trace')}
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
              <strong>{tr('waiting')}</strong>
              <p>{tr('traceHelp')}</p>
            </div>
          ) : (
            <>
              <button className="trace-id" onClick={() => inspect(selected)}>
                {tr('traceLogs', { id: selected })}
              </button>
              {task ? (
                <>
                  <Steps task={task} />
                  <button className="locate" onClick={() => locate(task.id)}>
                    {tr('locate', { id: task.id })}
                    <ChevronRight />
                  </button>
                </>
              ) : (
                <p>{tr('traceUnavailable')}</p>
              )}
            </>
          )}
        </section>
        <section className="chat-catalog">
          <h3>
            {tr('capabilities')}
            <span>{available.length}</span>
          </h3>
          {capabilityList}
          {!data && <p>{tr('catalogAccess')}</p>}
        </section>
        <div className="chat-context">
          <Clock3 />
          {tr('memory')}
        </div>
      </aside>
    </main>
  )
}
