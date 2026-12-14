import { randomUUID } from 'node:crypto'
import { lstatSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { z } from 'zod'
import type { ExecutorOptions } from '../executor'
import type { DiagnosticProvider } from './diagnostics'
import type { HistoryProvider } from '../local/history'
import { levels } from '../executor/definitions'
import type { RegistryInput } from '../local/registry'
import type { Model } from './planner'
import type { AutomationDefinition } from './automation'

// Team modules can open clients at import time. Isolated demos and injected plugins skip them entirely.
export function defaultTeam(): WorkspacePlugin {
  return (require('../team') as typeof import('../team')).team
}

export type WorkspacePlugin = Partial<
  Pick<ExecutorOptions, 'tools' | 'flows' | 'levels' | 'credentials' | 'dryRun' | 'retentionDays' | 'errors'>
> & {
  registry?: RegistryInput
  history?: HistoryProvider
  diagnostics?: DiagnosticProvider
  model?: Model | null
  automations?: readonly AutomationDefinition[]
  // Only reviewed, static labels reach banners. Reporters send a code and an optional count.
  noticeLabels?: Record<string, Partial<Record<'zh' | 'en', string>>>
}

const settings = z.strictObject({
  v: z.literal(1),
  levels: z.array(z.enum(levels)).optional(),
  approvalRequired: z.boolean().optional(),
  dryRun: z.boolean().optional(),
  model: z.literal('off').optional()
})

export function personalSettings(home: string): z.infer<typeof settings> {
  try {
    return settings.parse(
      JSON.parse(readFileSync(join(home, 'workspace.json'), 'utf8').replace(/^\uFEFF/, ''))
    )
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { v: 1 }
    throw Error('无法读取 workspace.json，请检查文件权限、版本和设置项')
  }
}

export function saveApproval(home: string, approvalRequired: boolean) {
  const path = join(home, 'workspace.json')
  const file = lstatSync(path, { throwIfNoEntry: false })
  if (file && (!file.isFile() || file.nlink !== 1)) throw Error('请使用普通的 workspace.json 文件')
  // Read again to retain other settings edited since launch. Commit only a complete file.
  const next = { ...personalSettings(home), approvalRequired }
  const temp = join(home, '.workspace-' + randomUUID() + '.tmp')
  try {
    writeFileSync(temp, JSON.stringify(next, null, 2) + '\n', { mode: 0o600, flag: 'wx', flush: true })
    renameSync(temp, path)
  } catch (error) {
    rmSync(temp, { force: true })
    throw error
  }
}
