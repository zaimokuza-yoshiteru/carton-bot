import type { ExecutorOptions } from '../executor'

export type WorkspacePlugin = Partial<
  Pick<ExecutorOptions, 'tools' | 'flows' | 'levels' | 'credentials' | 'dryRun' | 'retentionDays'>
>

// Composition root shared by the desktop and Node hosts. Register reviewed tools here.
// See docs/development.md. Never put credentials or machine-specific URLs in this file.
export const team: WorkspacePlugin = {
  tools: [],
  flows: [],
  levels: ['read']
}
