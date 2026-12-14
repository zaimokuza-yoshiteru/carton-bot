import {
  appendFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  renameSync,
  unlinkSync
} from 'node:fs'
import { join } from 'node:path'
import { z } from 'zod'
import type { Status } from '../src/core/runtime'

const limit = 2 * 1024 * 1024
const files = 5
const recentLimit = 250
const problem = '日志文件不可写，请检查目录权限、磁盘空间和文件类型'

export type LogLevel = 'info' | 'warn' | 'error'
export interface JournalRow {
  v: 1
  kind: 'log' | 'step' | 'poll'
  level: LogLevel
  source: string
  time: number
  code: string
  traceId?: string
  taskId?: string
  seq?: number
  status?: Status
  count?: number
  polls?: number
  items?: number
  errors?: number
  op?: string
  durationMs?: number
  eventId?: string
}

// A retired source or tool can still have valid records. Check the v1 shape independently
// of the current registry before a restored row can reach a dashboard, provider or model.
const opaque = z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/)
const op = z.string().regex(/^[a-z][a-z0-9_-]{0,47}\.[a-z][a-z0-9_-]{0,47}$/)
const taskId = z.string().regex(/^CB-[1-9][0-9]{0,15}$/)
const counter = z.int().nonnegative()
const envelope = {
  v: z.literal(1),
  source: z.string().regex(/^[a-z][a-z0-9_-]{0,47}$/),
  code: z.string().regex(/^[A-Z][A-Z0-9_]{0,47}$/),
  level: z.enum(['info', 'warn', 'error']),
  time: counter,
  durationMs: counter.max(2147483647).optional()
}
const storedRow = z.discriminatedUnion('kind', [
  z.strictObject({
    ...envelope,
    kind: z.literal('log'),
    eventId: opaque.optional(), // Older system logs and poll summaries had no event ID.
    traceId: opaque.optional(),
    taskId: taskId.optional(),
    op: op.optional(),
    polls: counter.optional(),
    items: counter.optional(),
    errors: counter.optional()
  }),
  z.strictObject({
    ...envelope,
    kind: z.literal('step'),
    eventId: opaque,
    traceId: opaque,
    taskId: taskId.optional(),
    seq: z.int().min(1).max(2147483647),
    status: z.enum(['running', 'waiting', 'completed', 'failed', 'blocked', 'rejected']),
    op
  }),
  z.strictObject({ ...envelope, kind: z.literal('poll'), eventId: opaque, count: counter.max(2147483647) })
])

function fileSize(path: string) {
  if (!existsSync(path)) return 0
  const stat = lstatSync(path)
  if (!stat.isFile() || stat.nlink !== 1) throw Error(problem)
  return stat.size
}

export class Journal {
  readonly directory: string
  readonly paths: string[]
  recent: JournalRow[] = []
  pending: string[] = []
  error = ''
  dropped = 0
  private needsLineBreak = false

  constructor(home: string) {
    this.directory = join(home, 'logs')
    mkdirSync(this.directory, { recursive: true, mode: 0o700 })
    if (!lstatSync(this.directory).isDirectory()) throw Error(problem)
    this.paths = Array.from({ length: files }, (_, index) =>
      join(this.directory, 'events.' + index + '.jsonl')
    )
    for (const path of this.paths) {
      if (this.recent.length >= recentLimit) break
      if (!fileSize(path)) continue
      const data = readFileSync(path, 'utf8')
      // An interrupted final write must not consume the first record appended on restart.
      if (path === this.paths[0]) this.needsLineBreak = !data.endsWith('\n')
      const lines = data.trim().split('\n').slice(-recentLimit).reverse()
      for (const line of lines) {
        try {
          this.recent.push(storedRow.parse(JSON.parse(line)))
        } catch {
          this.error = '检测到损坏的日志行，已跳过'
        }
      }
    }
    this.recent.length = Math.min(this.recent.length, recentLimit)
  }

  add(row: JournalRow) {
    this.recent.unshift(row)
    if (this.recent.length > recentLimit) this.recent.pop()
    if (this.pending.length >= 1024) {
      this.pending.shift()
      this.dropped++
    }
    this.pending.push(JSON.stringify(row) + '\n')
    if (this.pending.length >= 128 && this.error !== problem) this.flush()
  }

  flush() {
    if (!this.pending.length) return
    try {
      if (!lstatSync(this.directory).isDirectory()) throw Error(problem)
      const text = this.pending.join('')
      const current = this.paths[0]
      if (fileSize(current) + Number(this.needsLineBreak) + Buffer.byteLength(text) > limit) {
        this.paths.forEach(fileSize)
        const oldest = this.paths[files - 1]
        if (existsSync(oldest)) unlinkSync(oldest)
        for (let index = files - 1; index > 0; index--) {
          if (existsSync(this.paths[index - 1])) renameSync(this.paths[index - 1], this.paths[index])
        }
        this.needsLineBreak = false
      }
      appendFileSync(current, this.needsLineBreak ? '\n' + text : text, { mode: 0o600 })
      this.needsLineBreak = false
      this.pending.length = 0
      this.error = ''
    } catch {
      this.error = problem
    }
  }

  clear() {
    if (!lstatSync(this.directory).isDirectory()) throw Error(problem)
    this.paths.forEach(fileSize)
    for (const path of this.paths) if (existsSync(path)) unlinkSync(path)
    this.pending.length = 0
    this.recent.length = 0
    this.needsLineBreak = false
    this.dropped = 0
    this.error = ''
  }

  info() {
    let bytes = 0
    try {
      if (!lstatSync(this.directory).isDirectory()) throw Error(problem)
      bytes = this.paths.reduce((sum, path) => sum + fileSize(path), 0)
    } catch {
      this.error = problem
    }
    return {
      directory: this.directory,
      bytes,
      limit: limit * files,
      error: this.error,
      dropped: this.dropped,
      rows: this.recent
    }
  }
}
