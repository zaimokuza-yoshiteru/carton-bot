import { useEffect,useState } from 'react'
import { AlertTriangle, Copy, RefreshCw, Search, Trash2 } from 'lucide-react'
import { diagnostics,monitoring,type Diagnostics } from './monitor'
import { time } from './panels'

const bytes=(value:number)=>value<1024?value+' B':value<1048576?(value/1024).toFixed(1)+' KB':(value/1048576).toFixed(1)+' MB'
const levels:Record<string,string>={info:'信息',warn:'警告',error:'错误'}
export function Settings({traceId}:{traceId:string}) {
  const [data,setData]=useState<Diagnostics>()
  const [query,setQuery]=useState(traceId)
  const [level,setLevel]=useState('')
  const [confirm,setConfirm]=useState(false)
  const [issue,setIssue]=useState('')
  const [copied,setCopied]=useState(false)
  const [refresh,setRefresh]=useState(0)
  useEffect(()=>{
    let active=true
    let timer:number
    async function update() {
      try {
        const next=await diagnostics()
        if (active) {setData(next);setIssue('')}
      } catch { if(active) setIssue('读取日志失败，请检查本机服务是否运行。') }
      if(active && monitoring) timer=window.setTimeout(update,2500)
    }
    if (!confirm) update()
    return ()=>{active=false;window.clearTimeout(timer)}
  },[confirm,refresh])
  async function clear() {
    try {setData(await diagnostics(true));setConfirm(false);setIssue('')}
    catch {setIssue('清理失败，请检查日志目录权限和服务连接。')}
  }
  const rows=data?.rows.filter(row=>(!level||row.level===level) &&
    [row.traceId,row.taskId,row.source,row.code,row.op].join(' ').toLowerCase().includes(query.toLowerCase().trim()))??[]
  return <section className="diagnostic">
    <div className="row">
      <h3>{monitoring?'本机接入 · 只读':'演示与模拟'}</h3>
      <button className="refresh-log" onClick={()=>setRefresh(value=>value+1)}><RefreshCw/>刷新</button>
    </div>
    {issue && <p role="alert">{issue}</p>}
    {!monitoring && <p>当前仅记录网页诊断，最多 200 条。使用 <code>node local/server.mjs</code> 启动本机工作台，可接收采集事件并写入用户目录。</p>}
    {data && <>
      {monitoring && <div className="source-list">{data.sources.map(source=>{
        const seen=source.intervalSeconds?source.lastPoll:source.lastSeen
        const late=!!seen && !!source.intervalSeconds && Date.now()-seen>Math.max(15000,source.intervalSeconds*3000)
        const duration=source.intervalSeconds?source.pollMs:source.durationMs
        const latestLevel=source.intervalSeconds?source.pollLevel:source.level
        const status=late?'已超时':!seen?'待接入':latestLevel==='error'?'异常':latestLevel==='warn'?'警告':'已上报'
        return <div key={source.id} title={source.id}>
          <strong>{source.name}</strong><span className={late||status==='异常'||status==='警告'?'bad':''}>{status}</span>
          <small>{source.intervalSeconds?source.intervalSeconds+'s · '+source.polls+' 次轮询 · '+source.items+' 项':source.steps+' 个步骤'} · {source.errors} 错误</small>
          <small>{seen?time(seen):'尚无记录'}{duration!==undefined?' · '+duration+' ms':''}</small>
        </div>
      })}</div>}
      <div className="log-storage">
        <div><strong>诊断日志</strong><span>{bytes(data.bytes)}{data.limit?' / '+bytes(data.limit):''}</span>
          <p>{monitoring?'~/.carton-bot/logs/':data.directory}{monitoring && <button aria-label="复制日志目录" onClick={async()=>{
            try {await navigator.clipboard.writeText(data.directory);setCopied(true)} catch {setIssue('复制失败，日志位于用户主目录的 .carton-bot/logs 文件夹')}
          }}>{copied?'已复制':<Copy/>}</button>}</p>
        </div>
        <button className="clear-log" disabled={!data.bytes && !data.rows.length} onClick={()=>setConfirm(true)}><Trash2/>清理日志</button>
      </div>
      {confirm && <div className="clear-prompt">
        <AlertTriangle/><span>永久清空{monitoring?'本机全部轮转日志和待写入记录':'浏览器诊断记录'}？任务、注册表和设置会保留。</span>
        <button onClick={()=>setConfirm(false)}>取消</button><button onClick={clear}>确认清空</button>
      </div>}
      {data.error && <p role="alert">{data.error}</p>}
      <div className="log-controls">
        <label className="search"><Search/><input type="search" aria-label="筛选日志" placeholder="来源、错误码、任务编号或 traceId" value={query} onChange={event=>setQuery(event.target.value)}/></label>
        <select aria-label="日志级别" value={level} onChange={event=>setLevel(event.target.value)}>
          <option value="">所有级别</option>{Object.entries(levels).map(([key,name])=><option key={key} value={key}>{name}</option>)}
        </select>
      </div>
      <div className="log-stats">最近 {data.rows.length} 条 · 匹配 {rows.length} 条{monitoring?'　去重 '+data.duplicates+' · 拒收 '+data.rejected+' · 丢弃 '+data.dropped:''}</div>
      <div className="log-table">
        {!rows.length && <p>暂无匹配的日志</p>}
        {rows.map((row,index)=><div key={index}>
          <time title={new Date(row.time).toLocaleString()}>{time(row.time)}</time><span className={row.level}>{levels[row.level]}</span>
          <div><strong>{row.code}</strong><small>{[row.source,row.op,row.taskId,row.traceId].filter(Boolean).join(' · ')}</small>
            {row.polls!==undefined && <small>累计 {row.polls} 次轮询 · {row.items} 项 · {row.errors} 错误</small>}
          </div><code>{row.durationMs===undefined?'':row.durationMs+' ms'}</code>
        </div>)}
      </div>
    </>}
  </section>
}
