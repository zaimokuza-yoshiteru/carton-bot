import { createHash, randomUUID } from 'node:crypto'
import { closeSync, openSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import type { Level } from './definitions'

/** Inputs are JSON values. Never silently hash a Date, a function or a missing argument as null. */
export function digest(value: unknown): string {
  function canonical(v: unknown): unknown {
    if (
      v === null ||
      typeof v === 'boolean' ||
      typeof v === 'string' ||
      (typeof v === 'number' && Number.isFinite(v))
    )
      return v
    if (Array.isArray(v)) return Array.from(v, canonical)
    if (
      typeof v === 'object' &&
      (Object.getPrototypeOf(v) === Object.prototype || Object.getPrototypeOf(v) === null)
    ) {
      return Object.fromEntries(
        Object.entries(v)
          .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
          .map(([k, child]) => [k, canonical(child)])
      )
    }
    throw Error('仅接受 JSON 参数')
  }
  return createHash('sha256')
    .update(JSON.stringify(canonical(value)))
    .digest('hex')
}

export type Status = 'running' | 'waiting' | 'completed' | 'failed' | 'blocked' | 'rejected'
export type Origin = {
  actor: 'ai' | 'human' | 'schedule'
  entry: 'chat' | 'dashboard' | 'schedule' | 'mcp'
}
type AuditEvent = Origin & {
  traceId: string
  seq: number
  status: Status
  code: string
  op: string
  step: string
  tool: string
  level: Level
  argsDigest: string
  confirmId?: string
  durationMs: number
}

function gone(pid: number) {
  try {
    process.kill(pid, 0)
    return false
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'ESRCH'
  }
}

export class Store {
  private readonly db: DatabaseSync
  private readonly owner = randomUUID()
  constructor(path: string, retentionDays: number) {
    if (!Number.isSafeInteger(retentionDays) || retentionDays < 1) throw Error('审计保留天数必须为正整数')
    if (path !== ':memory:') closeSync(openSync(path, 'a', 0o600))
    this.db = new DatabaseSync(path)
    this.db.exec(`
      PRAGMA busy_timeout=500;
      CREATE TABLE IF NOT EXISTS executor_runs (
        trace_id TEXT PRIMARY KEY, digest TEXT NOT NULL, owner TEXT, pid INTEGER, at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS executor_audit (
        trace_id TEXT NOT NULL REFERENCES executor_runs(trace_id) ON DELETE CASCADE,
        seq INTEGER NOT NULL, at INTEGER NOT NULL, actor TEXT NOT NULL, entry TEXT NOT NULL,
        step TEXT NOT NULL, tool TEXT NOT NULL, op TEXT NOT NULL, level TEXT NOT NULL,
        args_digest TEXT NOT NULL, confirm_id TEXT, status TEXT NOT NULL, result_code TEXT NOT NULL,
        duration_ms INTEGER NOT NULL, PRIMARY KEY(trace_id,seq)
      );
      CREATE TABLE IF NOT EXISTS executor_locks (resource TEXT PRIMARY KEY, owner TEXT NOT NULL, pid INTEGER NOT NULL);
    `)
    this.prune(retentionDays)
  }
  private transaction<T>(action: () => T) {
    this.db.exec('BEGIN IMMEDIATE')
    try {
      const result = action()
      this.db.exec('COMMIT')
      return result
    } catch (e) {
      this.db.exec('ROLLBACK')
      throw e
    }
  }
  prune(days: number) {
    const cutoff = Date.now() - days * 86400000
    this.transaction(() => {
      this.db.prepare('DELETE FROM executor_runs WHERE at<? AND owner IS NULL').run(cutoff)
      const owners = this.db
        .prepare('SELECT DISTINCT pid FROM executor_runs WHERE at<? AND owner IS NOT NULL')
        .all(cutoff)
      for (const { pid } of owners) {
        if (gone(Number(pid)))
          this.db.prepare('DELETE FROM executor_runs WHERE at<? AND pid=?').run(cutoff, pid)
      }
    })
  }

  // A stopped or crashed host can be replaced. A concurrent host cannot take over a live run.
  claim(traceId: string, signature: string, resume: boolean, startSeq: number): number | undefined {
    return this.transaction(() => {
      const run = this.db.prepare('SELECT * FROM executor_runs WHERE trace_id=?').get(traceId)
      if (!resume) {
        if (run) return
        this.db
          .prepare('INSERT INTO executor_runs VALUES(?,?,?,?,?)')
          .run(traceId, signature, this.owner, process.pid, Date.now())
        return startSeq
      }
      if (!run || run.digest !== signature || (run.owner && !gone(Number(run.pid)))) return
      const last = this.db
        .prepare('SELECT status,seq FROM executor_audit WHERE trace_id=? ORDER BY seq DESC LIMIT 1')
        .get(traceId)
      if (last && last.status !== 'running' && last.status !== 'waiting') return
      this.db
        .prepare('UPDATE executor_runs SET owner=?,pid=? WHERE trace_id=?')
        .run(this.owner, process.pid, traceId)
      return last ? Number(last.seq) : startSeq
    })
  }

  record(e: AuditEvent) {
    const now = Date.now()
    this.transaction(() => {
      this.db
        .prepare('INSERT INTO executor_audit VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
        .run(
          e.traceId,
          e.seq,
          now,
          e.actor,
          e.entry,
          e.step,
          e.tool,
          e.op,
          e.level,
          e.argsDigest,
          e.confirmId ?? null,
          e.status,
          e.code,
          e.durationMs
        )
      const live = e.status === 'running' || e.status === 'waiting'
      this.db
        .prepare('UPDATE executor_runs SET at=?,owner=?,pid=? WHERE trace_id=?')
        .run(now, live ? this.owner : null, live ? process.pid : null, e.traceId)
    })
  }
  latest(traceId: string) {
    const row = this.db
      .prepare('SELECT status,result_code FROM executor_audit WHERE trace_id=? ORDER BY seq DESC LIMIT 1')
      .get(traceId)
    return row && { status: row.status as Status, code: String(row.result_code) }
  }

  started(traceId: string, step: string) {
    const row = this.db
      .prepare(
        `SELECT at,args_digest,confirm_id, EXISTS (
           SELECT 1 FROM executor_audit AS finished
           WHERE finished.trace_id=started.trace_id AND finished.step=started.step
             AND finished.result_code='STEP_COMPLETED'
         ) AS completed
         FROM executor_audit AS started
         WHERE trace_id=? AND step=? AND result_code='TOOL_STARTED' ORDER BY seq LIMIT 1`
      )
      .get(traceId, step)
    return (
      row && {
        at: Number(row.at),
        completed: Boolean(row.completed),
        digest: String(row.args_digest),
        confirmId: row.confirm_id ? String(row.confirm_id) : undefined
      }
    )
  }
  lock(names: readonly string[]) {
    if (!names.length) return true
    return this.transaction(() => {
      for (const name of names) {
        const row = this.db.prepare('SELECT pid FROM executor_locks WHERE resource=?').get(name)
        if (row && !gone(Number(row.pid))) return false
      }
      const insert = this.db.prepare('INSERT OR REPLACE INTO executor_locks VALUES(?,?,?)')
      for (const name of names) insert.run(name, this.owner, process.pid)
      return true
    })
  }
  unlock(names: readonly string[]) {
    if (!names.length) return
    const release = this.db.prepare('DELETE FROM executor_locks WHERE resource=? AND owner=?')
    for (const name of names) release.run(name, this.owner)
  }
  close() {
    this.db.prepare('DELETE FROM executor_locks WHERE owner=?').run(this.owner)
    this.db.prepare('UPDATE executor_runs SET owner=NULL,pid=NULL WHERE owner=?').run(this.owner)
    this.db.close()
  }
}
