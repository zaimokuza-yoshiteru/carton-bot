import { useEffect, useMemo, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import {
  Workflow,
  ChartNoAxesColumn,
  Languages,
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
  nodeFor,
  translateGroups,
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
import { bindDesktopSession, chatLanding, useConversation } from './assistant'
import './chat.css'
import './traces.css'
import './controls.css'
import './languages.css'
import './toolkits.css'
import { locale, setLocale, messages } from './i18n'
import zh from './locales/zh/app'
import en from './locales/en/app'
import { displayTask } from './core/presentation'
import { DesktopControls } from './DesktopControls'
import { Companion } from './Companion'
import { Automation } from './Automation'
import { UsagePage } from './UsagePage'
import './activity.css'

const t = messages(zh, en)

type Panel = 'settings' | 'lab' | 'history' | 'directory'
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

function App({ initial }: { initial: State }) {
  const [groups, setGroups] = useState(() => {
    try {
      const workspace = buildWorkspace(
        translateGroups(read<Group[]>(groupKey, defaultGroups('zh')), 'zh', locale())
      )
      installWorkspace(workspace)
      return workspace.groups
    } catch {
      note('REGISTRY_RESET', 'error')
      const fallback = buildWorkspace(defaultGroups())
      installWorkspace(fallback)
      return fallback.groups
    }
  })
  const [page, setPage] = useState<'workspace' | 'chat' | 'automation' | 'usage'>('workspace')
  const chat = page === 'chat'
  const [selectedRule, selectRule] = useState('')
  const [draft, setDraft] = useState('')
  const [reviewId, setReviewId] = useState('')
  const [reportDate, setReportDate] = useState('')
  const [language, setLanguage] = useState(locale)
  const [languageIssue, setLanguageIssue] = useState(false)
  function switchLanguage() {
    const next = language === 'zh' ? 'en' : 'zh'
    setLocale(next)
    try {
      const workspace = buildWorkspace(translateGroups(groups, language, next))
      installWorkspace(workspace)
      setGroups(workspace.groups)
      setLanguage(next)
      setLanguageIssue(false)
    } catch {
      setLocale(language)
      setLanguageIssue(true)
    }
  }
  useEffect(() => {
    document.title = 'Carton Bot · ' + t(page)
  }, [language, page])
  const [light, setLight] = useState(() => read('paper', true))
  const themeLabel = light ? t('dark') : t('light')
  const [editor, setEditor] = useState<{ initial?: Role }>()
  const [live, setState] = useState(initial)
  const [demo, setDemo] = useState(demoEntry)
  const [frames, setFrames] = useState(() => (monitoring ? [] : demoFrames(Date.now())))
  const [frame, setFrame] = useState(0)
  const [hold, setHold] = useState(false)
  const [livePicks, setLivePicks] = useState<string[]>([])
  const [demoPicks, setDemoPicks] = useState<string[]>([])
  const setPicks = demo ? setDemoPicks : setLivePicks
  const source = demo ? frames[frame] : live
  const state = useMemo(
    () => ({ ...source, tasks: source.tasks.map(displayTask) }),
    [source, language, groups]
  )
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
    setPanel('settings')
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
  const conversation = useConversation(chat || page === 'automation' || panel === 'settings')
  const [node, setNode] = useState('')
  const [replay, setReplay] = useState<Replay>()
  const [lost, setLost] = useState(false)
  const [filter, setFilter] = useState(false)
  function navigate(next: typeof page) {
    setPage(next)
    setPanel(undefined)
    setReplay(undefined)
    setReviewId('')
    if (next === 'usage') setReportDate('')
  }
  function locate(id: string) {
    setDemoMode(false)
    setDemo(false)
    navigate('workspace')
    setFilter(false)
    setLivePicks([id])
  }
  useEffect(() => {
    const desktop = window.cartonDesktop
    if (!desktop) return
    const task = desktop.onTask((id) => {
      if (id !== null) locate(id)
    })
    const review = desktop.onReview((auto, id) => {
      navigate(auto ? 'automation' : 'chat')
      setReviewId(id)
      if (!auto) void conversation.refresh()
    })
    const summary = desktop.onSummary((date) => {
      navigate('usage')
      setReportDate(date)
    })
    bindDesktopSession()
    return () => {
      task()
      review()
      summary()
    }
  }, [])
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
    ? [displayTask({ ...replay.original, events: replay.original.events.slice(0, replay.index + 1) })]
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
    setPanel('directory')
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
    if (page !== 'workspace' || replay || panel || editor || !selected.size) return
    function clearSelection(event: KeyboardEvent) {
      if (event.key === 'Escape' && !event.defaultPrevented && !document.querySelector('dialog[open]')) {
        setPicks([])
      }
    }
    window.addEventListener('keydown', clearSelection)
    return () => window.removeEventListener('keydown', clearSelection)
  }, [page, replay, panel, editor, selected.size, setPicks])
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
            className={!replay && page === 'workspace' ? 'active' : ''}
            aria-current={!replay && page === 'workspace' ? 'page' : undefined}
            onClick={() => {
              navigate('workspace')
            }}
          >
            <LayoutDashboard />
            {t('workspace')}
          </button>
          {hasAssistant && (
            <button
              className={chat ? 'active' : ''}
              aria-current={chat ? 'page' : undefined}
              onClick={() => {
                navigate('chat')
              }}
            >
              <MessagesSquare />
              {t('chat')}
            </button>
          )}
          {chatLanding && (
            <button
              className={page === 'automation' ? 'active' : ''}
              aria-current={page === 'automation' ? 'page' : undefined}
              onClick={() => navigate('automation')}
            >
              <Workflow />
              {t('automation')}
            </button>
          )}
          <button disabled={demo} className={replay ? 'active' : ''} onClick={() => setPanel('history')}>
            <ClockHistory />
            {t('history')}
          </button>
          {monitoring && (
            <button
              className={page === 'usage' ? 'active' : ''}
              aria-current={page === 'usage' ? 'page' : undefined}
              onClick={() => navigate('usage')}
            >
              <ChartNoAxesColumn />
              {t('usage')}
            </button>
          )}
          <button onClick={() => open('view:matrix')}>
            <Boxes />
            {t('tools')}
          </button>
        </nav>
        <div className="right">
          {monitoring ? (
            <span className={'monitor-state' + (offline ? ' offline' : '')}>
              <i />
              {offline ? t('offline') : hasAssistant && chatLanding ? t('local') : t('monitor')}
            </span>
          ) : (
            <>
              <span className="simulation">
                <i />
                {paused ? t('paused') : demo ? t('loop') : t('running')}
              </span>
              <button className="demo-button" aria-pressed={demo} disabled={!!replay} onClick={toggleDemo}>
                {demo ? <X /> : <Play />}
                {demo ? t('exitDemo') : t('demo')}
              </button>
              <button
                className="pause"
                title={paused ? t('resume') : t('pause')}
                aria-label={paused ? t('resume') : t('pause')}
                disabled={!!replay}
                onClick={() => (demo ? setHold(!hold) : bridge.send({ type: paused ? 'resume' : 'pause' }))}
              >
                {paused ? <Play /> : <CirclePause />}
              </button>
              <button
                className="primary"
                disabled={demo || !!replay || paused}
                onClick={() => setPanel('lab')}
              >
                <FlaskConical />
                {t('simulate')}
              </button>
            </>
          )}
          {window.cartonDesktop && (
            <DesktopControls desktop={window.cartonDesktop} dark={!light} language={language} />
          )}
          <button
            className="square language-toggle"
            title={t('toggleLang')}
            aria-label={t('toggleLang')}
            onClick={switchLanguage}
          >
            <Languages />
          </button>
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
            aria-label={t('settings')}
            title={t('settingsHint')}
            onClick={() => inspectLogs()}
          >
            <Settings2 />
          </button>
        </div>
      </header>
      {languageIssue && <div role="alert">{t('languageConflict')}</div>}
      {offline && <div role="alert">{t('disconnected')}</div>}
      {lost && <div role="alert">{t('noStorage')}</div>}
      {replay && (
        <div className="playback">
          <strong>{t('readOnly')}</strong>
          <button
            aria-label={t('previous')}
            disabled={!replay.index}
            onClick={() => setReplay({ ...replay, index: replay.index - 1, playing: false })}
          >
            <SkipBack />
          </button>
          <button
            aria-label={t('play')}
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
            aria-label={t('next')}
            disabled={replay.index === replay.original.events.length - 1}
            onClick={() => setReplay({ ...replay, index: replay.index + 1, playing: false })}
          >
            <SkipForward />
          </button>
          <input
            aria-label={t('progress')}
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
            {t('exitReplay')}
          </button>
        </div>
      )}
      {page === 'automation' ? (
        <Automation
          selected={selectedRule}
          select={selectRule}
          session={conversation}
          reviewId={reviewId}
          inspect={inspectLogs}
          locate={locate}
          showChat={() => navigate('chat')}
        />
      ) : page === 'usage' ? (
        <UsagePage date={reportDate} pick={setReportDate} inspect={inspectLogs} />
      ) : chat ? (
        <Chat
          draft={draft}
          setDraft={setDraft}
          session={conversation}
          tasks={state.tasks}
          inspect={inspectLogs}
          locate={(id) => {
            setFilter(false)
            setLivePicks([id, ...Array.from(selected).filter((key) => key !== id)])
            setPage('workspace')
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
                  {replay ? t('past') : demo ? t('demoQueue') : t('queue')}
                  <span>{replay ? 1 : visible.length}</span>
                </h3>
                {!replay && (
                  <button className="filter" onClick={() => setFilter(!filter)} aria-pressed={filter}>
                    <ListFilter />
                    {filter ? t('open') : t('all')}
                  </button>
                )}
              </div>
              <div className="tasklist" ref={scroll}>
                {!replay && !visible.length && <p>{tasks.length ? t('noOpen') : t('awaiting')}</p>}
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
                          ? t('step', { seq: last(item).sequence })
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
                <h3>{t('first')}</h3>
                <p>{t('polls')}</p>
                <button onClick={() => inspectLogs()}>
                  <Settings2 />
                  {t('sources')}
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
            save(groupKey, translateGroups(workspace.groups, language, 'zh'))
            setEditor(undefined)
            setPanel(undefined)
          }}
        />
      )}
      {!editor && panel && (
        <Modal
          title={
            panel === 'lab'
              ? t('lab')
              : panel === 'directory'
                ? node === 'view:matrix'
                  ? t('tools')
                  : node.startsWith('stage')
                    ? t('stage')
                    : t('groups')
                : t(panel)
          }
          close={() => setPanel(undefined)}
          wide={!/^stage[0-6]$/.test(node) || panel !== 'directory'}
        >
          {panel === 'settings' && (
            <Settings traceId={logQuery} session={chatLanding ? conversation : undefined} />
          )}
          {panel === 'lab' && <Lab launch={launch} remaining={30 - running} />}
          {panel === 'history' && (
            <History
              tasks={state.tasks}
              replay={(original) => {
                setPanel(undefined)
                setPage('workspace')
                setReplay({
                  original: source.tasks.find((task) => task.id === original.id) ?? original,
                  index: 0,
                  playing: original.events.length > 1
                })
              }}
            />
          )}
          {panel === 'directory' && (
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
if (window.cartonDesktop?.companion) root.render(<Companion />)
else
  bridge
    .snapshot()
    .then((initial) => root.render(<App initial={initial} />))
    .catch(() => {
      root.render(
        <div className="idle-detail">
          {t('startup')}
          <button onClick={() => location.reload()}>{t('retry')}</button>
        </div>
      )
    })
