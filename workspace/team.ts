import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { z } from 'zod'
import type { ExecutorOptions } from '../executor'
import { levels } from '../executor/definitions'
import type { RegistryInput } from '../local/registry'
import type { Model } from './planner'

export { team } from '../team'

export type WorkspacePlugin = Partial<
  Pick<ExecutorOptions, 'tools' | 'flows' | 'levels' | 'credentials' | 'dryRun' | 'retentionDays'>
> & {
  registry?: RegistryInput
  model?: Model | null
}

const settings = z.strictObject({
  v: z.literal(1),
  levels: z.array(z.enum(levels)).optional(),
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
