import { closeSync, lstatSync, openSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { setImmediate as nextTurn } from 'node:timers/promises'
import { z } from 'zod'
import { parseUsage, type Usage } from '../src/core/activity'
import { focusStep } from '../src/core/focus'
import { historyPageSize, traceSummary, type HistoryPage, type HistoryQuery } from '../src/core/history'
import type { Task } from '../src/core/runtime'
import zh from '../src/locales/zh/core'
import en from '../src/locales/en/core'
import { localDate, validDate, type Ledger } from './ledger'
import { InputError, type Monitor } from './monitor'
import type { Registry } from './registry'

const capacity = 2000
const importLimit = 50
const maxPages = 20
const opaque = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/)
const id = z.string().regex(/^[a-z][a-z0-9_-]{0,47}$/)
const cursor = z.string().regex(/^[A-Za-z0-9_-]{1,256}$/)
const step = z.strictObject({
  source: id,
  eventId: opaque,
  seq: z.int().min(1).max(2147483647),
  timestamp: z.int().nonnegative(),
  op: z.string().regex(/^[a-z][a-z0-9_-]{0,47}\.[a-z][a-z0-9_-]{0,47}$/),
  status: z.enum(['running', 'waiting', 'completed', 'failed', 'blocked', 'rejected']),
  code: z.string().regex(/^[A-Z][A-Z0-9_]{0,47}$/),
  durationMs: z.int().min(0).max(2147483647).optional()
})
const record = z.strictObject({
  traceId: opaque,
  steps: z.array(step).min(1).max(24).readonly(),
  truncated: z.boolean().optional(),
  usage: z.custom<Usage>((value) => !!parseUsage(value)).optional()
})
const page = z.strictObject({
  tasks: z.array(record).max(importLimit).readonly(),
  next: cursor.optional(),
  hasMore: z.boolean().optional()
})

export type HistoryTask = z.output<typeof record>
export interface HistoryProvider {
  id: string
  load(options: { cursor?: string; limit: number; signal: AbortSignal }): Promise<z.output<typeof page>>
}

const query = z.strictObject({
  q: z.string().trim().max(128).optional(),
  traceId: opaque.optional(),
  date: z.string().refine(validDate).optional(),
  tool: id.optional(),
  source: id.optional(),
  offset: z
    .string()
    .regex(/^\d{1,9}$/)
    .transform(Number)
    .optional()
})

export function historyQuery(params: URLSearchParams): HistoryQuery {
  const fields = Object.fromEntries(params)
  const result = query.safeParse(fields)
  if (!result.success || Object.keys(fields).length !== params.size)
    throw new InputError('INVALID_HISTORY_QUERY')
  return result.data
}

// Only the monitor supplies reviewed titles and wait progress. Historical adapters supply
// identifiers and measurements, never messages, command output or confirmation details.
const storedStep = step.extend({
  // Expiry may follow the maximum v1 sequence number.
  seq: z.int().positive(),
  stage: z.int().min(0).max(6),
  title: z.string().max(64),
  wait: z.strictObject({ polls: z.int().nonnegative(), elapsedMs: z.number().nonnegative() }).optional()
})
const storedRecord = record.extend({
  name: z.string(),
  taskTitle: z.strictObject({ zh: z.string(), en: z.string() }).optional(),
  steps: z.array(storedStep).min(1).max(24)
})
type Archive = z.output<typeof storedRecord>

function fromProvider(task: HistoryTask, registry: Registry, now: number): Archive {
  const seen = new Set<string>()
  const steps = task.steps.map((event, i) => {
    const operation = registry.operations.get(event.op)
    const key = event.source + ':' + event.eventId
    const previous = task.steps[i - 1]
    const open = event.status === 'running' || event.status === 'waiting'
    const mustBeOpen = i < task.steps.length - 1
    if (
      !operation ||
      !registry.sources.has(event.source) ||
      seen.has(key) ||
      event.timestamp > now ||
      (previous && (previous.timestamp > event.timestamp || previous.seq >= event.seq)) ||
      open !== mustBeOpen
    )
      throw new InputError('HISTORY_INVALID_PAGE')
    seen.add(key)
    return { ...event, stage: operation.stage, title: operation.name }
  })
  const focus = focusStep(steps)!
  const name = registry.operations.get(focus.op)!.tool + ' · ' + focus.title
  return { traceId: task.traceId, truncated: task.truncated, name, steps, usage: parseUsage(task.usage) }
}

function fromMonitor(task: Task & { traceId: string }): Archive {
  return {
    traceId: task.traceId,
    name: task.name,
    taskTitle: task.taskTitle,
    truncated: task.truncated,
    steps: task.events.map((event, i) => {
      const [source, eventId] = event.eventId.split(':')
      return {
        source,
        eventId,
        op: event.op,
        seq: event.sequence,
        timestamp: event.timestamp,
        stage: task.steps[i].stage,
        title: event.title,
        code: event.code ?? task.steps[i].summary,
        status: event.status,
        durationMs: event.durationMs,
        wait: event.wait
      }
    })
  }
}

// Archive IDs live in their own namespace. CB numbers may be reused after a restart.
function replay(serial: number, data: Archive): Task {
  const id = 'H-' + serial
  const { traceId, name, taskTitle, truncated, steps, usage } = data
  return {
    id,
    number: serial,
    scenario: 'external',
    traceId,
    name,
    taskTitle,
    truncated,
    usage,
    result: '',
    confirmation: undefined,
    steps: steps.map(({ op, stage, title, code }) => ({ op, stage, title, summary: code })),
    events: steps.map(
      ({ source, eventId, seq, timestamp, op, status, code, title, durationMs, wait }, index) => ({
        version: 1,
        eventId: source + ':' + eventId,
        sequence: seq,
        taskId: id,
        timestamp,
        source,
        durationMs,
        code,
        nodeId: op.split('.')[0],
        index,
        op,
        status,
        type: 'external.' + status,
        title,
        wait,
        summary: traceSummary(code, source, durationMs)
      })
    )
  }
}

export class History {
  private readonly db: DatabaseSync
  private sync?: HistoryPage['sync']
  private readonly titles = new Map<string, string[]>()
  constructor(
    path: string,
    private readonly ledger: Ledger,
    registry: Registry
  ) {
    // Search both display languages even if the dashboard locale changes after a restart.
    for (const { id, name, display, actions } of registry.tools) {
      for (const [action, title, , options] of actions) {
        this.titles.set(
          id + '.' + action,
          (['zh', 'en'] as const).map(
            (lang) => (display?.[lang]?.name ?? name) + ' · ' + (options?.display?.[lang] ?? title)
          )
        )
      }
    }
    if (path !== ':memory:') {
      try {
        closeSync(openSync(path, 'wx', 0o600))
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
        const stat = lstatSync(path)
        if (!stat.isFile() || stat.nlink !== 1) throw Error('历史数据库必须是普通文件')
      }
    }
    this.db = new DatabaseSync(path)
    try {
      this.db.exec(`
        PRAGMA busy_timeout=250;
        PRAGMA journal_mode=WAL;
        PRAGMA synchronous=NORMAL;
        CREATE TABLE IF NOT EXISTS archive (
          serial INTEGER PRIMARY KEY AUTOINCREMENT, trace TEXT NOT NULL UNIQUE,
          ended INTEGER NOT NULL, day TEXT NOT NULL, imported INTEGER NOT NULL,
          tools TEXT NOT NULL, sources TEXT NOT NULL, terms TEXT NOT NULL, data TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS archive_order ON archive(ended DESC,serial DESC);
        CREATE INDEX IF NOT EXISTS archive_day ON archive(day,ended DESC,serial DESC);
        CREATE TABLE IF NOT EXISTS cursors (provider TEXT PRIMARY KEY, cursor TEXT NOT NULL);
      `)
    } catch (error) {
      this.db.close()
      throw error
    }
  }

  close() {
    this.db.close()
  }

  private writeBatch(write: () => void) {
    this.db.exec('BEGIN IMMEDIATE')
    try {
      write()
      this.db
        .prepare(
          `DELETE FROM archive WHERE serial IN (
        SELECT serial FROM archive ORDER BY ended DESC,serial DESC LIMIT -1 OFFSET ?
      )`
        )
        .run(capacity)
      this.db.exec('COMMIT')
    } catch (error) {
      this.db.exec('ROLLBACK')
      throw error
    }
  }

  private insert(task: Archive, currentId?: string) {
    const { traceId, steps, name, taskTitle } = task
    const { timestamp: ended, status } = steps.at(-1)!
    const label = status === 'failed' ? 'failedExternal' : status
    const terms = new Set([
      traceId,
      currentId,
      name,
      taskTitle?.zh,
      taskTitle?.en,
      status,
      zh[label],
      en[label]
    ])
    const tools = new Set<string>()
    const sources = new Set<string>()
    for (const event of steps) {
      tools.add(event.op.split('.')[0])
      sources.add(event.source)
      for (const title of this.titles.get(event.op) ?? []) terms.add(title)
      for (const word of [event.title, event.op, event.code, event.source]) terms.add(word)
    }
    this.db
      .prepare(
        `INSERT OR IGNORE INTO archive(trace,ended,day,imported,tools,sources,terms,data)
      VALUES(?,?,?,?,?,?,?,?)`
      )
      .run(
        traceId,
        ended,
        localDate(ended),
        Number(!currentId),
        '|' + [...tools].join('|') + '|',
        '|' + [...sources].join('|') + '|',
        [...terms].join(' ').toLowerCase(),
        JSON.stringify(task)
      )
  }

  save(task: Task & { traceId: string }) {
    this.writeBatch(() => {
      this.db.prepare('DELETE FROM archive WHERE trace=? AND imported=1').run(task.traceId)
      this.insert(fromMonitor(task), task.id)
    })
  }

  private hydrate(row: Record<string, unknown>) {
    // Re-check persisted fields before replay or forwarding an operation to diagnostics.
    const data = storedRecord.parse(JSON.parse(String(row.data)))
    if (data.traceId !== row.trace) throw new InputError('HISTORY_UNAVAILABLE', 503)
    const task = replay(Number(row.serial), data)
    task.imported = !!row.imported
    // Local usage can arrive after eviction or restart. Keep its only authority in the ledger.
    if (!row.imported) task.usage = this.ledger.snapshot(task.traceId!)
    return task
  }

  get(traceId: string): Task | undefined {
    const row = this.db.prepare('SELECT serial,trace,imported,data FROM archive WHERE trace=?').get(traceId)
    return row && this.hydrate(row)
  }

  list({ q, traceId, date, source, tool, offset = 0 }: HistoryQuery = {}): HistoryPage {
    const clauses: string[] = []
    const args: string[] = []
    function match(sql: string, value: string) {
      clauses.push(sql)
      args.push(value)
    }
    if (traceId) match('trace=?', traceId)
    if (date) match('day=?', date)
    if (source) match('instr(sources, ?)>0', '|' + source + '|')
    if (tool) match('instr(tools, ?)>0', '|' + tool + '|')
    if (q) match("instr(('h-' || serial || ' ' || terms), ?)>0", q.toLowerCase())
    const where = clauses.length ? ' WHERE ' + clauses.join(' AND ') : ''
    const total = Number(this.db.prepare('SELECT COUNT(*) AS n FROM archive' + where).get(...args)!.n)
    if (offset >= total) return { total, tasks: [], sync: this.sync }
    const rows = this.db
      .prepare(
        'SELECT serial,trace,imported,data FROM archive' +
          where +
          ' ORDER BY ended DESC,serial DESC LIMIT ? OFFSET ?'
      )
      .all(...args, historyPageSize, offset)
    return { total, tasks: rows.map((row) => this.hydrate(row)), sync: this.sync }
  }

  async load(provider: HistoryProvider, monitor: Monitor, signal: AbortSignal) {
    this.sync = 'importing'
    let error = 'HISTORY_INVALID_PROVIDER'
    try {
      const key = id.parse(provider.id)
      error = 'HISTORY_STORE_FAILED'
      const previous = this.db.prepare('SELECT cursor FROM cursors WHERE provider=?').get(key)
      let position = previous ? cursor.parse(previous.cursor) : undefined
      const visited = new Set([position])
      for (let i = 0; i < maxPages; i++) {
        await nextTurn(undefined, { signal })
        error = 'HISTORY_IMPORT_FAILED'
        const timeout = AbortSignal.timeout(10000)
        const request = AbortSignal.any([signal, timeout])
        const interrupted = Promise.withResolvers<never>()
        const onAbort = () => {
          if (timeout.aborted) error = 'HISTORY_IMPORT_TIMEOUT'
          interrupted.reject(request.reason)
        }
        request.addEventListener('abort', onAbort, { once: true })
        const raw = await Promise.race([
          interrupted.promise,
          Promise.resolve().then(() =>
            provider.load({ cursor: position, limit: importLimit, signal: request })
          )
        ]).finally(() => request.removeEventListener('abort', onAbort))
        signal.throwIfAborted()
        error = 'HISTORY_INVALID_PAGE'
        // Reject oversized pages before validating or allocating each nested event.
        if (
          !Array.isArray(raw?.tasks) ||
          raw.tasks.length > importLimit ||
          raw.tasks.some((task) => !Array.isArray(task?.steps) || task.steps.length > 24)
        )
          throw new InputError(error)
        const { tasks, next, hasMore } = page.parse(raw)
        if ((hasMore && !next) || (next && visited.has(next) && (hasMore || next !== position)))
          throw new InputError(error)
        const now = Date.now()
        const records = tasks.map((task) => fromProvider(task, monitor.registry, now))
        error = 'HISTORY_STORE_FAILED'
        this.writeBatch(() => {
          for (const record of records) {
            if (!monitor.tasks.has(record.traceId) && !this.ledger.finishedTool(record.traceId))
              this.insert(record)
          }
          if (next) this.db.prepare('INSERT OR REPLACE INTO cursors VALUES(?,?)').run(key, next)
        })
        if (!hasMore) {
          this.sync = undefined
          monitor.system('HISTORY_IMPORT_COMPLETE')
          return
        }
        position = next
        visited.add(position)
      }
      this.sync = 'partial'
      monitor.system('HISTORY_IMPORT_LIMIT', 'warn')
    } catch {
      this.sync = 'interrupted'
      if (!signal.aborted) monitor.system(error, 'warn')
    }
  }
}
