import { execFile, spawn, type ChildProcess } from 'node:child_process'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { isAbsolute, join, parse, resolve } from 'node:path'
import { maxResponseBytes, plannerMessages, type Model, type ModelInput, type ReportUsage } from './planner'

export type CommandModelOptions = {
  command: string
  cwd: string
  /** Supply fixed arguments and the temporary file path only. */
  args: (promptFile: string) => readonly string[]
  /** Optional dedicated home for persistent CLI settings. Defaults to a temporary home. */
  profile?: string
  timeoutMs?: number
  /** Decode a trusted CLI's JSON envelope. Only its measured metadata may be reported here. */
  parseResponse?: (response: unknown, reportUsage: ReportUsage) => unknown
}

export function commandEnvironment(temp: string, profile = temp) {
  const env: NodeJS.ProcessEnv = {
    TEMP: temp,
    TMP: temp,
    TMPDIR: temp,
    HOME: profile,
    USERPROFILE: profile,
    APPDATA: join(profile, 'AppData', 'Roaming'),
    LOCALAPPDATA: join(profile, 'AppData', 'Local'),
    XDG_CONFIG_HOME: join(profile, '.config')
  }
  for (const key of ['PATH', 'SystemRoot', 'LANG', 'LC_ALL', 'LC_CTYPE']) {
    if (process.env[key]) env[key] = process.env[key]
  }
  return env
}

async function stopTree(child: ChildProcess) {
  if (!child.pid) return
  if (process.platform === 'win32') {
    if (child.exitCode !== null || child.signalCode !== null) return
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
  } else {
    try {
      process.kill(-child.pid, 'SIGKILL')
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ESRCH') child.kill('SIGKILL')
    }
  }
}

async function invoke(
  options: CommandModelOptions,
  input: ModelInput,
  signal: AbortSignal,
  reportUsage: ReportUsage
) {
  signal.throwIfAborted()
  const temp = await mkdtemp(join(resolve(tmpdir()), 'carton-model-'))
  try {
    const file = join(temp, 'prompt.txt')
    const [system, user] = plannerMessages(input)
    const prompt = [system.content, '只返回规划结果。禁止读写文件、运行命令或调用工具。', user.content].join(
      '\n'
    )
    await writeFile(file, prompt, { mode: 0o600, flag: 'wx', signal })
    const args = options.args(file)
    signal.throwIfAborted()
    const child = spawn(options.command, args, {
      cwd: options.cwd,
      env: commandEnvironment(temp, options.profile),
      stdio: ['ignore', 'pipe', 'ignore'],
      shell: false,
      detached: process.platform !== 'win32',
      windowsHide: true
    })
    const chunks: Buffer[] = []
    let bytes = 0
    let stopping: Promise<void> | undefined
    const stop = () => {
      stopping ??= stopTree(child).finally(() => child.stdout.destroy())
    }
    const closed = new Promise<number | null>((resolve) => child.once('close', resolve))
    child.on('error', stop)
    child.stdout.on('error', stop)
    child.stdout.on('data', (chunk: Buffer) => {
      if (stopping) return
      bytes += chunk.byteLength
      if (bytes > maxResponseBytes) stop()
      else chunks.push(chunk)
    })
    signal.addEventListener('abort', stop, { once: true })
    const code = await closed
    signal.removeEventListener('abort', stop)
    await stopping
    signal.throwIfAborted()
    if (bytes > maxResponseBytes) return null
    if (stopping || code !== 0) throw Error('AI_UNAVAILABLE')
    try {
      const raw = new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks))
      const response: unknown = JSON.parse(raw)
      return options.parseResponse ? options.parseResponse(response, reportUsage) : response
    } catch {
      return null
    }
  } finally {
    await rm(temp, { recursive: true, force: true, maxRetries: 2 })
  }
}

function absolute(path: string) {
  // On Windows, a leading separator alone implicitly uses the current drive.
  return isAbsolute(path) && (process.platform !== 'win32' || parse(path).root.length > 1)
}

/** Only use a trusted, separately restricted planner. This transport is not a sandbox. */
export function createCommandModel(options: CommandModelOptions): Model {
  const { command, cwd, profile, args, parseResponse, timeoutMs = 20000 } = options
  if (!absolute(command) || !absolute(cwd) || (profile !== undefined && !absolute(profile)))
    throw Error('命令、工作目录和配置目录必须使用绝对路径')
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 2147483647)
    throw Error('命令模型超时无效')
  const active = new Map<Promise<unknown>, AbortSignal>()
  // plan() races the deadline against the model. A retry must not overlap the cancelled process.
  async function drain() {
    const cancelled = [...active].filter(([, signal]) => signal.aborted).map(([job]) => job)
    if (!cancelled.length) return
    let timer: NodeJS.Timeout | undefined
    try {
      await Promise.race([
        Promise.allSettled(cancelled),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(Error('AI_UNAVAILABLE')), 5000)
        })
      ])
    } finally {
      clearTimeout(timer)
    }
  }
  const model: Model = async (input, signal, reportUsage = () => {}) => {
    await drain()
    const job = invoke({ command, cwd, profile, args, parseResponse }, input, signal, reportUsage)
    active.set(job, signal)
    try {
      return await job
    } catch {
      throw Error('AI_UNAVAILABLE')
    } finally {
      active.delete(job)
    }
  }
  return Object.assign(model, { timeoutMs, drain })
}
