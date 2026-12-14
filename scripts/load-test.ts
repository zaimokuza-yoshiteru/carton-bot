import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { start } from '../local/server'
import assert from 'node:assert/strict'
import { createReporter } from '../integrations/client'

async function main() {
  const home = mkdtempSync(join(tmpdir(), 'carton-load-'))
  // Exercise only the public fixtures even in a shell configured for a private deployment.
  const service = await start({ home, port: 0, template: true, config: null })
  const app = service.monitor
  const now = Date.now()
  const short = (value: number) => Math.round(value * 10) / 10
  try {
    const report = createReporter('tool_runner', { home, port: new URL(service.url).port })
    const before = performance.now()
    let index = 0
    for (let tick = 0; tick < 86400; tick++) {
      for (const [id, seconds] of [
        ['teams_feed', 2],
        ['outlook_feed', 5]
      ] as const) {
        if (tick % seconds === 0) {
          app.accept(
            {
              v: 1,
              kind: 'poll',
              source: id,
              eventId: 'poll_' + index++,
              level: 'info',
              code: 'POLL_OK',
              count: 0,
              durationMs: 16
            },
            now + tick * 1000
          )
        }
      }
      if (tick % 60 === 0) {
        app.maintain(now + tick * 1000)
        app.journal.flush()
      }
    }
    app.maintain(now + 86400000)
    app.journal.flush()
    const elapsed = short(performance.now() - before)
    assert.equal(index, 60480)
    assert.equal(app.version, 0)
    assert.equal(app.tasks.size, 0)
    console.log({
      simulatedDayPolls: index,
      processMs: elapsed,
      stateUpdates: app.version,
      logBytes: app.journal.info().bytes,
      rememberedIds: app.seen.size
    })
    const timings = []
    const httpStart = performance.now()
    for (let task = 0; task < 80; task++) {
      for (let seq = 1; seq <= 24; seq++) {
        const begin = performance.now()
        await report.step(
          'case_' + task,
          seq,
          'kibana.search',
          seq === 24 && task < 40 ? 'completed' : 'running',
          'QUERY_OK',
          15
        )
        timings.push(performance.now() - begin)
      }
    }
    const total = short(performance.now() - httpStart)
    const full = Buffer.byteLength(JSON.stringify(app.snapshot('', -1)))
    const since = app.version
    await report.step('case_79', 25, 'kibana.search', 'running', 'QUERY_OK', 12)
    const delta = Buffer.byteLength(JSON.stringify(app.snapshot(app.session, since)))
    timings.sort((left, right) => left - right)
    assert.equal(app.tasks.size, 80)
    assert.equal(app.snapshot(app.session, app.version), null)
    console.log({
      httpSteps: timings.length,
      totalMs: total,
      p95ms: short(timings[Math.floor(timings.length * 0.95)]),
      tasks: app.tasks.size,
      fullBytes: full,
      oneChangeBytes: delta
    })
  } finally {
    await service.close()
    rmSync(home, { recursive: true, force: true, maxRetries: 3 })
  }
}

main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
