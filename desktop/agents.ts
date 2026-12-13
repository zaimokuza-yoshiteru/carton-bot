// Optional host for trusted, long-running collectors on the same computer.
import { execFile, spawn, type ChildProcess } from 'node:child_process'
import { lstatSync, readFileSync } from 'node:fs'
import { dirname, isAbsolute, join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { z } from 'zod'

const absolute = z
  .string()
  .min(1)
  .max(4096)
  .refine((value) => !value.includes('\0') && isAbsolute(value))
const configSchema = z.strictObject({
  v: z.literal(1),
  agents: z
    .array(
      z.strictObject({
        id: z
          .string()
          .regex(/^[a-z][a-z0-9_-]{0,47}$/)
          .refine((id) => id !== 'system'),
        command: absolute,
        args: z
          .array(
            z
              .string()
              .max(4096)
              .refine((arg) => !arg.includes('\0'))
          )
          .max(64)
          .default([]),
        cwd: absolute.optional()
      })
    )
    .max(16)
})
type Agent = z.output<typeof configSchema>['agents'][number]
type Diagnostic = (code: string, level: 'info' | 'warn' | 'error', extra: { source: string }) => void

export function readAgents(home: string): Agent[] {
  const file = join(home, 'agents.json')
  const stats = lstatSync(file)
  if (!stats.isFile() || stats.nlink !== 1 || stats.size > 64 * 1024 || !lstatSync(home).isDirectory()) {
    throw Error('agents.json 必须是独立的本机文件，且不超过 64 KiB')
  }
  if (process.platform !== 'win32' && (stats.uid !== process.getuid?.() || (stats.mode & 0o077) !== 0)) {
    throw Error('请确认 agents.json 归当前用户所有，并将权限设为 0600')
  }
  const parsed = configSchema.safeParse(JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, '')))
  if (!parsed.success) throw Error('请检查 agents.json 的版本、名称、命令绝对路径和参数')
  const { agents } = parsed.data
  if (new Set(agents.map((agent) => agent.id)).size !== agents.length) throw Error('执行器 ID 重复')
  return agents
}

// Do not forward API keys, NODE_OPTIONS, or Electron command-line flags.
function agentEnvironment(url: string) {
  const env: NodeJS.ProcessEnv = { CARTON_URL: url }
  for (const key of [
    'PATH',
    'HOME',
    'USERPROFILE',
    'APPDATA',
    'LOCALAPPDATA',
    'SystemRoot',
    'TEMP',
    'TMP',
    'TMPDIR',
    'LANG',
    'NODE_USE_SYSTEM_CA',
    'NODE_EXTRA_CA_CERTS'
  ]) {
    if (process.env[key]) env[key] = process.env[key]
  }
  return env
}

async function stopTree(child: ChildProcess) {
  if (!child.pid) return
  if (process.platform === 'win32') {
    if (child.exitCode !== null || child.signalCode !== null) return
    // Killing the parent first leaves taskkill unable to find its descendants.
    const taskkill = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'taskkill.exe')
    await new Promise<void>((resolve) => {
      execFile(
        taskkill,
        ['/PID', String(child.pid), '/T', '/F'],
        { windowsHide: true, timeout: 3000 },
        (error) => {
          if (error && child.exitCode === null && child.signalCode === null) child.kill()
          resolve()
        }
      )
    })
    return
  }
  // The child has its own process group. Clean up remaining workers on crash too.
  try {
    const group = -child.pid
    process.kill(group, 'SIGTERM')
    for (let i = 0; i < 20; i++) {
      await sleep(100)
      process.kill(group, 0)
    }
    process.kill(group, 'SIGKILL')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ESRCH') throw error
  }
}

export function restartDelay(failures: number) {
  return failures >= 6 ? null : 5000 * 2 ** (failures - 1)
}

async function watch(agent: Agent, url: string, report: Diagnostic, signal: AbortSignal) {
  let failures = 0
  const extra = { source: agent.id }
  while (!signal.aborted) {
    const started = Date.now()
    try {
      const child = spawn(agent.command, agent.args, {
        cwd: agent.cwd ?? dirname(agent.command),
        env: agentEnvironment(url),
        shell: false,
        windowsHide: true,
        detached: process.platform !== 'win32',
        stdio: 'ignore'
      })
      child.on('error', () => report('AGENT_PROCESS_ERROR', 'error', extra))
      child.once('spawn', () => report('AGENT_STARTED', 'info', extra))
      await new Promise<void>((resolve) => {
        const done = () => {
          signal.removeEventListener('abort', done)
          child.removeListener('close', done)
          resolve()
        }
        child.once('close', done)
        signal.addEventListener('abort', done, { once: true })
      })
      await stopTree(child)
    } catch {
      report('AGENT_HOST_ERROR', 'error', extra)
      return
    }
    if (signal.aborted) {
      report('AGENT_STOPPED', 'info', extra)
      return
    }
    failures = Date.now() - started > 60_000 ? 1 : failures + 1
    const delay = restartDelay(failures)
    if (delay === null) {
      report('AGENT_DISABLED', 'error', extra)
      return
    }
    report('AGENT_RESTARTING', 'warn', extra)
    await sleep(delay, undefined, { signal }).catch(() => {})
  }
}

export function supervise(agents: Agent[], url: string, report: Diagnostic) {
  const controller = new AbortController()
  const jobs = agents.map((agent) => watch(agent, url, report, controller.signal))
  return async () => {
    controller.abort()
    await Promise.all(jobs)
  }
}
