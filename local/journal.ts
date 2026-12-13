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
  polls?: number
  items?: number
  errors?: number
  op?: string
  durationMs?: number
  eventId?: string
}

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
      const lines = readFileSync(path, 'utf8').trim().split('\n').slice(-recentLimit).reverse()
      for (const line of lines) {
        try {
          const parsed = JSON.parse(line)
          if (parsed?.v === 1 && typeof parsed.code === 'string' && typeof parsed.time === 'number')
            this.recent.push(parsed)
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
    if (this.pending.length >= 128 && !this.error) this.flush()
  }

  flush() {
    if (!this.pending.length) return
    try {
      if (!lstatSync(this.directory).isDirectory()) throw Error(problem)
      const text = this.pending.join('')
      const current = this.paths[0]
      if (fileSize(current) + Buffer.byteLength(text) > limit) {
        this.paths.forEach(fileSize)
        const oldest = this.paths[files - 1]
        if (existsSync(oldest)) unlinkSync(oldest)
        for (let index = files - 1; index > 0; index--) {
          if (existsSync(this.paths[index - 1])) renameSync(this.paths[index - 1], this.paths[index])
        }
      }
      appendFileSync(current, text, { mode: 0o600 })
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
