import { chromium } from 'playwright-core'
import { mkdtempSync,readFileSync,writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import assert from 'node:assert/strict'
import { root,start } from '../local/server.mjs'
import { createReporter } from '../integrations/client.mjs'

const home=mkdtempSync(join(tmpdir(),'carton-ui-'))
const registry=JSON.parse(readFileSync(join(root,'integrations/registry.json')))
registry.tools.push(JSON.parse(readFileSync(join(root,'integrations/tool.example.json'))))
const config=join(home,'registry.json')
writeFileSync(config,JSON.stringify(registry))
const service=await start({home,port:0,config})
const reporter=id=>createReporter(id,{home,port:new URL(service.url).port})
const browser=await chromium.launch({channel:'chrome',headless:true})
try {
  const page=await browser.newPage({viewport:{width:1440,height:1024}})
  page.setDefaultTimeout(6000)
  const errors=[]
  page.on('pageerror',error=>{console.log(error.message);errors.push(error.message)})
  page.on('console',message=>{if(message.type()==='error')console.log(message.text().slice(0,160))})
  const press=name=>page.getByRole('button',{name,exact:true}).first().click()
  const wait=ms=>page.waitForTimeout(ms)
  const shot=async name=>{
    await wait(240)
    if(process.env.CARTON_CAPTURE)await page.screenshot({path:join(root,'docs',name+'.png')})
  }
  await page.goto(service.url)
  await page.getByText('等待第一条轨迹',{exact:true}).waitFor()
  assert.equal(await page.locator('.tasklist button').count(),0)
  assert.equal(await page.getByRole('button',{name:'模拟任务'}).count(),0)
  await press('工具管理')
  await press('项目构建 · 已注册')
  await page.getByText('ci_build.start',{exact:true}).waitFor()
  await page.keyboard.press('Escape')
  const teams=reporter('teams_feed')
  const outlook=reporter('outlook_feed')
  const runner=reporter('tool_runner')
  await teams.poll(2,39)
  await outlook.poll(0,102)
  const sequence=service.monitor.version
  assert.equal(sequence,0)
  await teams.step('demo_flow_01',1,'teams.teams_get_activity','running','ACTIVITY_SEEN',24)
  await runner.step('demo_flow_01',2,'kibana.search','running','SAMPLE_LOOKUP',1640)
  await runner.log('warn','SLOW_QUERY',{traceId:'demo_flow_01',op:'kibana.search',durationMs:1640})
  await runner.step('demo_flow_02',1,'ci_build.start','running','BUILD_START',70)
  await runner.step('demo_flow_03',1,'bitbucket.confirm','waiting','REVIEW_NEEDED')
  await outlook.step('demo_flow_04',1,'outlook.outlook_search','running','SEARCH_MAIL',90)
  await page.locator('.track').nth(3).waitFor()
  await page.locator('.tasklist button').filter({hasText:'CB-1'}).click()
  await shot('pilot-live')
  await page.locator('.trace-id').click()
  await page.locator('.log-table').getByText('SLOW_QUERY').waitFor()
  assert.equal(await page.locator('.log-table>div').count(),3)
  await page.getByLabel('筛选日志').fill('')
  await page.getByLabel('筛选日志').blur()
  await shot('pilot-settings')
  await page.getByLabel('日志级别').selectOption('warn')
  assert.equal(await page.locator('.log-table>div').count(),1)
  await press('清理日志')
  await press('取消')
  assert(service.monitor.journal.recent.length>0)
  await press('清理日志')
  await press('确认清空')
  await page.getByText('暂无匹配的日志').waitFor()
  assert.equal(service.monitor.journal.recent.length,0)
  await page.keyboard.press('Escape')
  assert.equal(await page.locator('.tasklist button').count(),4)
  await page.locator('.tasklist button').filter({hasText:'CB-3'}).click()
  await page.locator('.readonly-note').waitFor()
  assert.equal(await page.locator('.confirmation').count(),0)
  await runner.step('demo_flow_03',2,'bitbucket.verify','completed','REVIEW_OK')
  await page.locator('.detail .trace.completed').waitFor()
  await page.reload()
  await page.locator('.track').nth(2).waitFor()
  const stamp=Date.now()
  for(let index=1;index<=76;index++) {
    for(let seq=1;seq<=24;seq++) {
      service.monitor.accept({v:1,eventId:'batch_'+index+'_'+seq,source:'tool_runner',kind:'step',op:'kibana.search',
        traceId:'load_'+index,seq,status:index<40 && seq===24?'completed':'running',code:'UI_LOAD'},stamp)
    }
  }
  await page.waitForFunction(()=>document.querySelectorAll('.tasklist button').length===80)
  await page.getByRole('button',{name:/实时事件/}).click()
  assert.equal(await page.locator('.logs button').count(),100)
  const clickTime=Date.now()
  await press('设置')
  await page.locator('.log-table').waitFor()
  console.log('80 tasks, 100 visible events, settings ready in '+(Date.now()-clickTime)+'ms')
  await page.keyboard.press('Escape')
  await page.goto(pathToFileURL(join(root,'dist','demo.html')).href)
  await page.locator('.drawing').waitFor()
  await page.locator('.sky-mode').click()
  const field=page.locator('.paper-field')
  const canvas=await field.boundingBox()
  const box={x:canvas.width*.5,y:canvas.height*.145}
  const density=()=>field.evaluate((el,point)=>{
    const ratio=el.width/el.clientWidth
    const pixels=el.getContext('2d').getImageData((point.x-34)*ratio,(point.y-44)*ratio,68*ratio,72*ratio).data
    let marked=0, bright=0
    for(let i=3;i<pixels.length;i+=4) {
      if(pixels[i]>14) marked++
      if(pixels[i]>180) bright++
    }
    return {density:4*marked/pixels.length,bright}
  },box)
  const rest=await density()
  assert(rest.density>.015 && rest.density<.25,'Resting mesh must have visible lines and a transparent interior')
  await page.mouse.move(canvas.x+box.x,canvas.y+box.y)
  await wait(710)
  const peek=await density()
  assert(peek.bright>1 && peek.density<.32,'Peeking eyes must appear without a filled shape')
  await shot('pilot-mono')
  if(process.env.CARTON_DETAIL) {
    const capture=async name=>page.screenshot({path:join(root,'build',name+'.png'),
      clip:{x:canvas.x+box.x-98,y:canvas.y+box.y-85,width:196,height:170}})
    await capture('peek-ink')
    await page.mouse.move(4,4)
    await wait(400)
    await capture('rest-ink')
    await page.locator('.sky-mode').click()
    await wait(350)
    await capture('rest-light')
    await page.mouse.move(canvas.x+box.x,canvas.y+box.y)
    await wait(650)
    await capture('peek-light')
  }
  await press('设置')
  await page.locator('.log-table').waitFor()
  assert.match(await page.locator('.log-storage').textContent(),/浏览器/)
  await page.keyboard.press('Escape')
  await press('退出演示')
  for (const width of [320,360,390,620,740,750,810,820,900,945,1024,1140,1230,1440]){
    await page.setViewportSize({width,height:820})
    await wait(100)
    const diff=await page.evaluate(()=>document.body.scrollWidth-innerWidth)
    assert(diff<=0,'overflow width '+width+' by '+diff)
  }
  assert.deepEqual(errors,[])
  console.log('Browser pilot, particle mesh, custom tools, trace, read-only, clear, reconnect, static preview and responsive checks passed')
}finally{
  await browser.close()
  await service.close()
}
