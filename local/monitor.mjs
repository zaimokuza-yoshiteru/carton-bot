import { randomUUID } from 'node:crypto'

const roleIds = new Set(['inbox','insight','library','engineering','observe','platform','batch','release','quality','data'])
const validId = /^[a-z][a-z0-9_-]{0,47}$/
const opaque = /^[a-zA-Z0-9_-]{1,64}$/
const codePattern = /^[A-Z][A-Z0-9_]{0,47}$/
const statuses = new Set(['running','waiting','completed','failed','blocked','rejected'])
const levels = new Set(['info','warn','error'])
const maxActive = 40
const maxDone = 40
const maxSteps = 24
const maxKeys = 20000
const maxAge = 30*60*1000
const isOpen = status=>status==='running' || status==='waiting'
const last = task=>task.events.at(-1)
const short = text=>typeof text==='string' && text.trim() && text.length<=64
const matches = (pattern,text)=>typeof text==='string' && pattern.test(text)
const integer = value=>Number.isSafeInteger(value) && value>=0 && value<=2147483647

export function parseRegistry(data) {
  if (data?.v!==1 || !Array.isArray(data.sources) || !Array.isArray(data.tools)) throw Error('需要 v1 注册表、sources 和 tools')
  const sources = new Map()
  const operations = new Map()
  const ids = new Set()
  const toolNames=new Set()
  for (const source of data.sources) {
    if (!matches(validId,source.id) || sources.has(source.id) || source.id==='system' || !short(source.name) ||
      (source.intervalSeconds!==undefined && (!integer(source.intervalSeconds) || source.intervalSeconds<1))) throw Error('采集器或来源声明无效 '+source.id)
    sources.set(source.id,{id:source.id,name:source.name,intervalSeconds:source.intervalSeconds})
  }
  const tools = data.tools.map(tool=>{
    if (!matches(validId,tool.id) || /^(bot$|stage[0-6]$|local_)/.test(tool.id) || ids.has(tool.id) ||
      !short(tool.name) || !roleIds.has(tool.role) || !Array.isArray(tool.actions) || !tool.actions.length ||
      (tool.group!==undefined && !short(tool.group))) throw Error('工具声明无效 '+tool.id)
    const key=tool.role+'/'+tool.name.trim().toLowerCase()
    if (toolNames.has(key) || (tool.group && !tool.group.split('/').every(short))) throw Error('组内工具名称重复或工具包路径无效 '+tool.id)
    toolNames.add(key)
    ids.add(tool.id)
    const actions = tool.actions.map(action=>{
      if (!Array.isArray(action) || action.length!==3) throw Error('操作必须使用 [id, name, stage] '+tool.id)
      const [id,name,stage] = action
      const op = tool.id+'.'+id
      if (!matches(validId,id) || !short(name) || !integer(stage) || stage>6 || operations.has(op)) throw Error('操作声明无效 '+op)
      operations.set(op,{nodeId:tool.id,name,stage,tool:tool.name})
      return [id,name,stage]
    })
    return {id:tool.id,name:tool.name,role:tool.role,group:tool.group,actions}
  })
  return {sources,operations,tools}
}

export class InputError extends Error {
  constructor(code,status=400) { super(code); this.status=status }
}

const fields = {
  poll:new Set(['count','level']),
  log:new Set(['level','op','traceId']),
  step:new Set(['op','traceId','seq','status'])
}
const common = new Set(['source','v','kind','eventId','code','durationMs'])

export class Monitor {
  session=randomUUID()
  version=0
  number=0
  tasks=new Map()
  seen=new Set()
  keyWindow=[]
  keyIndex=0
  health=new Map()
  rejected=0
  duplicates=0
  lastReject=0
  lastSummary=Date.now()

  constructor(registry,journal) {
    this.registry=registry
    this.journal=journal
    for (const [id,source] of registry.sources) {
      this.health.set(id,{...source,polls:0,items:0,errors:0,lastSeen:0,lastPoll:0,steps:0})
    }
  }

  system(code,level='info',extra={}) {
    this.journal.add({v:1,kind:'log',source:'system',level,time:Date.now(),code,...extra})
  }

  reject(code,now=Date.now()) {
    this.rejected++
    if (now-this.lastReject>=5000) {
      this.system(code,'warn')
      this.lastReject=now
    }
  }

  accept(event,now=Date.now()) {
    if (event?.v!==1 || typeof event.kind!=='string' || !Object.hasOwn(fields,event.kind)) throw new InputError('INVALID_ENVELOPE')
    const {kind,source,eventId,code,durationMs,op,traceId,seq,status}=event
    if (Object.keys(event).some(key=>!common.has(key) && !fields[kind].has(key))) throw new InputError('UNSUPPORTED_FIELD')
    const health=this.health.get(source)
    if (!health) throw new InputError('UNKNOWN_SOURCE')
    if (!matches(opaque,eventId) || !matches(codePattern,code) || (durationMs!==undefined && !integer(durationMs))) throw new InputError('INVALID_METADATA')
    if (kind!=='step' && !levels.has(event.level)) throw new InputError('INVALID_LEVEL')
    if (kind==='poll' && !integer(event.count)) throw new InputError('INVALID_COUNT')
    if ((traceId!==undefined || kind==='step') && !matches(opaque,traceId)) throw new InputError('INVALID_TRACE')
    const operation=this.registry.operations.get(op)
    if ((op!==undefined || kind==='step') && !operation) throw new InputError('UNKNOWN_OPERATION')
    if (kind==='step' && (!statuses.has(status) || !integer(seq) || !seq)) throw new InputError('INVALID_STEP')
    const key=source+':'+eventId
    if (this.seen.has(key)) { this.duplicates++; return {duplicate:true} }
    const level=kind==='step' ? (status==='failed' || status==='blocked' ? 'error' : 'info') : event.level
    const row={...event,time:now,level}
    if (kind==='step') {
      const task=this.updateTask(row,operation)
      row.taskId=task.id
      health.steps++
    }
    if (kind==='poll') {
      health.lastPoll=now
      health.pollMs=durationMs
      health.pollLevel=level
      health.polls++
      health.items+=event.count
    }
    health.lastSeen=now
    health.code=code
    health.durationMs=durationMs
    health.level=level
    if (level==='error') health.errors++
    if (kind!=='poll' || level!=='info') this.journal.add(row)
    // A fixed ring keeps evictions constant-time after a day of polling.
    if (this.keyWindow.length===maxKeys) this.seen.delete(this.keyWindow[this.keyIndex])
    this.keyWindow[this.keyIndex]=key
    this.keyIndex=(this.keyIndex+1)%maxKeys
    this.seen.add(key)
    return {duplicate:false,taskId:row.taskId}
  }

  updateTask(row,operation) {
    const {traceId,seq,status,op,time,code,durationMs,source}=row
    let task=this.tasks.get(traceId)
    if (task && seq<=last(task).sequence) throw new InputError('STALE_SEQUENCE',409)
    if (task && !isOpen(last(task).status)) throw new InputError('TRACE_CLOSED',409)
    if (!task) {
      if (isOpen(status) && [...this.tasks.values()].filter(item=>isOpen(last(item).status)).length>=maxActive) throw new InputError('ACTIVE_LIMIT',429)
      const number=++this.number
      task={id:'CB-'+number,number,traceId,scenario:'external',name:operation.tool+' · '+operation.name,result:'',steps:[],events:[]}
    }
    task.steps.push({stage:operation.stage,op,title:operation.name,summary:code})
    task.events.push({
      version:1,eventId:source+':'+row.eventId,sequence:seq,taskId:task.id,timestamp:time,
      nodeId:operation.nodeId,index:task.events.length,op,status,type:'external.'+status,
      title:operation.name,summary:[code,source,durationMs===undefined?'':durationMs+' ms'].filter(Boolean).join(' · ')
    })
    if (task.events.length>maxSteps) {
      task.steps.shift()
      task.events.shift()
      task.events.forEach((item,index)=>item.index=index)
      task.truncated=true
    }
    task.revision=++this.version
    this.tasks.delete(traceId)
    this.tasks.set(traceId,task)
    this.trim()
    return task
  }

  trim() {
    let done=0
    for (const [id,task] of [...this.tasks].reverse()) {
      if (!isOpen(last(task).status) && ++done>maxDone) this.tasks.delete(id)
    }
  }

  maintain(now=Date.now()) {
    if (now-this.lastSummary<60000) return
    this.lastSummary=now
    for (const health of this.health.values()) {
      if (health.lastPoll && now-health.lastPoll<=61000) this.system('POLL_SUMMARY','info',{
        source:health.id,polls:health.polls,items:health.items,errors:health.errors
      })
    }
    for (const task of this.tasks.values()) {
      const event=last(task)
      if (isOpen(event.status) && now-event.timestamp>maxAge) {
        event.status='blocked'
        event.summary='TRACE_EXPIRED · 30 分钟未更新'
        event.title='轨迹超时'
        task.revision=++this.version
        this.system('TRACE_EXPIRED','warn',{traceId:task.traceId,taskId:task.id})
      }
    }
    this.trim()
  }

  snapshot(session,since) {
    const after=session===this.session && Number.isSafeInteger(since) && since<=this.version ? since : -1
    if (after===this.version) return null
    const tasks=[...this.tasks.values()].reverse()
    return {session:this.session,version:this.version,order:tasks.map(task=>task.id),tasks:tasks.filter(task=>task.revision>after)}
  }

  diagnostics() {
    return {...this.journal.info(),sources:[...this.health.values()],rejected:this.rejected,duplicates:this.duplicates}
  }
}
