import { useEffect, useMemo, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import {
  Languages,
  Moon,
  Sun,
  Settings2,
  Check,
  CirclePause,
  FlaskConical,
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
  translateGroups,
  buildWorkspace,
  defaultGroups,
  installWorkspace,
  type Group,
  type Role
} from './core/catalog'
import { Crew, ToolMark, ToolMatrix } from './Crew'
import { active, last, type State, type Task } from './core/runtime'
import type { Launch } from './simulator/scenarios'
import { bridge, demoEntry, setDemoMode, read, save } from './client'
import { hasAssistant, isolatedDemo, monitoring, note, groupKey } from './monitor'
import { Traces } from './Traces'
import { Settings } from './Diagnostics'
import GroupStudio from './GroupStudio'
import Network from './Network'
import { Feed, useRevealSelected } from './shell/Feed'
import { Navigation, DemoBanner, SettingsNavigation, inSettings, type Page } from './shell/Navigation'
import { Logo } from './icons'
import { History } from './History'
import { DiagnosticDrawer, type Inspection } from './DiagnosticDrawer'
import { taskDiagnostics } from './core/diagnosis'
import type { HistoryQuery } from './core/history'
import { Badge, Directory, Lab, Modal } from './panels'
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
import './records.css'
import { CollectionRules } from './automation/CollectionRules'
import './settings.css'
import './interactions.css'

const t = messages(zh, en)

type Panel = 'settings' | 'lab' | 'directory'
type Replay = { original: Task; index: number; playing: boolean }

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
  const [page, setPage] = useState<Page>('workspace')
  const settings = inSettings(page)
  const previous = useRef<Page>('workspace')
  useEffect(() => {
    if (!settings) previous.current = page
  }, [page, settings])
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
    if (!demo && page === 'history') navigate('workspace')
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
  const [scope, setScope] = useState<HistoryQuery>({})
  const [inspection, inspect] = useState<Inspection>()
  function openHistory(filters: HistoryQuery) {
    setScope(filters)
    navigate('history')
  }
  function inspectTask(task: Task) {
    const events = taskDiagnostics(task)
    const row = events.at(-1)
    if (row) inspect({ row, events, task })
    else inspectLogs(task.traceId)
  }
  function inspectLogs(query = '') {
    inspect(undefined)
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
  const conversation = useConversation(
    chat || page === 'automation' || page === 'preferences' || panel === 'settings' || !!inspection
  )
  const [node, setNode] = useState('')
  const [replay, setReplay] = useState<Replay>()
  const [lost, setLost] = useState(false)
  const [filter, setFilter] = useState(false)
  function navigate(next: typeof page) {
    inspect(undefined)
    setPage(next)
    setPanel(undefined)
    setReplay(undefined)
    setReviewId('')
  }
  function closeSettings() {
    navigate(demo && previous.current === 'history' ? 'workspace' : previous.current)
    document.querySelector<HTMLButtonElement>('.settings-open')?.focus({ preventScroll: true })
  }
  useEffect(() => {
    if (!settings) return
    function escape(event: KeyboardEvent) {
      if (
        event.key !== 'Escape' ||
        event.defaultPrevented ||
        event.isComposing ||
        document.querySelector('dialog[open]') ||
        (CSS.supports('selector(select:open)') && document.querySelector('select:open'))
      )
        return
      if (event.target instanceof HTMLInputElement && event.target.type === 'search' && event.target.value)
        return
      closeSettings()
    }
    window.addEventListener('keydown', escape)
    return () => window.removeEventListener('keydown', escape)
  }, [settings, demo])
  function play(original: Task) {
    navigate('workspace')
    setReplay({ original, index: 0, playing: original.events.length > 1 })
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
  const scroll = useRevealSelected(selected, page === 'workspace')
  const paused = demo ? hold : !replay && state.paused
  const open = (id = '') => {
    setNode(id)
    setPanel('directory')
  }
  function launch(scenario: Launch) {
    setFilter(false)
    navigate('workspace')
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
        <Navigation page={page} simulation={demo} navigate={navigate} />
        <div className="right">
          {monitoring ? (
            <span className={'monitor-state' + (offline ? ' offline' : '')}>
              <i />
              {offline
                ? t('offline')
                : isolatedDemo
                  ? t('preview')
                  : hasAssistant && chatLanding
                    ? t('local')
                    : t('monitor')}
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
            aria-pressed={settings}
            onClick={() => (settings ? closeSettings() : navigate('preferences'))}
          >
            <Settings2 />
            <span>{t('settings')}</span>
          </button>
        </div>
      </header>
      {settings && <SettingsNavigation page={page} navigate={navigate} close={closeSettings} />}

      {isolatedDemo && chatLanding && page === 'workspace' && !replay && (
        <DemoBanner open={() => navigate('automation')} />
      )}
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
          manageGroups={(id) => {
            selectRule(id)
            navigate('collection')
          }}
          session={conversation}
          reviewId={reviewId}
          inspect={inspectLogs}
          locate={locate}
          history={(traceId) => openHistory({ traceId })}
          showChat={() => navigate('chat')}
        />
      ) : page === 'history' ? (
        <History
          tasks={state.tasks}
          query={scope}
          setQuery={setScope}
          inspect={inspectTask}
          replay={(original) => play(source.tasks.find((task) => task.id === original.id) ?? original)}
        />
      ) : page === 'preferences' ? (
        <div
          role="main"
          className="settings-diagnostics"
          id="page-start"
          tabIndex={-1}
          data-focus-anchor
          aria-labelledby="nav-preferences"
        >
          <Settings
            inspect={inspect}
            inspectTask={inspectTask}
            traceId=""
            session={chatLanding ? conversation : undefined}
          />
        </div>
      ) : page === 'collection' ? (
        <CollectionRules
          selected={selectedRule}
          viewFlow={(id) => {
            selectRule(id)
            navigate('automation')
          }}
        />
      ) : page === 'tools' ? (
        <ToolMatrix tasks={tasks} select={open} configure={(initial) => setEditor({ initial })} />
      ) : page === 'usage' ? (
        <UsagePage history={openHistory} date={reportDate} pick={setReportDate} inspect={inspectLogs} />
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
        <main id="page-start" aria-labelledby="nav-workspace" tabIndex={-1} data-focus-anchor>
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
                {!replay && !visible.length && (
                  <p>{tasks.length ? t('noOpen') : isolatedDemo ? t('demoQueueHint') : t('awaiting')}</p>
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
                          ? t('step', { seq: last(item).sequence })
                          : last(item).index + 1 + '/' + item.steps.length}
                      </small>
                    </div>
                    <Badge status={last(item).status} task={item} />
                  </button>
                ))}
              </div>
            </section>
            {!tasks.length && isolatedDemo && chatLanding ? (
              <section className="idle-detail demo-steps">
                <h3>{t('demoSteps')}</h3>
                <ol>
                  {(['demoPick', 'demoTrace', 'demoInspect'] as const).map((key) => (
                    <li key={key}>{t(key)}</li>
                  ))}
                </ol>
                <button onClick={() => navigate('automation')}>
                  <FlaskConical />
                  {t('demoChoose')}
                </button>
              </section>
            ) : !tasks.length ? (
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
          key={panel}
          title={
            panel === 'lab'
              ? t('lab')
              : panel === 'directory'
                ? node.startsWith('stage')
                  ? t('stage')
                  : t('groups')
                : t(panel)
          }
          close={() => setPanel(undefined)}
          wide={!/^stage[0-6]$/.test(node) || panel !== 'directory'}
        >
          {panel === 'settings' && (
            <Settings
              inspect={inspect}
              inspectTask={inspectTask}
              traceId={logQuery}
              session={chatLanding ? conversation : undefined}
            />
          )}
          {panel === 'lab' && <Lab launch={launch} remaining={30 - running} />}
          {panel === 'directory' && (
            <Directory
              id={node}
              select={setNode}
              showMatrix={() => navigate('tools')}
              tasks={tasks}
              configure={(initial) => setEditor({ initial })}
              launch={monitoring || demo || replay || paused || running >= 30 ? undefined : launch}
            />
          )}
        </Modal>
      )}
      {inspection && (
        <DiagnosticDrawer
          inspection={inspection}
          live={state.tasks}
          session={chatLanding ? conversation : undefined}
          close={() => inspect(undefined)}
          openTrace={(task) => {
            const current = state.tasks.find((item) => item.traceId === task.traceId)
            if (current) locate(current.id)
            else play(task)
          }}
          usage={(date) => {
            navigate('usage')
            setReportDate(date)
          }}
          logs={page === 'history' && !panel && !inspection.task?.imported ? inspectLogs : undefined}
          showChat={() => navigate('chat')}
        />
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
