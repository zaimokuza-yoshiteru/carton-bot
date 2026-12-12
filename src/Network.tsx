import { useEffect, useRef, useState, type CSSProperties, type PointerEvent } from 'react'
import { Blocks, Focus, Minus, Network as NetworkIcon, Plus, RotateCcw, ChevronLeft, ChevronRight, ChevronDown, Check, X, Sun, Moon, Upload, Settings2 } from 'lucide-react'
import { connectors, roleIds, toolsFor, roles, stages, type Role } from './core/catalog'
import { last, labels, active, type Task } from './core/runtime'
import { Avatar, avatars } from './avatars'
import { Icon, stageIcons } from './icons'
import { Crew, ToolMark } from './Crew'
import { PetSetup, PetVideo, usePet } from './avatars/Pet'
import { Modal } from './panels'
import PaperField from './PaperField'
import { owner, pathFor, previewTools, signal, traffic, workload } from './core/traffic'
import { read, save } from './client'

type Point = [number, number]
type Props = {
  task: Task
  tasks: Task[]
  paused: boolean
  inspect: (id: string) => void
  focus: (id: string) => void
}
type Station = {
  id: string
  name: string
  point: Point
  members: Task[]
  role?: Role
  stage?: number
  worker?: boolean
  adjacent?: boolean
  aggregate?: boolean
  planned?: boolean
}
const layout: Point[] = [[160,118],[475,75],[800,118],[870,317],[662,457],[315,457],[98,317]]
const narrowStages: Point[] = [[110,170],[280,66],[450,170],[464,360],[380,540],[172,540],[91,360]]
const limit = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value))
const coords = (point: Point) => 'translate(' + point.join(' ') + ')'
const actions = ['消息采集','上下文构建','智能分析','等待确认','执行工具','结果核验','反馈归档']

const seating: Role[] = ['library','insight','inbox','engineering','observe','platform','batch','release','data','quality']

function workspace(desks:Role[], rows:number, narrow: boolean, groups: Map<string,Task[]>, selected: string) {
  const nodes: Station[] = []
  desks.forEach((role, index) => {
    const left = index % 2 === 0
    const row = Math.floor(index / 2)
    const side = left ? -1 : 1
    const seats = left ? Math.ceil(desks.length/2) : Math.floor(desks.length/2)
    const spread = Math.min(2,(rows-1)/Math.max(1,seats-1))
    const offset = (rows-1)/2 + (row-(seats-1)/2)*spread
    const edge = Math.abs(offset/(rows-1)*2-1)
    const tools = toolsFor(role)
    const activeTools = tools.filter(tool => groups.has(tool.id))
    const visible = activeTools.length ? previewTools(activeTools, groups, selected) : tools.slice(0,1)
    if (activeTools.length > 2) visible.sort((first,second) => Number(second.id === selected) - Number(first.id === selected))
    const all = activeTools.flatMap(tool => groups.get(tool.id) ?? [])
    const origin: Point = narrow
      ? [250+side*(164-edge*60), 61+offset*168]
      : [540+side*(269-edge*edge*108), 85+offset*112]
    nodes.push({ id:'role:'+role, name:roles[role].title, point:origin, role, worker:true, members:all })
    if (narrow) {
      if (visible.length) {
        const tool = visible.find(tool => tool.id === selected) ?? visible[0]
        nodes.push({ id:tool.id, name:tool.name, point:[origin[0],origin[1]+88], aggregate:activeTools.length>1, role, members:all, planned:tool.planned })
      }
      return
    }
    const overflow = activeTools.length > 2
    visible.slice(0,2).forEach((tool, position) => {
      const more = overflow && position === 1
      const point: Point = [540+side*(436-edge*edge*106), origin[1]+(position-(Math.min(visible.length,2)-1)/2)*54]
      nodes.push({
        id:more ? 'more:'+role : tool.id, name:more ? '另有 '+(activeTools.length-1)+' 个工具' : tool.name,
        point, role, adjacent:visible.length > 1, planned:tool.planned,
        members:more ? activeTools.filter(item => item !== visible[0]).flatMap(item => groups.get(item.id) ?? []) : groups.get(tool.id) ?? []
      })
    })
  })
  return nodes
}

function link(from: Point, to: Point, child: boolean, system: boolean) {
  const [ax,ay] = from
  const [bx,by] = to
  if (child) {
    const port = bx + Math.sign(ax-bx)*78
    const middle = (ax+port)/2
    return 'M'+from+' C'+[middle,ay]+' '+[middle,by]+' '+[port,by]
  }
  if (system) return 'M'+from+' C'+[ax+(bx-ax)*.54,ay]+' '+[bx-(bx-ax)*.38,by]+' '+to
  return 'M'+from+' C'+[ax+(bx-ax)*.42,ay+(by-ay)*.35]+' '+[bx-(bx-ax)*.42,by]+' '+to
}

function Thread({ path, busy, running, primary, tone, parcel }: {
  path:string, busy:boolean, running:boolean, primary:boolean, tone:string, parcel:boolean
}) {
  const state = !busy ? 'idle' : running ? 'live' : 'held'
  return <g className={'thread '+state+(primary?' primary-path':'')} style={{'--role':tone} as CSSProperties}>
    <path d={path} className="thread-base"/>
    {running && <>
      <path d={path} pathLength="100" className="shuttle"/>
      {parcel ? <g className="package" style={{ offsetPath:'path("'+path+'")' }}>
        <path d="M-9 -5L0 -10L9 -5V6L0 11L-9 6Z" fill="currentColor" stroke="var(--void)" strokeWidth="1.2"/>
        <path d="M-9 -5L0 -10L9 -5L0 0Z" fill="#ffffff72"/>
        <path d="M-9 -5L0 0V11L-9 6Z" fill="#15151d39"/>
        <path d="M-4.5 -7.5L4.5 -2.5V2" stroke="#fff1ce" strokeWidth="3" fill="none"/>
      </g> : <path d={path} pathLength="100" className="shuttle-tip"/>}
    </>}
  </g>
}

export default function Network({ task, tasks, paused, inspect, focus }: Props) {
  const [system, setSystem] = useState(false)
  const [avatar, setAvatar] = useState(() => read('avatar.v2', 'grok'))
  const [light, setLight] = useState(() => read('paper', true))
  const [expanded, setExpanded] = useState('')
  const [hoverRole, setHoverRole] = useState<Role>()
  const [spin, setSpin] = useState(0)
  const pointer = useRef<Point | null>(null)
  const bot = useRef<SVGGElement>(null)
  const {clips,setClips} = usePet()
  const [configurePet,setConfigurePet] = useState(false)
  const [pick, setPick] = useState(false)
  const [narrow, setNarrow] = useState(window.innerWidth <= 620)
  const [zoom, setZoom] = useState(1)
  const [pan, setPan] = useState<Point>([0,0])
  const [saved, setSaved] = useState<Record<string, Point>>(() => read('positions.v4', {}))
  const drawing = useRef<SVGSVGElement>(null)
  useEffect(() => {
    const media = window.matchMedia('(max-width:620px)')
    const resize = () => { setNarrow(media.matches); fit() }
    media.addEventListener('change', resize)
    return () => media.removeEventListener('change', resize)
  }, [])
  const order = [...seating, ...roleIds.filter(role=>!seating.includes(role))]
  const pageCount = order.length<=12 ? 1 : Math.ceil(order.length/10)
  const [bank,setBank] = useState(0)
  const focusedRole = owner(task)
  const focusedPage = focusedRole ? Math.floor(order.indexOf(focusedRole)/10) : 0
  const lastCount = useRef(order.length)
  const page = Math.min(bank,pageCount-1)
  const desks = pageCount===1 ? order : order.slice(page*10,page*10+10)
  const rows = Math.max(5,Math.ceil(desks.length/2))
  useEffect(()=>{
    if (lastCount.current < order.length) {setBank(pageCount-1);fit()}
    else if (lastCount.current > order.length) setBank(page)
    lastCount.current = order.length
  },[order.length,pageCount,page])
  const center: Point = system ? narrow ? [280,337] : [480,265] : narrow ? [250,61+(rows-1)*84] : [540,85+(rows-1)*56]
  const width = system ? narrow ? 560 : 960 : narrow ? 500 : 1080
  const height = system ? narrow ? 670 : 554 : narrow ? rows*168+14 : rows*112+68
  const radius = system ? 59 : narrow ? 77 : 95
  const layoutKey = (id: string) => width+':'+(system?0:rows)+':'+id
  const drag = useRef<{ id: string, from: Point, origin: Point, moved: boolean } | null>(null)
  const current = last(task)
  const groups = traffic(tasks, task, system)
  const selected = pathFor(task, system).at(-1) ?? 'bot'
  const nodes: Station[] = system ? stages.map((name,index) => ({
    id:'stage'+index, name, stage:index, members:groups.get('stage'+index) ?? [], point:(narrow ? narrowStages : layout)[index]
  })) : workspace(desks,rows,narrow,groups,selected)
  const position = (id:string): Point => saved[layoutKey(id)] ?? nodes.find(node => node.id === id)?.point ?? center
  const direction = nodes.find(node => node.id === selected || node.worker && node.members.includes(task))?.role
  const [left,top] = position(direction ? 'role:'+direction : selected)
  const activeJobs = tasks.filter(active)
  const parallel = !system && activeJobs.length > 0 && (activeJobs.length > 1 || !active(task))
  const status = !task.id ? '等待接入' : paused ? '已暂停' : parallel ? workload(activeJobs) : current.status === 'running' ? actions[task.steps[current.index].stage] : task.traceId && current.status==='failed' ? '执行失败' : labels[current.status]
  const statusWidth = status.length > 8 ? narrow ? 162 : 188 : 116
  const moving = parallel ? activeJobs.some(item => last(item).status === 'running') : current.status === 'running'
  const character = avatars.find(item => item.id === avatar) ?? avatars[0]
  const clip = moving ? clips.working : activeJobs.length ? clips.waiting : clips.idle
  const pet = avatar === 'pet' && clips.idle ? clip ?? clips.idle : undefined
  function chooseAvatar(id:string) {
    setAvatar(id)
    save('avatar.v2',id)
    setPick(false)
  }
  const shared = nodes.find(item => item.id === expanded)
  const sharedTasks = shared?.members.filter(active) ?? []
  const aim = Math.atan2(top-center[1],left-center[0])
  function look(angle: number) {
    bot.current?.style.setProperty('--eye-x', Math.cos(angle)*17+'px')
    bot.current?.style.setProperty('--eye-y', Math.sin(angle)*14+'px')
  }
  useEffect(() => look(aim), [current.eventId, aim, system, width])
  function toPoint(event: PointerEvent): Point {
    const point = new DOMPoint(event.clientX, event.clientY).matrixTransform(drawing.current!.getScreenCTM()!.inverse())
    return [point.x, point.y]
  }
  function open(id: string) {
    setExpanded('')
    inspect(id.replace(/^more:/, 'role:'))
  }
  function start(event: PointerEvent, id = '') {
    if (event.button !== 0) return
    event.stopPropagation()
    event.preventDefault()
    setExpanded('')
    setPick(false)
    drawing.current!.setPointerCapture(event.pointerId)
    drag.current = { id, from: toPoint(event), origin: id ? position(id) : pan, moved: false }
  }
  function move(event: PointerEvent) {
    const [px,py] = toPoint(event)
    if (!paused) look(Math.atan2(py-center[1]-pan[1],px-center[0]-pan[0]))
    const currentDrag = drag.current
    if (!currentDrag) return
    const [dx,dy] = [px-currentDrag.from[0],py-currentDrag.from[1]]
    if (!currentDrag.moved && Math.hypot(dx,dy)<5) return
    currentDrag.moved = true
    const { origin, id } = currentDrag
    if (!id) return setPan([origin[0]+dx,origin[1]+dy])
    setSaved({ ...saved, [layoutKey(id)]: [limit(origin[0]+dx/zoom,90,width-90),limit(origin[1]+dy/zoom,64,height-85)] })
  }
  function end() {
    const movement = drag.current
    drag.current = null
    if (!movement?.id) return
    if (movement.moved) save('positions.v4', saved)
    else open(movement.id)
  }
  function fit() {
    setZoom(1)
    setPan([0,0])
  }
  function changeView(showStages: boolean) {
    setHoverRole(undefined)
    setSystem(showStages)
    setExpanded('')
    setPick(false)
    fit()
  }
  return <section className={'network ' + (light ? 'paper' : 'ink') + (system ? ' architecture' : '')}
    onPointerMove={event => {
      const bounds = event.currentTarget.getBoundingClientRect()
      pointer.current = [event.clientX-bounds.left, event.clientY-bounds.top]
    }} onPointerLeave={() => {pointer.current=null; setHoverRole(undefined); look(aim)}}
    onKeyDown={event => { if(event.key==='Escape') { setPick(false); setExpanded('') } }}>
    <PaperField paused={paused} muted={system} light={light} pointer={pointer}/>
    <div className="mapbar">
      <div className="switch">
        <button aria-pressed={!system} onClick={() => changeView(false)}><NetworkIcon/>工作网络</button>
        <button aria-pressed={system} onClick={() => changeView(true)}><Blocks/>运行架构</button>
      </div>
      <div className="map-actions">
        <button className="sky-mode" title={light ? '深色模式' : '浅色模式'}
          onClick={() => {setLight(!light); save('paper',!light)}}>{light ? <Moon/> : <Sun/>}</button>
        <button className="picker" aria-label="切换角色" aria-expanded={pick} onClick={() => {setPick(!pick); setExpanded('')}}>
          {pet ? <span className="character"><PetVideo file={pet} paused={paused}/></span> : <Avatar id={avatar}/>}<ChevronDown/>
        </button>
      </div>
      {pick && <div className="avatars pop">
        <div className="row"><strong>切换角色</strong><button className="square" aria-label="关闭角色选择" onClick={() => setPick(false)}><X/></button></div>
        {avatars.map(item => <button key={item.id} aria-pressed={!pet && character.id===item.id} onClick={() => chooseAvatar(item.id)}>
          <Avatar id={item.id}/>{item.name}{!pet && character.id===item.id && <Check/>}
        </button>)}
        <div className="pet-option">
          <button aria-pressed={!!pet} onClick={()=>{if(clips.idle) chooseAvatar('pet'); else {setPick(false);setConfigurePet(true)}}}>
            {clips.idle?<span className="character"><PetVideo file={clips.idle} paused={paused}/></span>:<span className="pet-add"><Upload/></span>}
            <span>DSH Pet<small>{clips.idle?'本地动画':'导入本地素材'}</small></span>{pet && <Check/>}
          </button>
          {clips.idle && <button className="square" aria-label="配置 DSH Pet" onClick={()=>{setPick(false);setConfigurePet(true)}}><Settings2/></button>}
        </div>
      </div>}
      {shared && sharedTasks.length > 0 && <div className="pop group-pop">
        <div className="row"><strong>{shared.aggregate ? roles[shared.role!].title : shared.name} · {sharedTasks.length} 条轨迹</strong>
          <button className="square" aria-label="关闭任务列表" onClick={() => setExpanded('')}><X/></button></div>
        {sharedTasks.map(item => <button key={item.id} onClick={() => {focus(item.id); setExpanded('')}}>
          <i style={{background:signal(item)}}/><code>{item.id}</code>{last(item).title}
        </button>)}
      </div>}
    </div>
    <svg ref={drawing} className="drawing" viewBox={'0 0 '+width+' '+height} aria-label="任务网络，可拖动节点与画布"
      onPointerDown={event => start(event)} onPointerMove={move} onPointerUp={end} onPointerCancel={() => drag.current=null}
      onWheel={event => setZoom(value => limit(value+(event.deltaY < 0 ? .1 : -.1),.6,2))}>
      <defs>
        <radialGradient id="bloom">
          <stop stopColor="white" stopOpacity=".75"/><stop offset="1" stopColor="white" stopOpacity="0"/>
        </radialGradient>
        <mask id="halo"><circle r="110" fill="url(#bloom)"/></mask>
      </defs>
      <g key={width} transform={coords(pan)+coords(center)+' scale('+zoom+') '+coords([-center[0],-center[1]])}>

        {nodes.map(node => {
          const child = !system && !node.worker
          if (child && narrow) return null
          const parent = child ? position('role:'+node.role) : center
          const busy = node.members.some(active)
          const primary = node.members.includes(task)
          const running = node.members.some(member => last(member).status === 'running')
          const tone = node.role ? roles[node.role].tone : node.members.length ? signal(node.members[0]) : 'currentColor'
          return <Thread key={node.id} path={link(parent,position(node.id),child,system)}
            busy={busy} running={running} primary={primary || !!node.role && hoverRole === node.role} tone={tone} parcel={!!node.worker || system}/>
        })}
        {nodes.map(node => {
          const members = node.members.filter(active)
          const primary = node.members.includes(task)
          const busy = !!members.length
          const tone = node.role ? roles[node.role].tone : node.members.length ? signal(node.members[0]) : 'currentColor'
          const member = members[0]
          const running = members.some(item => last(item).status === 'running')
          const [px,py] = position(node.id)
          const size = narrow ? 84 : 80
          const longName = node.name.replace(/[^\x00-\xff]/g,'xx').length>14
          const label = longName ? Array.from(node.name).slice(0,6).join('')+'…' : node.name
          function choose() {
            if (members.length > 1) {setExpanded(node.id); setPick(false)}
            else if (member) focus(member.id)
          }
          return <g key={node.id} transform={coords([px,py])} style={{'--role':tone} as CSSProperties}
            className={'station'+(busy?' busy':'')+(primary?' chosen':'')+(running?' live':'')+(node.planned?' reserved':'')+(!system && !node.worker?' leaf':'')}>
            <g tabIndex={0} role="button" aria-label={node.name} className="station-target"
              onKeyDown={event => {if(event.key==='Enter' || event.key===' ') {event.preventDefault();open(node.id)}}}
              onPointerEnter={() => setHoverRole(node.role)} onPointerLeave={() => setHoverRole(undefined)}
              onFocus={() => setHoverRole(node.role)} onBlur={() => setHoverRole(undefined)}
              onPointerDown={event => start(event,node.id)}>
              <title>{node.name} · {node.worker && node.role ? toolsFor(node.role).length+' 个工具，点击展开岗位' : '点击查看能力'}，拖动调整位置</title>
              {node.worker && node.role ?
                <>
                  <circle r="110" className="worker-halo" transform="scale(.62)" mask="url(#halo)"/>
                  <rect x={-size/2} y={-size/2} width={size} height={size} fill="transparent"/>
                  <ellipse cy={size*.4} rx="24" ry="4" className="ground"/>
                  <g transform={coords([-size/2,-size/2])}>
                    <g className="paper-toy"><Crew role={node.role} size={size}/></g>
                  </g>
                  <g transform={coords([0,size*.43+15])} className={node.role === hoverRole ? "worker-tag show-count" : "worker-tag"}>
                    <rect x="-53" y="-14" width="106" height="28" rx="14"/>
                    <text y="6">{node.role === hoverRole ? toolsFor(node.role).length+' 个工具' : node.name.length>5 ? node.name.slice(0,4)+'…' : node.name}</text>
                    <path d="M39 -4l4 4-4 4"/>
                  </g>
                </> : !system ?
                <>
                  <rect className="tool-label" x="-78" y="-19" width="156" height="38" rx="10"/>
                  <g transform="translate(-65 -10)" className="tool-icon"><ToolMark id={node.id} size={20}/></g>
                  <text className="tool-name" x="-37" y="6" textLength={label.replace(/[^\x00-\xff]/g,'xx').length>9?88:undefined} lengthAdjust="spacingAndGlyphs">{label}</text>
                  <path className="chevron" d="M60 -4l4 4-4 4"/>
                  {busy && !node.adjacent && !narrow && <text className="activity-caption" y="40">
                    {members.length > 1 ? workload(members) : last(member).title}
                  </text>}
                </> :
                <>
                  <rect className="tool-label" x="-88" y="-24" width="176" height="48" rx="12"/>
                  <g transform="translate(-73 -11)" className="tool-icon">
                    <Icon id={stageIcons[node.stage!]} size={22}/>
                  </g>
                  <text className="tool-name" x="-41" y="6" textLength={label.length>10?98:undefined} lengthAdjust="spacingAndGlyphs">{label}</text>
                  <path className="chevron" d="M66 -5l5 5-5 5"/>
                </>}
            </g>
            {busy && !node.worker && <g className="job-tag" tabIndex={0} role="button" aria-label={(node.aggregate ? roles[node.role!].title : node.name)+' · '+members.length+' 条轨迹'}
              transform={coords([narrow && !system ? (px<center[0]?-49:49) : (px<center[0]?-45:45),narrow && !system ? -132 : system ? -25 : -22])}
              onPointerDown={event => {event.preventDefault();event.stopPropagation()}} onClick={choose}
              onKeyDown={event => {if(event.key==='Enter' || event.key===' ') {event.preventDefault();choose()}}}>
              <title>{members.map(item => item.id+' · '+last(item).title).join(' / ')}</title>
              <rect x="-36" y="-12" width="72" height="24" rx="12"/>
              <text y="5">{members.length > 1 ? members.length+' 任务' : (running?'CB-':last(member).status==='waiting'?'Ⅱ ':'! ')+member.number}</text>
            </g>}
          </g>
        })}
        <g transform={coords(center)} className="command-core" ref={bot}>
          {!!activeJobs.length && !paused && <g className="ripples"><circle r={radius*.81}/></g>}
          <g key={pet ? 'pet' : current.eventId+':'+spin} className={current.status+' core-pulse'}>
            <circle r={radius*.84} className="blast"/>
            <g className="turn">
              {pet ? <foreignObject x={-radius} y={-radius} width={radius*2} height={radius*2}>
                <PetVideo file={pet} paused={paused}/>
              </foreignObject> : <svg x={-radius} y={-radius} width={radius*2} height={radius*2} className={'character '+current.status}><character.render/></svg>}
            </g>
          </g>
          <g transform={coords([0,radius+21])} className="dispatch-status">
            <rect x={-statusWidth/2} y="-16" width={statusWidth} height="32" rx="16"/>
            {[14,19,24].map((offset,index) => <path key={offset} d={'M'+(offset-statusWidth/2)+' -5v10'}
              className={moving?'equalize':''} style={{animationDelay:-index*.32+'s'}}/>)}
            <text x="12" y="6" style={narrow && statusWidth > 116 ? {fontSize:14} : undefined}>{status}</text>
          </g>
          <circle r={radius*.87} className="focus-ring" role="button" tabIndex={0}
            aria-label="与调度角色互动" onClick={() => setSpin(value => value+1)}
            onPointerDown={event => {event.preventDefault();event.stopPropagation()}}
            onKeyDown={event => {if(event.key==='Enter' || event.key===' ') {event.preventDefault();setSpin(value => value+1)}}}/>
        </g>
      </g>
    </svg>
    {configurePet && <Modal title="DSH Pet 动画" close={()=>setConfigurePet(false)}>
      <PetSetup clips={clips} close={()=>setConfigurePet(false)} commit={next=>{
        setClips(next)
        chooseAvatar(next.idle?'pet':'grok')
        setConfigurePet(false)
      }}/>
    </Modal>}
    {!system && pageCount>1 && <div className="group-pages">
      <button aria-label="上一页分组" disabled={!page} onClick={()=>{setBank(page-1);fit()}}><ChevronLeft/></button>
      {focusedRole && focusedPage!==page ?
        <button className="find-job" title="返回当前任务所在分组" onClick={()=>{setBank(focusedPage);fit()}}>定位任务</button> :
        <>分组 {page+1} / {pageCount}</>}
      <button aria-label="下一页分组" disabled={page===pageCount-1} onClick={()=>{setBank(page+1);fit()}}><ChevronRight/></button>
    </div>}
    <div className="mapfoot">
      <div className="zoom">
        <button aria-label="缩小" onClick={() => setZoom(Math.max(.6,zoom-.1))}><Minus/></button>
        <button title="缩放至 100%" onClick={fit}>{Math.round(zoom*100)}%</button>
        <button aria-label="放大" onClick={() => setZoom(Math.min(2,zoom+.1))}><Plus/></button>
        <button aria-label="居中画布" onClick={fit}><Focus/></button>
        <button aria-label="重置节点布局" onClick={() => {fit(); setSaved({}); save('positions.v4',{})}}><RotateCcw/></button>
      </div>
      <div className="map-index">
        {system ? '07  /  运行阶段' : '01 调度　/　'+roleIds.length+' 分组　/　'+connectors.length+' 工具'}
      </div>
    </div>
  </section>
}
