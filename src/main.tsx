import { useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import {
  MessagesSquare,
  Moon,
  Sun,
  Settings2,
  Activity,
  Boxes,
  Check,
  ChevronDown,
  ChevronUp,
  CirclePause,
  FlaskConical,
  History as ClockHistory,
  LayoutDashboard,
  ListFilter,
  Pause,
  Play,
  SkipBack,
  SkipForward,
  X
} from 'lucide-react'
import { cadence, demoFrames, owner, signal, pathFor } from './core/traffic'
import {
  names,
  roleByNode,
  roles,
  stages,
  buildWorkspace,
  defaultGroups,
  installWorkspace,
  type Group,
  type Role
} from './core/catalog'
import { Crew, ToolMark } from './Crew'
import { active, last, type State, type Task } from './core/runtime'
import type { Launch } from './core/scenarios'
import { bridge, demoEntry, setDemoMode, read, save } from './client'
import { hasAssistant, monitoring, note, groupKey } from './monitor'
import { Traces } from './Traces'
import { Settings } from './Diagnostics'
import GroupStudio from './GroupStudio'
import Network from './Network'
import { Logo } from './icons'
import { Badge, Directory, History, Lab, Modal, time } from './panels'
import './styles.css'
import './space.css'
import './ink.css'
import './workflows.css'
import './studio.css'
import './avatars.css'
import './diagnostics.css'
import { Chat } from './Chat'
import { chatLanding, useConversation } from './assistant'
import './chat.css'
import './traces.css'
import './controls.css'

type Panel = '设置' | '实验室' | '任务历史' | '能力中心'
type Replay = { original: Task; index: number; playing: boolean }

function useRevealSelected(selected: ReadonlySet<string>) {
  const scroll = useRef<HTMLDivElement>(null)
  const first = selected.values().next().value
  useEffect(() => {
    const panel = scroll.current
    if (!panel || !first) return
    const row = panel.querySelector<HTMLElement>(`[data-task="${CSS.escape(first)}"]`)
    if (!row) return
    if (row.offsetTop < panel.scrollTop) panel.scrollTop = row.offsetTop
    else if (row.offsetTop + row.offsetHeight > panel.scrollTop + panel.clientHeight)
      panel.scrollTop = row.offsetTop + row.offsetHeight - panel.clientHeight
  }, [first])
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
        <span>任务</span>
        {stages.map((stage) => (
          <span key={stage}>{stage}</span>
        ))}
        <span>当前步骤</span>
      </div>
      <div className="track-list" ref={scroll}>
        {visible.map((item) => {
          const event = last(item)
          const current = item.steps[event.index].stage
          const reached = new Map(
            item.events.map((trace) => [item.steps[trace.index].stage, roleByNode.get(trace.nodeId)])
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

function Feed({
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
              任务轨道<span>{tasks.filter((task) => active(task) || selected.has(task.id)).length}</span>
            </button>
          )}
          <button
            aria-pressed={logs || replay}
            onClick={() => {
              setLogs(true)
              setFolded(false)
            }}
          >
            {replay ? '回放事件' : '实时事件'}
            <span>{totalEvents}</span>
          </button>
        </div>
        <div className="inline">
          {!replay && logs && (
            <button
              className="filter"
              disabled={!selected.size}
              title={selected.size ? '只显示选中任务的事件' : '请先选择任务'}
              onClick={() => setOnlySelected(!filtering)}
              aria-pressed={filtering}
            >
              <ListFilter />
              {filtering ? '已选 ' + selected.size : '全部任务'}
            </button>
          )}
          <button
            className="square"
            aria-label={folded ? '展开事件' : '收起事件'}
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
                { '--tone': roles[roleByNode.get(event.nodeId)!]?.tone ?? '#56514e' } as React.CSSProperties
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

function App({ initial }: { initial: State }) {
  const [groups, setGroups] = useState(() => {
    try {
      const workspace = buildWorkspace(read<Group[]>(groupKey, defaultGroups()))
      installWorkspace(workspace)
      return workspace.groups
    } catch {
      note('REGISTRY_RESET', 'error')
      const fallback = buildWorkspace(defaultGroups())
      installWorkspace(fallback)
      return fallback.groups
    }
  })
  const [chat, setChat] = useState(chatLanding)
  const [light, setLight] = useState(() => read('paper', true))
  const themeLabel = light ? '深色模式' : '浅色模式'
  const [editor, setEditor] = useState<{ initial?: Role }>()
  const [live, setState] = useState(initial)
  const [demo, setDemo] = useState(demoEntry)
  const [frames, setFrames] = useState(() => (monitoring ? [] : demoFrames(Date.now())))
  const [frame, setFrame] = useState(0)
  const [hold, setHold] = useState(false)
  const [livePicks, setLivePicks] = useState<string[]>([])
  const [demoPicks, setDemoPicks] = useState<string[]>([])
  const setPicks = demo ? setDemoPicks : setLivePicks
  const state = demo ? frames[frame] : live
  function toggleDemo() {
    setDemoMode(!demo)
    setDemo(!demo)
    setFilter(false)
    setHold(false)
    setFrame(0)
    setDemoPicks([])
  }
  useEffect(() => {
    if (!demo || hold) return
    const timer = setInterval(() => setFrame((index) => (index + 1) % frames.length), cadence)
    return () => clearInterval(timer)
  }, [demo, hold, frames.length])
  useEffect(() => {
    if (demo && frame === 0) {
      setFrames(demoFrames(Date.now()))
      setDemoPicks([])
    }
  }, [frame, demo])
  const [offline, setOffline] = useState(false)
  const [logQuery, setLogQuery] = useState('')
  function inspectLogs(query = '') {
    setLogQuery(query)
    setPanel('设置')
  }
  useEffect(() => {
    const online = () => setOffline(false)
    const down = () => setOffline(true)
    window.addEventListener('monitor-online', online)
    window.addEventListener('monitor-offline', down)
    return () => {
      window.removeEventListener('monitor-online', online)
      window.removeEventListener('monitor-offline', down)
    }
  }, [])
  const [panel, setPanel] = useState<Panel>()
  const conversation = useConversation(chat || panel === '设置')
  const [node, setNode] = useState('')
  const [replay, setReplay] = useState<Replay>()
  const [lost, setLost] = useState(false)
  const [filter, setFilter] = useState(false)
  useEffect(() => {
    const off = bridge.subscribe(setState)
    const fail = () => setLost(true)
    window.addEventListener('storage-failed', fail)
    bridge.snapshot().then(setState)
    return () => {
      off()
      window.removeEventListener('storage-failed', fail)
    }
  }, [])
  useEffect(() => {
    if (!replay?.playing) return
    const timeout = setTimeout(() => {
      const index = replay.index + 1
      if (index < replay.original.events.length)
        setReplay({ ...replay, index, playing: index < replay.original.events.length - 1 })
    }, 1500)
    return () => clearTimeout(timeout)
  }, [replay])
  const visible = filter ? state.tasks.filter(active) : state.tasks
  const tasks = replay
    ? [{ ...replay.original, events: replay.original.events.slice(0, replay.index + 1) }]
    : state.tasks
  // The queue filter never changes the user's selection. Retired tasks drop out
  // of the selection without automatically picking a different task.
  const byId = new Map(tasks.map((item) => [item.id, item]))
  const picks = replay ? tasks : (demo ? demoPicks : livePicks).flatMap((id) => byId.get(id) ?? [])
  const selected = new Set(picks.map((item) => item.id))
  const scroll = useRevealSelected(selected)
  const paused = demo ? hold : !replay && state.paused
  const open = (id = '') => {
    setNode(id)
    setPanel('能力中心')
  }
  function launch(scenario: Launch) {
    setFilter(false)
    setPanel(undefined)
    setLivePicks(['CB-' + state.next, ...selected])
    if (scroll.current) scroll.current.scrollTop = 0
    bridge.send({ type: 'launch', scenario })
  }
  function toggleTask(id: string) {
    if (replay) return
    if (filter && !selected.has(id) && !visible.some((item) => item.id === id)) setFilter(false)
    setPicks((previous) => {
      const retained = previous.filter((key) => byId.has(key) && key !== id)
      return previous.includes(id) ? retained : [id, ...retained]
    })
  }
  useEffect(() => {
    if (chat || replay || panel || editor || !selected.size) return
    function clearSelection(event: KeyboardEvent) {
      if (event.key === 'Escape' && !event.defaultPrevented && !document.querySelector('dialog[open]')) {
        setPicks([])
      }
    }
    window.addEventListener('keydown', clearSelection)
    return () => window.removeEventListener('keydown', clearSelection)
  }, [chat, replay, panel, editor, selected.size, setPicks])
  const running = state.tasks.filter(active).length
  return (
    <div
      className={
        'app ' + (light ? 'paper' : 'ink') + (monitoring ? ' monitoring' : '') + (paused ? ' paused' : '')
      }
    >
      <header>
        <div className="brand">
          <Logo />
          Carton Bot
        </div>
        <nav>
          <button
            className={!replay && !chat ? 'active' : ''}
            onClick={() => {
              setChat(false)
              setReplay(undefined)
            }}
          >
            <LayoutDashboard />
            工作台
          </button>
          {hasAssistant && (
            <button
              className={chat ? 'active' : ''}
              onClick={() => {
                setChat(true)
                setReplay(undefined)
              }}
            >
              <MessagesSquare />
              AI 对话
            </button>
          )}
          <button disabled={demo} className={replay ? 'active' : ''} onClick={() => setPanel('任务历史')}>
            <ClockHistory />
            任务历史
          </button>
          <button onClick={() => open('view:matrix')}>
            <Boxes />
            工具管理
          </button>
        </nav>
        <div className="right">
          {monitoring ? (
            <span className={'monitor-state' + (offline ? ' offline' : '')}>
              <i />
              {offline ? '连接中断' : hasAssistant && chatLanding ? '本机工作台' : '本机监控 · 只读'}
            </span>
          ) : (
            <>
              <span className="simulation">
                <i />
                {paused ? '已暂停' : demo ? '循环演示 · 只读' : '模拟运行中'}
              </span>
              <button className="demo-button" aria-pressed={demo} disabled={!!replay} onClick={toggleDemo}>
                {demo ? <X /> : <Play />}
                {demo ? '退出演示' : '并行演示'}
              </button>
              <button
                className="pause"
                title={paused ? '恢复模拟' : '暂停模拟'}
                aria-label={paused ? '恢复模拟' : '暂停模拟'}
                disabled={!!replay}
                onClick={() => (demo ? setHold(!hold) : bridge.send({ type: paused ? 'resume' : 'pause' }))}
              >
                {paused ? <Play /> : <CirclePause />}
              </button>
              <button
                className="primary"
                disabled={demo || !!replay || paused}
                onClick={() => setPanel('实验室')}
              >
                <FlaskConical />
                模拟任务
              </button>
            </>
          )}
          <button
            className="square theme-toggle"
            aria-label={themeLabel}
            title={themeLabel}
            onClick={() => {
              setLight(!light)
              save('paper', !light)
            }}
          >
            {light ? <Moon /> : <Sun />}
          </button>
          <button
            className="square settings-open"
            aria-label="设置"
            title="设置与诊断日志"
            onClick={() => inspectLogs()}
          >
            <Settings2 />
          </button>
        </div>
      </header>
      {offline && <div role="alert">本机服务连接中断，保留最近状态，正在自动重连。</div>}
      {lost && <div role="alert">浏览器存储不可用，本次变更仅在当前页面生效。</div>}
      {replay && (
        <div className="playback">
          <strong>只读回放</strong>
          <button
            aria-label="上一事件"
            disabled={!replay.index}
            onClick={() => setReplay({ ...replay, index: replay.index - 1, playing: false })}
          >
            <SkipBack />
          </button>
          <button
            aria-label="播放或暂停"
            disabled={replay.original.events.length < 2}
            onClick={() =>
              setReplay({
                ...replay,
                playing: !replay.playing,
                index: replay.index === replay.original.events.length - 1 ? 0 : replay.index
              })
            }
          >
            {replay.playing ? <Pause /> : <Play />}
          </button>
          <button
            aria-label="下一事件"
            disabled={replay.index === replay.original.events.length - 1}
            onClick={() => setReplay({ ...replay, index: replay.index + 1, playing: false })}
          >
            <SkipForward />
          </button>
          <input
            aria-label="回放进度"
            type="range"
            min="0"
            max={replay.original.events.length - 1}
            value={replay.index}
            onChange={(event) => setReplay({ ...replay, index: Number(event.target.value), playing: false })}
          />
          <span>
            {replay.index + 1} / {replay.original.events.length}
          </span>
          <button onClick={() => setReplay(undefined)}>
            <X />
            退出回放
          </button>
        </div>
      )}
      {chat ? (
        <Chat
          session={conversation}
          tasks={live.tasks}
          inspect={inspectLogs}
          locate={(id) => {
            setFilter(false)
            setLivePicks([id, ...Array.from(selected).filter((key) => key !== id)])
            setChat(false)
          }}
        />
      ) : (
        <main>
          <div className="canvas">
            <Network
              selectedIds={selected}
              light={light}
              tasks={tasks}
              paused={paused}
              inspect={open}
              focus={toggleTask}
              replay={!!replay}
            />
            <Feed tasks={tasks} selected={selected} focus={toggleTask} replay={!!replay} />
          </div>
          <aside>
            <section className="queue">
              <div className="row">
                <h3>
                  {replay ? '历史任务' : demo ? '演示队列' : '任务队列'}
                  <span>{replay ? 1 : visible.length}</span>
                </h3>
                {!replay && (
                  <button className="filter" onClick={() => setFilter(!filter)} aria-pressed={filter}>
                    <ListFilter />
                    {filter ? '未完成' : '全部'}
                  </button>
                )}
              </div>
              <div className="tasklist" ref={scroll}>
                {!replay && !visible.length && (
                  <p>{tasks.length ? '暂无未完成任务' : '等待采集器或工具上报业务步骤'}</p>
                )}
                {(replay ? tasks : visible).map((item) => (
                  <button
                    key={item.id}
                    data-task={item.id}
                    disabled={!!replay}
                    aria-pressed={selected.has(item.id)}
                    className={selected.has(item.id) ? 'chosen' : ''}
                    onClick={() => toggleTask(item.id)}
                    style={{ '--tone': signal(item) } as React.CSSProperties}
                  >
                    <span className="task-icon">
                      {selected.has(item.id) && !replay && <Check className="picked" />}
                      {owner(item) ? <Crew role={owner(item)!} size={42} /> : <ToolMark id="bot" />}
                    </span>
                    <div>
                      <strong>{item.name}</strong>
                      <small>
                        <i />
                        {item.id} · {names.get(pathFor(item, false).at(-1) ?? 'bot')} ·{' '}
                        {monitoring
                          ? '步骤 ' + last(item).sequence
                          : last(item).index + 1 + '/' + item.steps.length}
                      </small>
                    </div>
                    <Badge status={last(item).status} task={item} />
                  </button>
                ))}
              </div>
            </section>
            {!tasks.length ? (
              <section className="idle-detail">
                <h3>等待第一条轨迹</h3>
                <p>轮询只更新采集统计。收到业务步骤后，工作网络会显示对应工具。</p>
                <button onClick={() => inspectLogs()}>
                  <Settings2 />
                  查看采集状态与日志
                </button>
              </section>
            ) : (
              <Traces
                tasks={picks}
                paused={paused}
                readOnly={monitoring || demo || !!replay}
                replay={!!replay}
                inspect={inspectLogs}
                remove={toggleTask}
                clear={() => setPicks([])}
              />
            )}
          </aside>
        </main>
      )}
      {editor && (
        <GroupStudio
          groups={groups}
          initial={editor.initial}
          close={() => setEditor(undefined)}
          commit={(workspace) => {
            installWorkspace(workspace)
            setGroups(workspace.groups)
            save(groupKey, workspace.groups)
            setEditor(undefined)
            setPanel(undefined)
          }}
        />
      )}
      {!editor && panel && (
        <Modal
          title={
            panel === '实验室'
              ? '模拟实验室'
              : panel === '能力中心'
                ? node === 'view:matrix'
                  ? '工具管理'
                  : node.startsWith('stage')
                    ? '运行阶段'
                    : '分组与工具'
                : panel
          }
          close={() => setPanel(undefined)}
          wide={!/^stage[0-6]$/.test(node) || panel !== '能力中心'}
        >
          {panel === '设置' && (
            <Settings traceId={logQuery} session={chatLanding ? conversation : undefined} />
          )}
          {panel === '实验室' && <Lab launch={launch} remaining={30 - running} />}
          {panel === '任务历史' && (
            <History
              tasks={state.tasks}
              replay={(original) => {
                setPanel(undefined)
                setChat(false)
                setReplay({ original, index: 0, playing: original.events.length > 1 })
              }}
            />
          )}
          {panel === '能力中心' && (
            <Directory
              id={node}
              select={setNode}
              tasks={tasks}
              configure={(initial) => setEditor({ initial })}
              launch={monitoring || demo || replay || paused || running >= 30 ? undefined : launch}
            />
          )}
        </Modal>
      )}
    </div>
  )
}

const root = createRoot(document.getElementById('root')!)
bridge
  .snapshot()
  .then((initial) => root.render(<App initial={initial} />))
  .catch(() => {
    root.render(
      <div className="idle-detail">
        工作台初始化失败，请检查本机服务和注册表。<button onClick={() => location.reload()}>重试</button>
      </div>
    )
  })
