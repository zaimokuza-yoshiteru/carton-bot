import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mkdtempSync, readFileSync, writeFileSync, readdirSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { start,root } from '../local/server.mjs'
import { Journal } from '../local/journal.mjs'
import { parseRegistry,Monitor } from '../local/monitor.mjs'
import { createReporter } from '../integrations/client.mjs'

const registry=JSON.parse(readFileSync(join(root,'integrations/registry.json')))
const dir=()=>mkdtempSync(join(tmpdir(),'carton-test-'))
const row=(eventId,traceId='a',seq=1,status='running')=>({
  v:1,kind:'step',source:'teams_feed',op:'teams.teams_get_activity',eventId,traceId,seq,status,code:'READ_ACTIVITY'
})
const instance=()=>new Monitor(parseRegistry(registry),new Journal(dir()))

test('示例注册表可追加工具，拒绝重复操作和无效阶段',()=>{
  const tool=JSON.parse(readFileSync(join(root,'integrations/tool.example.json')))
  assert.equal(parseRegistry({...registry,tools:[...registry.tools,tool]}).operations.get('ci_build.start').stage,4)
  assert.throws(()=>parseRegistry({...registry,tools:[tool,tool]}))
  assert.throws(()=>parseRegistry({...registry,tools:[{...tool,actions:[['check','检查',7]]}]}))
})

test('轮询不创建任务或按次数落盘，告警可检索，拒绝额外字段',()=>{
  const app=instance()
  const now=Date.now()
  for(let index=0;index<3000;index++) app.accept({v:1,eventId:'p'+index,source:'teams_feed',kind:'poll',count:1,code:'OK',level:'info'},now+30000)
  assert.equal(app.journal.pending.length,0)
  assert.equal(app.snapshot(app.session,0),null)
  app.maintain(now+61000)
  assert.equal(app.journal.recent[0].polls,3000)
  app.accept({v:1,eventId:'alert',source:'teams_feed',kind:'log',code:'SLOW_FEED',level:'warn'})
  assert.equal(app.journal.recent[0].code,'SLOW_FEED')
  assert.throws(()=>app.accept({...row('bad'),body:'private'}),/UNSUPPORTED_FIELD/)
  assert.throws(()=>app.accept({...row('bad'),op:'teams.missing'}),/UNKNOWN_OPERATION/)
  assert.throws(()=>app.accept({...row('bad'),source:'unknown'}),/UNKNOWN_SOURCE/)
})

test('高频上报的去重窗口保持 2 万条，业务步骤不掩盖轮询失败',()=>{
  const app=instance()
  const poll=eventId=>({v:1,eventId,kind:'poll',level:'info',code:'OK',count:0,source:'teams_feed'})
  for(let i=0;i<40001;i++) app.accept(poll('k'+i))
  assert.equal(app.seen.size,20000)
  assert.equal(app.keyWindow.length,20000)
  assert(app.accept(poll('k20001')).duplicate)
  assert(!app.accept(poll('k20000')).duplicate)
  assert(!app.seen.has('teams_feed:k20001'))
  app.accept({...poll('failed'),code:'TIMEOUT',level:'error'})
  app.accept(row('step'))
  assert.equal(app.health.get('teams_feed').pollLevel,'error')
  app.accept(poll('recovered'))
  assert.equal(app.health.get('teams_feed').pollLevel,'info')
})

test('事件幂等，增量只含变化的任务，过期序号和关闭后的追加被拒绝',()=>{
  const app=instance()
  app.accept(row('one'))
  assert(app.accept(row('one')).duplicate)
  assert.throws(()=>app.accept(row('two')),/STALE_SEQUENCE/)
  app.accept(row('three','b'))
  const delta=app.snapshot(app.session,1)
  assert.equal(delta.tasks.length,1)
  assert.equal(delta.order.length,2)
  assert.equal(app.snapshot('old',2).tasks.length,2)
  app.accept(row('end','b',2,'completed'))
  assert.throws(()=>app.accept(row('resurrect','b',3)),/TRACE_CLOSED/)
  assert.equal(app.duplicates,1)
})

test('活动任务限流，旧轨迹超时，历史和单条轨迹均有界',()=>{
  const app=instance()
  for(let index=0;index<40;index++) app.accept(row('a'+index,'open'+index))
  assert.throws(()=>app.accept(row('overflow')),/ACTIVE_LIMIT/)
  app.maintain(Date.now()+31*60000)
  for(let index=0;index<500;index++) app.accept(row('z'+index,'t'+index,1,'completed'))
  assert.equal(app.tasks.size,40)
  for(let index=1;index<=80;index++) app.accept(row('x'+index,'latest',index))
  const task=app.tasks.get('latest')
  assert.equal(task.events.length,24)
  assert.equal(task.steps.length,24)
  assert(task.truncated)
  assert(task.events.every((event,index)=>event.index===index))
  assert.equal(app.journal.recent.length,250)
})

test('日志轮转、重启回读与清理仅影响本程序的五个文件',()=>{
  const home=dir()
  const journal=new Journal(home)
  const other=join(journal.directory,'other.jsonl')
  writeFileSync(other,'keep')
  for(let index=0;index<15;index++){
    journal.add({v:1,time:index,code:'OK',test:'a'.repeat(1100000)})
    journal.flush()
  }
  assert.equal(readdirSync(journal.directory).length,6)
  assert(journal.info().bytes<=journal.info().limit)
  const restored=new Journal(home)
  assert.equal(restored.recent[0].time,14)
  restored.add({code:'PENDING'})
  restored.clear()
  restored.flush()
  assert.deepEqual(readdirSync(journal.directory),['other.jsonl'])
  assert.equal(readFileSync(other,'utf8'),'keep')
})

test('本机 HTTP 接口、接入 SDK、跨站拒绝和清理确认',async()=>{
  const home=dir()
  const service=await start({home,port:0})
  const {url}=service
  const headers={'x-carton-client':'dashboard'}
  try {
    const reporter=createReporter('teams_feed',{port:new URL(url).port,home})
    assert.equal((await fetch(url+'/v1/events',{method:'POST'})).status,401)
    assert.equal((await fetch(url+'/api/state',{headers:{...headers,Origin:'https://example.com'}})).status,403)
    await reporter.poll(1,92)
    const result=await reporter.step('trace_1',1,'teams.teams_get_activity','running','MENTION')
    assert.equal(result.taskId,'CB-1')
    await reporter.log('error','TEST_ERROR',{traceId:'trace_1'})
    const state=await (await fetch(url+'/api/state',{headers})).json()
    assert.equal(state.tasks[0].traceId,'trace_1')
    assert.equal((await fetch(url+'/api/state?session='+state.session+'&since=1',{headers})).status,204)
    assert.equal((await fetch(url+'/api/diagnostics',{method:'DELETE',headers})).status,404)
    assert.equal((await fetch(url+'/api/diagnostics',{method:'DELETE',headers:{...headers,Origin:url,'x-carton-confirm':'clear-logs'}})).status,200)
    assert.equal(service.monitor.journal.recent.length,0)
    assert(existsSync(join(home,'ingest.token')))
    assert.equal(service.monitor.tasks.size,1)
  } finally {await service.close()}
})
