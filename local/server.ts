import { createServer, type IncomingMessage } from 'node:http'
import { randomBytes } from 'node:crypto'
import { join } from 'node:path'
import { existsSync, lstatSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { Journal } from './journal'
import { History, historyQuery, type HistoryProvider } from './history'
import { Ledger } from './ledger'
import { InputError, Monitor } from './monitor'
import { defaultHome, loadRegistry, root, type RegistryOptions } from './registry'

export { root }

export interface Extension {
  demo?: boolean
  registry: unknown
  teamRegistry?: unknown
  history?: HistoryProvider
  errorCatalog?: unknown
  attach?(monitor: Monitor): void
  trigger?(input: unknown): unknown
  handle(path: string, input: unknown, monitor: Monitor, language: 'zh' | 'en'): Promise<unknown>
  close?(): void | Promise<void>
}

function secret(home: string, file = 'ingest.token') {
  const path = join(home, file)
  if (!existsSync(path)) writeFileSync(path, randomBytes(32).toString('hex'), { mode: 0o600, flag: 'wx' })
  const stat = lstatSync(path)
  if (!stat.isFile() || stat.nlink !== 1) throw Error('接入令牌必须是普通文件')
  const value = readFileSync(path, 'utf8').trim()
  if (!/^[a-f0-9]{64}$/.test(value)) throw Error('接入令牌格式错误')
  return value
}

async function body(request: IncomingMessage): Promise<unknown> {
  if (request.headers['content-type']?.split(';')[0] !== 'application/json')
    throw new InputError('JSON_REQUIRED', 415)
  const chunks: Buffer[] = []
  let length = 0
  for await (const chunk of request) {
    length += chunk.length
    if (length > 8192) throw new InputError('PAYLOAD_TOO_LARGE', 413)
    chunks.push(chunk)
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'))
  } catch {
    throw new InputError('INVALID_JSON')
  }
}

export async function start({
  home = defaultHome,
  port = 4397,
  extension,
  ...options
}: RegistryOptions & { port?: number; extension?: Extension } = {}) {
  const { registry, template, registryOrigin } = loadRegistry(
    { home, ...options },
    extension?.registry,
    extension?.teamRegistry
  )
  const html = readFileSync(join(root, 'dist', 'index.html'), 'utf8')
  const assistant = extension ? '<meta name="carton-assistant" content="1">' : ''
  const demo = extension?.demo ? '<meta name="carton-demo" content="1">' : ''
  const live = html.replace('<head>', '<head><meta name="carton-monitor" content="1">' + assistant + demo)
  mkdirSync(home, { recursive: true, mode: 0o700 })
  const token = secret(home)
  const triggerToken = extension?.trigger ? secret(home, 'trigger.token') : undefined
  if (triggerToken === token) throw Error('触发与事件上报需要不同的令牌')
  // A separate per-launch capability. Never include it in HTML, API responses or logs.
  const access = extension ? randomBytes(32).toString('hex') : undefined
  const journal = new Journal(home)
  const ledger = new Ledger(join(home, 'usage.sqlite'))
  let history: History | undefined
  try {
    history = new History(join(home, 'history.sqlite'), ledger, registry)
  } catch {
    // History is optional. Keep the dashboard, event ingestion and execution available.
  }
  const monitor = new Monitor(
    registry,
    journal,
    { template, registryOrigin, demo: extension?.demo },
    ledger,
    history
  )
  if (!history) monitor.system('HISTORY_UNAVAILABLE', 'warn')
  const imports = new AbortController()
  let host: string
  let closing: Promise<void> | undefined
  const server = createServer({ requestTimeout: 10000, headersTimeout: 8000 }, async (request, response) => {
    const send = (status: number, data?: unknown, type = 'application/json') => {
      const text = type === 'text/html' ? data : JSON.stringify(data)
      if (closing) response.setHeader('Connection', 'close')
      response.writeHead(status, {
        'Content-Type': type + '; charset=utf-8',
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
        'X-Frame-Options': 'DENY',
        'Referrer-Policy': 'no-referrer',
        'Content-Security-Policy':
          "default-src 'none'; img-src data:; script-src 'unsafe-inline'; style-src 'unsafe-inline'; font-src data:; media-src blob:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'"
      })
      response.end(text)
    }
    try {
      const origin = 'http://' + host
      if (request.headers.host !== host || (request.headers.origin && request.headers.origin !== origin))
        return send(403, { code: 'LOCAL_ONLY' })
      const url = new URL(request.url!, origin)
      const path = url.pathname
      if (request.method === 'GET' && path === '/') return send(200, live, 'text/html')
      if (request.method === 'GET' && (path === '/demo.html' || path === '/index.html'))
        return send(200, html, 'text/html')
      if (path === '/v1/events' && request.method === 'POST') {
        if (request.headers.authorization !== 'Bearer ' + token) throw new InputError('INVALID_TOKEN', 401)
        return send(200, monitor.accept(await body(request)))
      }
      if (extension?.trigger && path === '/v1/triggers' && request.method === 'POST') {
        if (request.headers.origin !== undefined || request.headers['sec-fetch-site'] !== undefined)
          throw new InputError('LOCAL_ONLY', 403)
        if (request.headers.authorization !== 'Bearer ' + triggerToken)
          throw new InputError('INVALID_TOKEN', 401)
        const input = await body(request)
        if (closing) throw new InputError('SERVICE_CLOSING', 503)
        return send(200, await extension.trigger(input))
      }
      if (request.headers['x-carton-client'] !== 'dashboard') return send(404, { code: 'NOT_FOUND' })
      if (request.method === 'GET') {
        if (path === '/api/catalog')
          return send(200, {
            tools: registry.tools,
            template,
            registryOrigin,
            errorCatalog: extension?.errorCatalog
          })
        if (path === '/api/history') {
          const query = historyQuery(url.searchParams)
          if (!history) throw new InputError('HISTORY_UNAVAILABLE', 503)
          try {
            return send(200, history.list(query))
          } catch {
            throw new InputError('HISTORY_UNAVAILABLE', 503)
          }
        }
        if (path === '/api/state') {
          const snapshot = monitor.snapshot(
            url.searchParams.get('session'),
            Number(url.searchParams.get('since'))
          )
          return snapshot ? send(200, snapshot) : send(204)
        }
        if (path === '/api/usage') {
          if (url.searchParams.getAll('date').length > 1) throw new InputError('INVALID_DATE')
          return send(200, monitor.daily(url.searchParams.get('date') ?? undefined))
        }
        if (path === '/api/diagnostics') return send(200, monitor.diagnostics())
      }
      if (extension && request.method === 'POST' && path.startsWith('/api/assistant/')) {
        if (request.headers.origin !== origin) throw new InputError('LOCAL_ONLY', 403)
        if (request.headers.authorization !== 'Bearer ' + access) throw new InputError('INVALID_TOKEN', 401)
        const input = await body(request)
        if (closing) throw new InputError('SERVICE_CLOSING', 503)
        const language = /^en(?:[-,;]|$)/i.test(request.headers['accept-language'] ?? '') ? 'en' : 'zh'
        return send(200, await extension.handle(path, input, monitor, language))
      }
      if (
        request.method === 'POST' &&
        request.headers.origin === origin &&
        /^\/api\/issue\/(WEB_ERROR|ASYNC_ERROR|STORAGE_ERROR|REGISTRY_RESET)$/.test(path)
      ) {
        monitor.system(path.split('/').at(-1)!, 'error')
        return send(204)
      }
      if (
        path === '/api/diagnostics' &&
        request.method === 'DELETE' &&
        request.headers.origin === origin &&
        request.headers['x-carton-confirm'] === 'clear-logs'
      ) {
        journal.clear()
        return send(200, monitor.diagnostics())
      }
      return send(404, { code: 'NOT_FOUND' })
    } catch (error) {
      const expected = error instanceof InputError && /^[A-Z][A-Z0-9_]{0,47}$/.test(error.message)
      const code = expected ? error.message : 'INTERNAL_ERROR'
      monitor.reject(code)
      return send(expected ? error.status : 500, { code })
    }
  })
  server.maxConnections = 128
  try {
    await new Promise<void>((resolveListen, reject) => {
      server.once('error', reject)
      server.listen(port, '127.0.0.1', resolveListen)
    })
  } catch (error) {
    history?.close()
    ledger.close()
    throw error
  }
  const address = server.address()
  if (!address || typeof address === 'string') throw Error('无法监听本机端口')
  host = '127.0.0.1:' + address.port
  const url = 'http://' + host
  const launchUrl = url + '/' + (access ? '#access=' + access : '')
  monitor.system('MONITOR_STARTED')
  const timer = setInterval(() => {
    monitor.maintain()
    journal.flush()
  }, 1000)
  const close = () =>
    (closing ??= (async () => {
      clearInterval(timer)
      imports.abort()
      // Stop accepting work, then interrupt workflows that may be keeping an HTTP request open.
      const drained = new Promise<void>((done) => server.close(() => done()))
      try {
        await extension?.close?.()
      } finally {
        await drained
        history?.close()
        ledger.close()
        journal.flush()
      }
    })())
  try {
    extension?.attach?.(monitor)
    if (extension?.history) void history?.load(extension.history, monitor, imports.signal)
  } catch (error) {
    await close()
    throw error
  }
  return { url, launchUrl, monitor, close }
}

if (require.main === module) {
  start()
    .then((app) => {
      console.log('Carton Bot · 本机只读监控  ' + app.url + '/')
      console.log('注册表  ' + app.monitor.options.registryOrigin)
      console.log('日志  ' + app.monitor.journal.directory)
      process.once('SIGINT', app.close)
      process.once('SIGTERM', app.close)
    })
    .catch((error: unknown) => {
      console.error(
        error instanceof Error && 'code' in error && error.code === 'EADDRINUSE'
          ? '端口 4397 被占用，请检查是否已运行 Carton Bot。'
          : error instanceof SyntaxError
            ? '注册表 JSON 格式错误'
            : error instanceof Error
              ? error.message
              : '本机监控启动失败'
      )
      process.exitCode = 1
    })
}
