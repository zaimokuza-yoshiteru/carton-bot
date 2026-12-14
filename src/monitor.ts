import type { ErrorCatalog } from '../executor/errors'
import type { DiagnosticRow as LogRow } from './core/diagnosis'
import type { HistoryPage, HistoryQuery } from './core/history'
import { locale, messages } from './i18n'
import zh from './locales/zh/core'
import en from './locales/en/core'
import { registerObservers } from './core/catalog'
import type { Bridge, State, Task } from './core/runtime'

const t = messages(zh, en)
export const monitoring = !!document.querySelector('meta[name="carton-monitor"]')
export const isolatedDemo = !!document.querySelector('meta[name="carton-demo"]')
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
let errorCatalog: ErrorCatalog = {}
export function errorDefinition(code: string) {
  return Object.hasOwn(errorCatalog, code) ? errorCatalog[code] : undefined
}
export async function taskHistory(query: HistoryQuery): Promise<HistoryPage> {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(query))
    if (value !== undefined && value !== '') params.set(key, String(value))
  return api('history?' + params)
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
let storageIssue: 'storageRead' | 'storageWrite' | '' = ''
try {
  const stored = JSON.parse(localStorage.getItem(storageKey) ?? '[]')
  if (Array.isArray(stored))
    memory = stored.filter((item) => item && typeof item.code === 'string').slice(0, 200)
} catch {
  storageIssue = 'storageRead'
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
    storageIssue = 'storageWrite'
  }
}

window.addEventListener('error', () => note('WEB_ERROR', 'error'))
window.addEventListener('unhandledrejection', () => note('ASYNC_ERROR', 'error'))
window.addEventListener('storage-failed', () => note('STORAGE_ERROR', 'error'))

export async function diagnostics(clear = false): Promise<Diagnostics> {
  if (monitoring) {
    const data: Diagnostics = await api('diagnostics', clear ? 'DELETE' : 'GET')
    if (locale() === 'en') {
      if (data.error === zh.logDamaged) data.error = en.logDamaged
      if (data.error === zh.logReadOnly) data.error = en.logReadOnly
      for (const source of data.sources) {
        if (source.id === 'executor' && source.name === zh.executorSource) source.name = en.executorSource
        if (source.id === 'chat_entry' && source.name === zh.chatSource) source.name = en.chatSource
        if (data.template)
          for (const key of ['teamsFeed', 'outlookFeed', 'toolRunner'] as const)
            if (source.name === zh[key]) source.name = en[key]
      }
    }
    return data
  }
  if (clear) {
    localStorage.removeItem(storageKey)
    memory = []
    storageIssue = ''
  }
  return {
    directory: t('browserStorage'),
    bytes: new Blob([JSON.stringify(memory)]).size,
    limit: 0,
    rows: [...memory],
    sources: [],
    rejected: 0,
    duplicates: 0,
    error: storageIssue ? t(storageIssue) : '',
    dropped: 0
  }
}

export const idle: Task = {
  id: '',
  scenario: 'external',
  number: 0,
  name: t('awaiting'),
  result: '',
  confirmation: undefined,
  steps: [{ op: 'bot.result', stage: 0, title: t('awaiting'), summary: '' }],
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
      title: t('awaiting'),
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
          const { errorCatalog: definitions, ...catalog } = await api('catalog')
          errorCatalog = definitions ?? {}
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
            (isolatedDemo ? 'demo.groups.v2.' : 'monitor.groups.v2.') +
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
      if (!session) throw Error(t('offline'))
    }
  }
  let timer: ReturnType<typeof setTimeout>
  let refreshing = false
  async function loop() {
    if (refreshing) return
    clearTimeout(timer)
    refreshing = true
    try {
      if (!document.hidden) await refresh()
    } finally {
      refreshing = false
      timer = setTimeout(loop, document.hidden ? 4000 : 1000)
    }
  }
  let boot: Promise<void> | undefined
  return {
    async snapshot() {
      boot ??= refresh().then(() => {
        timer = setTimeout(loop, 1000)
        document.addEventListener('visibilitychange', () => {
          if (!document.hidden) void loop()
        })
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

export function dailyUsage(date: string): Promise<import('./core/usage-report').DailyReport> {
  return api('usage' + (date ? '?date=' + encodeURIComponent(date) : ''))
}
