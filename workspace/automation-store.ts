import { closeSync, openSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import type { AutomationRun, AutomationSchedule } from '../src/core/automation'

export type Schedule = {
  schedule: AutomationSchedule
  nextAt?: number
  needsReview?: true
  /** Absent in legacy records and personal overrides, including an explicit stop. */
  followsDefault?: true
}

export type RunRow = Pick<
  AutomationRun,
  'id' | 'traceId' | 'trigger' | 'source' | 'startedAt' | 'status' | 'code'
> & {
  signature: string
  eventId: string | null
  endedAt: number | null
}

// Only opaque event references are needed to rebuild an invocation. Tool arguments,
// approval previews, raw callbacks, credentials and handler output stay out of this file.
export class AutomationStore {
  private readonly db: DatabaseSync
  constructor(path: string) {
    closeSync(openSync(path, 'a', 0o600))
    this.db = new DatabaseSync(path)
    // One scheduler per profile, even if two application hosts use different ports.
    try {
      this.db.exec(`
      PRAGMA busy_timeout=500;
      PRAGMA locking_mode=EXCLUSIVE;
      BEGIN EXCLUSIVE;
      CREATE TABLE IF NOT EXISTS schedules (
        id TEXT PRIMARY KEY, signature TEXT NOT NULL, schedule TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS group_selections (
        id TEXT PRIMARY KEY, checksum TEXT NOT NULL, aliases TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS runs (
        traceId TEXT PRIMARY KEY, id TEXT NOT NULL, signature TEXT NOT NULL,
        trigger TEXT NOT NULL, source TEXT NOT NULL, eventId TEXT,
        dedup TEXT UNIQUE, startedAt INTEGER NOT NULL, endedAt INTEGER,
        status TEXT NOT NULL, code TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS run_recency ON runs(startedAt);
      CREATE INDEX IF NOT EXISTS run_live ON runs(endedAt, id);
      COMMIT;
    `)
    } catch (error) {
      this.db.close()
      throw error
    }
  }

  load(id: string): { signature: string; settings: unknown } | undefined {
    const saved = this.db.prepare('SELECT signature,schedule FROM schedules WHERE id=?').get(id)
    if (!saved) return
    let settings: unknown
    try {
      settings = JSON.parse(String(saved.schedule))
    } catch {
      // A malformed schedule needs review, but must not stop unrelated rules from loading.
    }
    return { signature: String(saved.signature), settings }
  }
  save(id: string, signature: string, schedule: Schedule) {
    this.db
      .prepare('INSERT OR REPLACE INTO schedules VALUES(?,?,?)')
      .run(id, signature, JSON.stringify(schedule))
  }
  removeSchedule(id: string) {
    this.db.prepare('DELETE FROM schedules WHERE id=?').run(id)
  }
  groupSelections() {
    return this.db.prepare('SELECT id,checksum,aliases FROM group_selections').all() as {
      id: string
      checksum: string
      aliases: string
    }[]
  }
  saveGroups(id: string, checksum: string, aliases: string[]) {
    if (!aliases.length) return this.removeGroups(id)
    this.db
      .prepare('INSERT OR REPLACE INTO group_selections VALUES(?,?,?)')
      .run(id, checksum, JSON.stringify(aliases))
  }
  removeGroups(id: string) {
    this.db.prepare('DELETE FROM group_selections WHERE id=?').run(id)
  }
  active(id?: string) {
    return (
      id
        ? this.db.prepare('SELECT * FROM runs WHERE endedAt IS NULL AND id=?').all(id)
        : this.db.prepare('SELECT * FROM runs WHERE endedAt IS NULL').all()
    ) as RunRow[]
  }
  history() {
    return this.db
      .prepare('SELECT * FROM runs WHERE endedAt IS NOT NULL ORDER BY startedAt DESC,rowid DESC LIMIT 20')
      .all() as RunRow[]
  }
  existing(dedup: string) {
    return this.db.prepare('SELECT * FROM runs WHERE dedup=?').get(dedup) as RunRow | undefined
  }
  add(run: RunRow, dedup: string | null, following?: Schedule) {
    this.db.exec('BEGIN IMMEDIATE')
    try {
      this.db
        .prepare('INSERT INTO runs VALUES(?,?,?,?,?,?,?,?,?,?,?)')
        .run(
          run.traceId,
          run.id,
          run.signature,
          run.trigger,
          run.source,
          run.eventId,
          dedup,
          run.startedAt,
          null,
          run.status,
          run.code
        )
      if (following) this.save(run.id, run.signature, following)
      this.db.exec('COMMIT')
    } catch (error) {
      this.db.exec('ROLLBACK')
      throw error
    }
  }
  settle(run: RunRow, status: AutomationRun['status'], code: string) {
    this.db
      .prepare('UPDATE runs SET status=?,code=?,eventId=NULL,endedAt=? WHERE traceId=? AND endedAt IS NULL')
      .run(status, code, Date.now(), run.traceId)
  }
  prune() {
    // Timer ticks and manual runs can be dropped. Keep event hashes for replay protection.
    this.db.prepare('DELETE FROM runs WHERE endedAt<? AND dedup IS NULL').run(Date.now() - 30 * 86400000)
  }
  close() {
    this.db.close()
  }
}
