import { registerObservers } from './core/catalog'
import type { Bridge, State, Task } from './core/runtime'

export const monitoring = !!document.querySelector('meta[name="carton-monitor"]')
export let groupKey = 'groups.v1'
export const hasAssistant = !!document.querySelector('meta[name="carton-assistant"]')
export let templateEnabled = !monitoring
type Source = {
  id: string
  name: string
  intervalSeconds?: number
  lastPoll: number
  lastSeen: number
  steps: number
  polls: number
  items: number
  errors: number
  code?: string
  level?: string
  durationMs?: number
  pollMs?: number
  pollLevel?: string
}
type LogRow = {
  time: number
  kind: string
  source: string
  level: string
  code: string
  taskId?: string
  op?: string
  durationMs?: number
  traceId?: string
  polls?: number
  items?: number
  errors?: number
}
export type Diagnostics = {
  template?: boolean
  registryOrigin?: string
  startedAt?: number
  directory: string
  bytes: number
  limit: number
  error: string
  dropped: number
  rows: LogRow[]
  sources: Source[]
  rejected: number
  duplicates: number
}
const storageKey = 'carton.diagnostics.v1'
let memory: LogRow[] = []
let storageIssue = ''
try {
  const stored = JSON.parse(localStorage.getItem(storageKey) ?? '[]')
  if (Array.isArray(stored))
    memory = stored.filter((item) => item && typeof item.code === 'string').slice(0, 200)
} catch {
  storageIssue = '浏览器日志读取失败'
}

async function api(path: string, method = 'GET') {
  const response = await fetch('/api/' + path, {
    method,
    headers: {
      'X-Carton-Client': 'dashboard',
      ...(method === 'DELETE' ? { 'X-Carton-Confirm': 'clear-logs' } : {})
    },
    signal: AbortSignal.timeout(5000)
  })
  if (!response.ok) throw Error('HTTP ' + response.status)
  return response.status === 204 ? null : response.json()
}

export function note(code: string, level = 'info', taskId?: string) {
  if (monitoring) {
    if (level === 'error') api('issue/' + code, 'POST').catch(() => {})
    return
  }
  memory.unshift({ source: 'web', level, kind: 'log', time: Date.now(), code, taskId })
  memory.length = Math.min(200, memory.length)
  try {
    localStorage.setItem(storageKey, JSON.stringify(memory))
  } catch {
    storageIssue = '仅当前页面可见，浏览器日志写入失败'
  }
}

window.addEventListener('error', () => note('WEB_ERROR', 'error'))
window.addEventListener('unhandledrejection', () => note('ASYNC_ERROR', 'error'))
window.addEventListener('storage-failed', () => note('STORAGE_ERROR', 'error'))

export async function diagnostics(clear = false): Promise<Diagnostics> {
  if (monitoring) return api('diagnostics', clear ? 'DELETE' : 'GET')
  if (clear) {
    localStorage.removeItem(storageKey)
    memory = []
    storageIssue = ''
  }
  return {
    directory: '浏览器本地存储',
    bytes: new Blob([JSON.stringify(memory)]).size,
    limit: 0,
    rows: [...memory],
    sources: [],
    rejected: 0,
    duplicates: 0,
    error: storageIssue,
    dropped: 0
  }
}

export const idle: Task = {
  id: '',
  scenario: 'external',
  number: 0,
  name: '等待接入',
  result: '',
  confirmation: undefined,
  steps: [{ op: 'bot.result', stage: 0, title: '等待接入', summary: '' }],
  events: [
    {
      version: 1,
      eventId: 'idle',
      sequence: 0,
      taskId: '',
      timestamp: 0,
      nodeId: 'bot',
      index: 0,
      op: 'bot.result',
      status: 'completed',
      type: 'idle',
      title: '等待接入',
      summary: ''
    }
  ]
}

export function monitorBridge(): Bridge {
  let state: State = { version: 1, next: 1, paused: false, tasks: [] }
  let session = ''
  let since = -1
  let connected = true
  const listeners = new Set<(state: State) => void>()
  async function refresh() {
    try {
      const snapshot = await api('state?session=' + session + '&since=' + since)
      if (snapshot) {
        if (session !== snapshot.session) {
          const catalog = await api('catalog')
          if (session) {
            location.reload()
            return
          }
          templateEnabled = catalog.template === true
          registerObservers(catalog.tools, templateEnabled)
          const digest = await crypto.subtle.digest(
            'SHA-256',
            new TextEncoder().encode(JSON.stringify(catalog))
          )
          groupKey =
            'monitor.groups.v2.' +
            Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('')
        }
        const known = new Map(state.tasks.map((task) => [task.id, task]))
        for (const task of snapshot.tasks) known.set(task.id, task)
        state = { ...state, tasks: snapshot.order.map((id: string) => known.get(id)!) }
        session = snapshot.session
        since = snapshot.version
        for (const notify of listeners) notify(state)
      }
      if (!connected) window.dispatchEvent(new Event('monitor-online'))
      connected = true
    } catch {
      connected = false
      window.dispatchEvent(new Event('monitor-offline'))
      if (!session) throw Error('无法读取本机服务或工具注册表')
    }
  }
  async function loop() {
    if (!document.hidden) await refresh()
    setTimeout(loop, document.hidden ? 4000 : 1000)
  }
  let boot: Promise<void> | undefined
  return {
    async snapshot() {
      boot ??= refresh().then(() => {
        setTimeout(loop, 1000)
      })
      await boot
      return state
    },
    subscribe(callback) {
      listeners.add(callback)
      return () => listeners.delete(callback)
    },
    send() {}
  }
}
