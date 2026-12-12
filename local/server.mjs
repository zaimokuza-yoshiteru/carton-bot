import { createServer } from 'node:http'
import { randomBytes } from 'node:crypto'
import { homedir } from 'node:os'
import { join,resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { existsSync, lstatSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { Journal } from './journal.mjs'
import { InputError, Monitor, parseRegistry } from './monitor.mjs'

export const root=fileURLToPath(new URL('../',import.meta.url))
const defaults=join(root,'integrations','registry.json')

function secret(home) {
  const path=join(home,'ingest.token')
  if (!existsSync(path)) writeFileSync(path,randomBytes(32).toString('hex'),{mode:0o600,flag:'wx'})
  if (!lstatSync(path).isFile()) throw Error('接入令牌必须是普通文件')
  const value=readFileSync(path,'utf8').trim()
  if (!/^[a-f0-9]{64}$/.test(value)) throw Error('接入令牌格式错误')
  return value
}

async function body(request) {
  if (request.headers['content-type']?.split(';')[0]!=='application/json') throw new InputError('JSON_REQUIRED',415)
  const chunks=[]
  let length=0
  for await (const chunk of request) {
    length+=chunk.length
    if (length>8192) throw new InputError('PAYLOAD_TOO_LARGE',413)
    chunks.push(chunk)
  }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')) }
  catch { throw new InputError('INVALID_JSON') }
}

export async function start({home=join(homedir(),'.carton-bot'),port=4397,config=defaults}={}) {
  const registry=parseRegistry(JSON.parse(readFileSync(config,'utf8').replace(/^\uFEFF/,'')))
  const html=readFileSync(join(root,'dist','index.html'),'utf8')
  const live=html.replace('<head>','<head><meta name="carton-monitor" content="1">')
  mkdirSync(home,{recursive:true,mode:0o700})
  const token=secret(home)
  const journal=new Journal(home)
  const monitor=new Monitor(registry,journal)
  let host
  const server=createServer({requestTimeout:10000,headersTimeout:8000},async(request,response)=>{
    const send=(status,data,type='application/json')=>{
      response.writeHead(status,{'Content-Type':type+'; charset=utf-8','Cache-Control':'no-store',
        'X-Content-Type-Options':'nosniff','X-Frame-Options':'DENY','Referrer-Policy':'no-referrer',
        'Content-Security-Policy':"default-src 'none'; img-src data:; script-src 'unsafe-inline'; style-src 'unsafe-inline'; font-src data:; media-src blob:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'"})
      response.end(type==='text/html'?data:JSON.stringify(data))
    }
    try {
      if (request.headers.host!==host || (request.headers.origin && request.headers.origin!=='http://'+host)) return send(403,{code:'LOCAL_ONLY'})
      const url=new URL(request.url,'http://'+host)
      const path=url.pathname
      if (request.method==='GET' && path==='/') return send(200,live,'text/html')
      if (request.method==='GET' && (path==='/demo.html' || path==='/index.html')) return send(200,html,'text/html')
      if (path==='/v1/events' && request.method==='POST') {
        if (request.headers.authorization!=='Bearer '+token) throw new InputError('INVALID_TOKEN',401)
        const event=await body(request)
        return send(200,monitor.accept(event))
      }
      if (request.headers['x-carton-client']!=='dashboard') return send(404,{code:'NOT_FOUND'})
      if (request.method==='GET') {
        if (path==='/api/catalog') return send(200,{tools:registry.tools})
        if (path==='/api/state') {
          const snapshot=monitor.snapshot(url.searchParams.get('session'),Number(url.searchParams.get('since')))
          return snapshot ? send(200,snapshot) : send(204)
        }
        if (path==='/api/diagnostics') return send(200,monitor.diagnostics())
      }
      if (request.method==='POST' && request.headers.origin==='http://'+host &&
        /^\/api\/issue\/(WEB_ERROR|ASYNC_ERROR|STORAGE_ERROR|REGISTRY_RESET)$/.test(path)) {
        monitor.system(path.split('/').at(-1),'error')
        return send(204)
      }
      if (path==='/api/diagnostics' && request.method==='DELETE' && request.headers.origin==='http://'+host &&
        request.headers['x-carton-confirm']==='clear-logs') {
        journal.clear()
        return send(200,monitor.diagnostics())
      }
      return send(404,{code:'NOT_FOUND'})
    } catch(error) {
      const code=error instanceof InputError?error.message:'INTERNAL_ERROR'
      monitor.reject(code)
      return send(error instanceof InputError?error.status:500,{code})
    }
  })
  server.maxConnections=128
  await new Promise((resolveListen,reject)=>{
    server.once('error',reject)
    server.listen(port,'127.0.0.1',resolveListen)
  })
  host='127.0.0.1:'+server.address().port
  monitor.system('MONITOR_STARTED')
  const timer=setInterval(()=>{monitor.maintain();journal.flush()},1000)
  const close=()=>new Promise(resolveClose=>{
    clearInterval(timer)
    server.close(()=>{journal.flush();resolveClose()})
  })
  return {url:'http://'+host,monitor,close}
}

if (process.argv[1] && resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
  const config=process.env.CARTON_REGISTRY ? resolve(process.env.CARTON_REGISTRY) : defaults
  try {
    const app=await start({config})
    console.log('Carton Bot · 本机只读监控  '+app.url+'/')
    console.log('注册表  '+config)
    console.log('日志  '+app.monitor.journal.directory)
    process.once('SIGINT',app.close)
    process.once('SIGTERM',app.close)
  } catch(error) {
    console.error(error.code==='EADDRINUSE'?'端口 4397 被占用，请检查是否已运行 Carton Bot。':error instanceof SyntaxError?'注册表 JSON 格式错误':error.message)
    process.exitCode=1
  }
}
