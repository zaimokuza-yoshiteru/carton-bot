import { createHash } from 'node:crypto'
import { closeSync, lstatSync, openSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import {
  addUsage,
  measured,
  metersOf,
  partial,
  quantity,
  units,
  type UsageSummary
} from '../src/core/activity'
import type { DailyGroup, DailyReport, DailyTotals } from '../src/core/usage-report'

type Outcome = 'completed' | 'failed' | 'blocked' | 'rejected'
const traceKey = (traceId: string) => createHash('sha256').update(traceId).digest('hex')
const empty = (): DailyTotals => ({ completed: 0, failed: 0, blocked: 0, rejected: 0, usage: {} })
const counters = ['inputTokens', 'outputTokens', 'totalTokens', 'acu'] as const

export function localDate(time = Date.now()) {
  const date = new Date(time)
  return [date.getFullYear(), date.getMonth() + 1, date.getDate()]
    .map((n) => String(n).padStart(2, '0'))
    .join('-')
}

export function validDate(date: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return false
  const time = Date.parse(date)
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === date
}

// Snapshots are cumulative within one trace and source. Missing dimensions are left untouched.
function advance(before: UsageSummary, sample: UsageSummary, source: string) {
  const next: UsageSummary = { ...before }
  for (const key of counters) {
    const amount = sample[key]
    if (amount !== undefined) next[key] = Math.max(amount, next[key] ?? 0)
  }
  if (sample.totalTokens !== undefined && sample.totalTokens === next.totalTokens) {
    if (sample.partial) next.partial = true
    else delete next.partial
  }
  const meters = new Map(metersOf(before).map((meter) => [meter.unit, meter]))
  for (const { unit, amount } of metersOf(sample)) {
    const previous = meters.get(unit)
    if (!previous || previous.amount < amount) meters.set(unit, { source, unit, amount })
  }
  if (meters.size) next.meters = [...meters.values()]
  return next
}

// A segment starts with the preceding high-water mark, even when it belongs to yesterday.
// A newly learned token split must never re-charge a previously reported total.
function difference(before: UsageSummary, after: UsageSummary): UsageSummary {
  const result: UsageSummary = {}
  const tokens = measured(after) - measured(before)
  if (after.totalTokens !== undefined && (tokens > 0 || before.totalTokens === undefined)) {
    result.totalTokens = tokens
    if (partial(after)) result.partial = true
  }
  for (const key of ['inputTokens', 'outputTokens'] as const) {
    const amount = after[key]
    if (amount === undefined || before[key] === amount) continue
    if (
      before[key] === undefined &&
      (before.totalTokens ?? 0) > (before.inputTokens ?? 0) + (before.outputTokens ?? 0)
    )
      continue
    const delta = amount - (before[key] ?? 0)
    if (delta <= tokens) result[key] = delta
  }
  if (result.totalTokens !== undefined && measured(result) > tokens) {
    delete result.inputTokens
    delete result.outputTokens
  }
  if (after.acu !== undefined && before.acu !== after.acu)
    result.acu = quantity(units(after.acu) - units(before.acu ?? 0))
  const previous = new Map(metersOf(before).map((m) => [m.unit, m.amount]))
  for (const meter of metersOf(after)) {
    const old = previous.get(meter.unit)
    if (meter.amount === old) continue
    ;(result.meters ??= []).push({ ...meter, amount: quantity(units(meter.amount) - units(old ?? 0)) })
  }
  return result
}

function group(map: Map<string, DailyGroup>, id: string) {
  let row = map.get(id)
  if (!row) {
    row = { id, ...empty() }
    map.set(id, row)
  }
  return row
}

/** Only one end result per trace and one measurement segment per continuous tool/day.
 *  No conversation, command, provider credential, notification body or raw trace identifier is stored. */
export class Ledger {
  private readonly db: DatabaseSync
  private readonly coverageStart: number
  constructor(path = ':memory:') {
    if (path !== ':memory:') {
      try {
        closeSync(openSync(path, 'wx', 0o600))
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
        const stat = lstatSync(path)
        if (!stat.isFile() || stat.nlink !== 1) throw Error('用量数据库必须是普通文件')
      }
    }
    this.db = new DatabaseSync(path)
    try {
      this.db.exec(`
        PRAGMA busy_timeout=1500;
        PRAGMA journal_mode=WAL;
        PRAGMA synchronous=NORMAL;
        CREATE TABLE IF NOT EXISTS coverage (id INTEGER PRIMARY KEY, started INTEGER NOT NULL);
        CREATE TABLE IF NOT EXISTS outcomes (
          trace TEXT PRIMARY KEY, day TEXT NOT NULL, source TEXT NOT NULL, tool TEXT NOT NULL,
          status TEXT NOT NULL, demo INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS outcome_day ON outcomes(day);
        CREATE TABLE IF NOT EXISTS segments (
          id INTEGER PRIMARY KEY, trace TEXT NOT NULL, source TEXT NOT NULL, day TEXT NOT NULL,
          tool TEXT NOT NULL, base TEXT NOT NULL, latest TEXT NOT NULL, demo INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS segment_day ON segments(day);
        CREATE INDEX IF NOT EXISTS segment_last ON segments(trace,source,id DESC);
      `)
      this.db.prepare('INSERT OR IGNORE INTO coverage VALUES (1,?)').run(Date.now())
      this.coverageStart = Number(this.db.prepare('SELECT started FROM coverage WHERE id=1').get()!.started)
    } catch (error) {
      this.db.close()
      throw error
    }
  }

  close() {
    this.db.close()
  }

  // A retained, finished trace may receive a delayed meter after restart or dashboard eviction.
  finishedTool(traceId: string) {
    return this.db.prepare('SELECT tool FROM outcomes WHERE trace=?').get(traceKey(traceId))?.tool as
      | string
      | undefined
  }

  private append(
    key: string,
    source: string,
    tool: string,
    day: string,
    sample: UsageSummary,
    demo: boolean
  ) {
    const previous = this.db
      .prepare('SELECT id,day,tool,latest FROM segments WHERE trace=? AND source=? ORDER BY id DESC LIMIT 1')
      .get(key, source)
    const base = String(previous?.latest ?? '{}')
    const latest = JSON.stringify(advance(JSON.parse(base), sample, source))
    if (latest === base) return false
    if (previous && previous.day === day && previous.tool === tool) {
      this.db
        .prepare('UPDATE segments SET latest=?, demo=max(demo,?) WHERE id=?')
        .run(latest, Number(demo), previous.id)
    } else {
      this.db
        .prepare('INSERT INTO segments(trace,source,tool,day,base,latest,demo) VALUES (?,?,?,?,?,?,?)')
        .run(key, source, tool, day, base, latest, Number(demo))
    }
    return true
  }

  record(
    traceId: string,
    source: string,
    tool: string,
    now: number,
    usage?: UsageSummary,
    status?: Outcome,
    demo = false
  ) {
    const key = traceKey(traceId)
    const day = localDate(now)
    this.db.exec('BEGIN IMMEDIATE')
    try {
      if (status)
        this.db
          .prepare('INSERT OR IGNORE INTO outcomes VALUES (?,?,?,?,?,?)')
          .run(key, day, source, tool, status, Number(demo))
      const changed = usage && this.append(key, source, tool, day, usage, demo)
      this.db.exec('COMMIT')
      return changed
    } catch (error) {
      this.db.exec('ROLLBACK')
      throw error
    }
  }

  snapshot(traceId: string) {
    const rows = this.db
      .prepare(
        `
      SELECT latest FROM segments WHERE id IN (
        SELECT max(id) FROM segments WHERE trace=? GROUP BY source
      ) ORDER BY source
    `
      )
      .all(traceKey(traceId))
    let total: UsageSummary | undefined
    for (const row of rows) total = addUsage(total, JSON.parse(String(row.latest)))
    return total
  }

  daily(date = localDate()): DailyReport {
    const tools = new Map<string, DailyGroup>()
    const sources = new Map<string, DailyGroup>()
    const report: DailyReport = {
      date,
      today: localDate(),
      coverageStart: this.coverageStart,
      ...empty(),
      tools: [],
      sources: []
    }
    const targets = (tool: string, source: string) => [report, group(tools, tool), group(sources, source)]
    for (const row of this.db
      .prepare('SELECT source,tool,status,demo FROM outcomes WHERE day=?')
      .iterate(date)) {
      if (row.demo) report.demo = true
      for (const target of targets(String(row.tool), String(row.source))) target[row.status as Outcome]++
    }
    for (const row of this.db
      .prepare('SELECT source,tool,base,latest,demo FROM segments WHERE day=?')
      .iterate(date)) {
      if (row.demo) report.demo = true
      const delta = difference(JSON.parse(String(row.base)), JSON.parse(String(row.latest)))
      if (!Object.keys(delta).length) continue
      for (const target of targets(String(row.tool), String(row.source)))
        target.usage = addUsage(target.usage, delta)
    }
    report.tools = [...tools.values()]
    report.sources = [...sources.values()]
    return report
  }
}
