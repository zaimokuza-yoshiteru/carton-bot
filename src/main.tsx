import { useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { Settings2, Activity, AlarmClock, Boxes, Check, ChevronDown, ChevronUp, Circle, CircleAlert, CirclePause, FlaskConical, History as ClockHistory, LayoutDashboard, ListFilter, Pause, Play, RotateCcw, ShieldCheck, SkipBack, SkipForward, X } from 'lucide-react'
import { cadence, demoFrames, owner, signal, pathFor } from './core/traffic'
import { names, roleByNode, roles, stages, buildWorkspace, defaultGroups, installWorkspace, type Group, type Role } from './core/catalog'
import { Crew, ToolMark } from './Crew'
import { active, last, type State, type Task } from './core/runtime'
import { repo, revision, type Launch } from './core/scenarios'
import { bridge, demoEntry, setDemoMode, read, save } from './client'
import { monitoring, idle, note, groupKey } from './monitor'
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
import './parcel.css'
import './diagnostics.css'

type Panel = '设置' | '实验室' | '任务历史' | '能力中心'
type Replay = { original: Task, index: number, playing: boolean }

function Detail({ task, replay, paused, inspect }: { task: Task, replay: boolean, paused: boolean, inspect:()=>void }) {
  const event = last(task)
  const scroll = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const element = scroll.current!
    const resize = new ResizeObserver(() => { element.scrollTop = element.scrollHeight })
    resize.observe(element)
    return () => resize.disconnect()
  }, [event.eventId])
  const allowed = !paused && !replay
  const act = (type: 'accept' | 'reject' | 'retry') => {
    if (allowed) bridge.send({ type, id: task.id, eventId: event.eventId })
  }
  return <section className="detail" style={{'--tone':signal(task)} as React.CSSProperties}>
    <div className="row"><h3>执行轨迹</h3><code>{task.id}</code></div>
    {task.traceId && <button className="trace-id" title="查看关联日志" onClick={inspect}>日志 · {task.traceId}</button>}
    <div className="timeline" ref={scroll}>
      {task.truncated && <small>仅显示最近 24 个步骤</small>}
      {task.events.map((item, index) => {
        const current = index === task.events.length-1
        const role = roleByNode.get(item.nodeId)
        return <div key={item.eventId} className={'trace ' + (current ? item.status : 'past')} style={{'--tone':role ? roles[role].tone : '#514e47'} as React.CSSProperties}>
          <span className="marker">{current && item.status === 'waiting' ? <AlarmClock/> :
            current && item.status === 'running' ? <Circle/> : ['failed','blocked'].includes(item.status) ? <CircleAlert/> :
            item.status === 'rejected' ? <X/> : <Check/>}</span>
          <div className="trace-body">
            <div className="row"><strong>{item.title}</strong><time>{time(item.timestamp)}</time></div>
            <small>{role ? roles[role].title+'  /  '+names.get(item.nodeId) : '本地调度'}</small>
            {(monitoring || item.status !== 'waiting') && <p>{item.summary}</p>}
          </div>
        </div>
      })}
    </div>
    {monitoring && event.status==='waiting' && <p className="readonly-note">等待外部系统确认。工作台仅展示状态。</p>}
    {!monitoring && event.status === 'waiting' && <div className="confirmation">
      <strong><ShieldCheck/>{task.confirmation?.title ?? '确认模拟批准 PR #'+task.number+'？'}</strong>
      <p>{task.confirmation?.scope ?? <>{repo} <span>·</span> <code>{revision}</code></>}</p>
      {!replay && <div className="buttons"><button disabled={!allowed} onClick={() => act('reject')}>拒绝</button>
        <button disabled={!allowed} className="primary" onClick={() => act('accept')}><Check/>{task.confirmation ? '确认模拟' : '确认批准'}</button></div>}
    </div>}
    {event.status === 'failed' && !replay && <button disabled={!allowed} className="retry" onClick={() => act('retry')}><RotateCcw/>{task.scenario === 'reply' ? '仅重试回复' : task.scenario === 'offline' ? '模拟重新连接' : '重试当前步骤'}</button>}
  </section>
}

function Tracks({ tasks, selected, focus }: { tasks: Task[], selected: string, focus: (id: string) => void }) {
  const visible = tasks.filter(item => active(item) || item.id === selected)
  const scroll = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const panel = scroll.current
    const row = panel?.querySelector<HTMLElement>('.chosen')
    if (!panel || !row) return
    if (row.offsetTop < panel.scrollTop || row.offsetTop + row.offsetHeight > panel.scrollTop + panel.clientHeight) {
      panel.scrollTop = row.offsetTop
    }
  }, [selected])
  return <div className="tracks">
    <div className="track-heading"><span>任务</span>{stages.map(stage => <span key={stage}>{stage}</span>)}<span>当前步骤</span></div>
    <div className="track-list" ref={scroll}>{visible.map(item => {
      const event = last(item)
      const current = item.steps[event.index].stage
      const reached = new Map(item.events.map(trace => [item.steps[trace.index].stage,roleByNode.get(trace.nodeId)]))
      const path = new Set(item.steps.map(step => step.stage))
      return <button key={item.id} className={'track ' + (selected === item.id ? 'chosen ' : '') + event.status}
        style={{'--tone':signal(item)} as React.CSSProperties} onClick={() => focus(item.id)}>
        <code><i/>{item.id}</code>
        {stages.map((stage,index) => <span key={stage} title={stage}
          style={index === current ? undefined : {'--active':roles[reached.get(index)!]?.tone ?? '#858277'} as React.CSSProperties}
          className={index === current ? 'here' : reached.has(index) ? 'visited' : path.has(index) ? 'future' : 'skip'}>
          <b/>
        </span>)}
        <strong>{event.title}</strong>
      </button>
    })}</div>
  </div>
}

function Feed({ tasks, selected, focus, replay }: { tasks: Task[], selected: string, focus: (id: string) => void, replay: boolean }) {
  const [folded, setFolded] = useState(false)
  const [logs, setLogs] = useState(false)
  const [single, setSingle] = useState(false)
  const filtered = single && !replay ? tasks.filter(item=>item.id===selected) : tasks
  const totalEvents = filtered.reduce((count,item)=>count+item.events.length,0)
  const events = !folded && (logs || replay) ? filtered.flatMap(item=>item.events)
    .sort((before,after) => after.timestamp - before.timestamp || after.sequence - before.sequence).slice(0,100) : []
  return <section className={'feed ' + (folded ? 'folded' : '')}>
    <div className="row">
      <div className="feed-nav">
        {!replay && <button aria-pressed={!logs} onClick={() => {setLogs(false); setFolded(false)}}><Activity/>任务轨道<span>{tasks.filter(active).length}</span></button>}
        <button aria-pressed={logs || replay} onClick={() => {setLogs(true); setFolded(false)}}>{replay ? '回放事件' : '实时事件'}<span>{totalEvents}</span></button>
      </div>
      <div className="inline">{!replay && logs && <button className="filter" onClick={() => setSingle(!single)} aria-pressed={single}>
        <ListFilter/>{single ? '当前任务' : '全部任务'}</button>}
        <button className="square" aria-label={folded ? '展开事件' : '收起事件'} onClick={() => setFolded(!folded)}>{folded ? <ChevronUp/> : <ChevronDown/>}</button>
      </div>
    </div>
    {!folded && !logs && !replay && <Tracks tasks={tasks} selected={selected} focus={focus}/>}
    {!folded && (logs || replay) && <div className="logs">
      {events.map(event => <button key={event.eventId} disabled={replay} title={event.summary} onClick={() => focus(event.taskId)}
        style={{'--tone':roles[roleByNode.get(event.nodeId)!]?.tone ?? '#56514e'} as React.CSSProperties}>
        <time>{time(event.timestamp)}</time><span className={'log-source ' + event.status}>{names.get(event.nodeId)}</span>
        <span className="log-text">{event.summary}</span><code>{event.taskId}</code>
      </button>)}
    </div>}
  </section>
}

function App({ initial }: { initial: State }) {
  const [groups,setGroups] = useState(() => {
    try {
      const workspace = buildWorkspace(read<Group[]>(groupKey,defaultGroups()))
      installWorkspace(workspace)
      return workspace.groups
    } catch {
      note('REGISTRY_RESET','error')
      const fallback=buildWorkspace(defaultGroups())
      installWorkspace(fallback)
      return fallback.groups
    }
  })
  const [editor,setEditor] = useState<{initial?:Role}>()
  const [live, setState] = useState(initial)
  const [demo, setDemo] = useState(demoEntry)
  const [frames, setFrames] = useState(() => demoFrames(Date.now()))
  const [frame, setFrame] = useState(0)
  const [hold, setHold] = useState(false)
  const [pinned, pin] = useState('')
  const state = demo ? frames[frame] : live
  function toggleDemo() {
    setDemoMode(!demo)
    setDemo(!demo)
    setFilter(false)
    setHold(false)
    setFrame(0)
    pin('')
  }
  useEffect(() => {
    if (!demo || hold) return
    const timer = setInterval(() => setFrame(index => (index + 1) % frames.length), cadence)
    return () => clearInterval(timer)
  }, [demo, hold, frames.length])
  useEffect(() => {
    if (demo && frame === 0) {
      setFrames(demoFrames(Date.now()))
      pin('')
    }
  }, [frame, demo])
  const [selected, setSelected] = useState(initial.tasks[0]?.id ?? '')
  const [offline,setOffline]=useState(false)
  const [logQuery,setLogQuery]=useState('')
  function inspectLogs(query='') {
    setLogQuery(query)
    setPanel('设置')
  }
  useEffect(()=>{
    const online=()=>setOffline(false)
    const down=()=>setOffline(true)
    window.addEventListener('monitor-online',online)
    window.addEventListener('monitor-offline',down)
    return ()=>{
      window.removeEventListener('monitor-online',online)
      window.removeEventListener('monitor-offline',down)
    }
  },[])
  const [panel, setPanel] = useState<Panel>()
  const [node, setNode] = useState('')
  const [replay, setReplay] = useState<Replay>()
  const [lost, setLost] = useState(false)
  const [filter, setFilter] = useState(false)
  const scroll = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const off = bridge.subscribe(setState)
    const fail = () => setLost(true)
    window.addEventListener('storage-failed', fail)
    bridge.snapshot().then(setState)
    return () => { off(); window.removeEventListener('storage-failed', fail) }
  }, [])
  useEffect(() => {
    if (!replay?.playing) return
    const timeout = setTimeout(() => {
      const index = replay.index + 1
      if (index < replay.original.events.length) setReplay({ ...replay, index, playing: index < replay.original.events.length - 1 })
    }, 1500)
    return () => clearTimeout(timeout)
  }, [replay])
  const visible = filter ? state.tasks.filter(active) : state.tasks
  const task = replay ? { ...replay.original, events: replay.original.events.slice(0,replay.index+1) } :
    visible.find(item => item.id === (demo ? pinned : selected)) ?? visible[0] ?? state.tasks[0] ?? idle
  const tasks = replay ? [task] : state.tasks
  useEffect(() => {
    const panel = scroll.current
    const row = panel?.querySelector<HTMLElement>('.chosen')
    if (row && panel) {
      if (row.offsetTop < panel.scrollTop) panel.scrollTop = row.offsetTop
      if (row.offsetTop + row.offsetHeight > panel.scrollTop + panel.clientHeight) {
        panel.scrollTop = row.offsetTop + row.offsetHeight - panel.clientHeight
      }
    }
  }, [task.id, tasks.length])
  const paused = demo ? hold : !replay && state.paused
  const open = (id = '') => { setNode(id); setPanel('能力中心') }
  function launch(scenario: Launch) {
    setFilter(false)
    setPanel(undefined)
    setSelected('CB-' + state.next)
    if (scroll.current) scroll.current.scrollTop = 0
    bridge.send({ type: 'launch', scenario })
  }
  function focus(id: string) {
    setFilter(false)
    if (demo) pin(id)
    else setSelected(id)
  }
  const running = state.tasks.filter(active).length
  return <div className={'app' + (monitoring?' monitoring':'') + (paused ? ' paused' : '')}>
    <header>
      <div className="brand"><Logo/>Carton Bot</div>
      <nav>
        <button className={!replay ? 'active' : ''} onClick={() => setReplay(undefined)}><LayoutDashboard/>工作台</button>
        <button disabled={demo} className={replay ? 'active' : ''} onClick={() => setPanel('任务历史')}><ClockHistory/>任务历史</button>
        <button onClick={() => open('view:matrix')}><Boxes/>工具管理</button>
      </nav>
      <div className="right">
        <button className="square settings-open" aria-label="设置" title="设置与诊断日志" onClick={()=>inspectLogs()}><Settings2/></button>
        {monitoring ? <span className={'monitor-state'+(offline?' offline':'')}><i/>{offline?'连接中断':'本机监控 · 只读'}</span> : <>
        <span className="simulation"><i/>{paused ? '已暂停' : demo ? '循环演示 · 只读' : '模拟运行中'}</span>
        <button className="demo-button" aria-pressed={demo} disabled={!!replay} onClick={toggleDemo}>{demo ? <X/> : <Play/>}{demo ? '退出演示' : '并行演示'}</button>
        <button className="pause" title={paused ? '恢复模拟' : '暂停模拟'} aria-label={paused ? '恢复模拟' : '暂停模拟'} disabled={!!replay}
          onClick={() => demo ? setHold(!hold) : bridge.send({ type: paused ? 'resume' : 'pause' })}>
          {paused ? <Play/> : <CirclePause/>}</button>
        <button className="primary" disabled={demo || !!replay || paused} onClick={() => setPanel('实验室')}><FlaskConical/>模拟任务</button>
        </>}
      </div>
    </header>
    {offline && <div role="alert">本机服务连接中断，保留最近状态，正在自动重连。</div>}
    {lost && <div role="alert">浏览器存储不可用，本次变更仅在当前页面生效。</div>}
    {replay && <div className="playback">
      <strong>只读回放</strong>
      <button aria-label="上一事件" disabled={!replay.index} onClick={() => setReplay({...replay, index: replay.index-1, playing:false})}><SkipBack/></button>
      <button aria-label="播放或暂停" disabled={replay.original.events.length < 2} onClick={() => setReplay({ ...replay, playing: !replay.playing, index: replay.index===replay.original.events.length-1 ? 0 : replay.index })}>
        {replay.playing ? <Pause/> : <Play/>}</button>
      <button aria-label="下一事件" disabled={replay.index === replay.original.events.length-1} onClick={() => setReplay({...replay, index: replay.index+1, playing:false})}><SkipForward/></button>
      <input aria-label="回放进度" type="range" min="0" max={replay.original.events.length - 1} value={replay.index} onChange={event => setReplay({...replay, index:Number(event.target.value), playing:false})}/>
      <span>{replay.index+1} / {replay.original.events.length}</span>
      <button onClick={() => setReplay(undefined)}><X/>退出回放</button>
    </div>}
    <main>
      <div className="canvas">
        <Network task={task} tasks={tasks} paused={paused} inspect={open} focus={focus}/>
        <Feed tasks={tasks} selected={task.id} focus={focus} replay={!!replay}/>
      </div>
      <aside>
        <section className="queue">
          <div className="row">
            <h3>{replay ? '历史任务' : demo ? '演示队列' : '任务队列'}<span>{replay ? 1 : visible.length}</span></h3>
            {!replay && <button className="filter" onClick={() => setFilter(!filter)} aria-pressed={filter}><ListFilter/>{filter ? '未完成' : '全部'}</button>}
          </div>
          <div className="tasklist" ref={scroll}>
            {!replay && !visible.length && <p>{tasks.length?'暂无未完成任务':'等待采集器或工具上报业务步骤'}</p>}
            {(replay ? tasks : visible).map(item => <button key={item.id} className={task.id === item.id ? 'chosen' : ''} onClick={() => demo ? pin(item.id) : setSelected(item.id)} style={{'--tone':signal(item)} as React.CSSProperties}>
              <span className="task-icon">{owner(item) ? <Crew role={owner(item)!} size={42}/> : <ToolMark id="bot"/>}</span>
              <div><strong>{item.name}</strong><small><i/>{item.id} · {names.get(pathFor(item,false).at(-1) ?? 'bot')} · {monitoring?'步骤 '+last(item).sequence:(last(item).index+1)+'/'+item.steps.length}</small></div>
              <Badge status={last(item).status}/>
            </button>)}
          </div>
        </section>
        {task===idle ? <section className="idle-detail">
          <h3>等待第一条轨迹</h3><p>轮询只更新采集统计。收到业务步骤后，工作网络会显示对应工具。</p>
          <button onClick={()=>inspectLogs()}><Settings2/>查看采集状态与日志</button>
        </section> : <Detail task={task} paused={paused} replay={monitoring || demo || !!replay} inspect={()=>inspectLogs(task.traceId)}/>}
      </aside>
    </main>
    {editor && <GroupStudio groups={groups} initial={editor.initial} close={()=>setEditor(undefined)} commit={workspace=>{
      installWorkspace(workspace)
      setGroups(workspace.groups)
      save(groupKey,workspace.groups)
      setEditor(undefined)
      setPanel(undefined)
    }}/>}
    {!editor && panel && <Modal title={panel === '实验室' ? '模拟实验室' : panel === '能力中心' ? node === 'view:matrix' ? '工具管理' : node.startsWith('stage') ? '运行阶段' : '分组与工具' : panel} close={() => setPanel(undefined)} wide={!/^stage[0-6]$/.test(node) || panel !== '能力中心'}>
      {panel === '设置' && <Settings traceId={logQuery}/>}
      {panel === '实验室' && <Lab launch={launch} remaining={30-running}/>}
      {panel === '任务历史' && <History tasks={state.tasks} replay={original => {
        setPanel(undefined)
        setReplay({original, index:0, playing:original.events.length>1})
      }}/>}
      {panel === '能力中心' && <Directory id={node} select={setNode} tasks={tasks} configure={initial=>setEditor({initial})}
        launch={monitoring || demo || replay || paused || running >= 30 ? undefined : launch}/>}
    </Modal>}
  </div>
}

const root=createRoot(document.getElementById('root')!)
bridge.snapshot().then(initial=>root.render(<App initial={initial}/>)).catch(()=>{
  root.render(<div className="idle-detail">工作台初始化失败，请检查本机服务和注册表。<button onClick={()=>location.reload()}>重试</button></div>)
})
