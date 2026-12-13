// Shared by the registry loader and the SDK. No executor or host runtime is required.
const roles = [
  'inbox',
  'insight',
  'library',
  'engineering',
  'observe',
  'platform',
  'batch',
  'release',
  'quality',
  'data',
  'feedback'
] as const
export type Role = (typeof roles)[number]
const languages = ['zh', 'en'] as const
type Language = (typeof languages)[number]
type ToolText = { name?: string; group?: string; description?: string }
export type ToolDisplay = Partial<Record<Language, ToolText>>
export type ActionDisplay = Partial<Record<Language, string>>
export type ActionOptions<R extends string> = { role?: R; display?: ActionDisplay }
export type RegisteredTool<R extends string = string> = {
  id: string
  name: string
  role: R
  group?: string
  display?: ToolDisplay
  actions: [string, string, number, ActionOptions<R>?][]
}

export const validRole = (value: unknown): value is Role =>
  typeof value === 'string' && roles.some((role) => role === value)
const text = (value: unknown, limit = 64): value is string =>
  typeof value === 'string' && !!value.trim() && value.length <= limit && !/[\x00-\x1f\x7f]/.test(value)
export const validGroup = (value: unknown): value is string =>
  text(value) && value.split('/').every((part) => !!part.trim())

function fields(value: unknown, allowed: readonly string[]): value is Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const keys = Object.keys(value)
  return !!keys.length && keys.every((key) => allowed.includes(key))
}

export function toolDisplay(value: unknown, id: string): ToolDisplay {
  const invalid = () => Error('工具展示信息无效 ' + id)
  if (!fields(value, languages)) throw invalid()
  const result: ToolDisplay = {}
  for (const locale of languages) {
    if (!Object.hasOwn(value, locale)) continue
    const labels = value[locale]
    if (!fields(labels, ['name', 'group', 'description'])) throw invalid()
    const clean: ToolText = {}
    for (const [key, label] of Object.entries(labels)) {
      if (key === 'group' && validGroup(label)) clean.group = label
      else if (key === 'name' && text(label)) clean.name = label
      else if (key === 'description' && text(label, 256)) clean.description = label
      else throw invalid()
    }
    result[locale] = Object.freeze(clean)
  }
  return Object.freeze(result)
}

export function actionDisplay(labels: unknown, op: string): ActionDisplay {
  const invalid = () => Error('操作展示信息无效 ' + op)
  if (!fields(labels, languages)) throw invalid()
  const clean: ActionDisplay = {}
  for (const locale of languages) {
    if (!Object.hasOwn(labels, locale)) continue
    const label = labels[locale]
    if (!text(label)) throw invalid()
    clean[locale] = label
  }
  return Object.freeze(clean)
}

export function actionOptions(value: unknown, op: string): ActionOptions<Role> {
  const invalid = () => Error('操作展示信息无效 ' + op)
  if (!fields(value, ['role', 'display'])) throw invalid()
  const options: ActionOptions<Role> = {}
  if (Object.hasOwn(value, 'role')) {
    if (!validRole(value.role)) throw invalid()
    options.role = value.role
  }
  if (Object.hasOwn(value, 'display')) options.display = actionDisplay(value.display, op)
  return options
}

// A later layer may fill in individual translations, but cannot rename an existing one.
export function mergeDisplay(tool: RegisteredTool, display: ToolDisplay) {
  const merged = (tool.display ??= {})
  for (const locale of languages) {
    const labels = display[locale]
    if (!labels) continue
    const target = (merged[locale] ??= {})
    for (const key of ['name', 'group', 'description'] as const) {
      const label = labels[key]
      if (label === undefined) continue
      if (target[key] !== undefined && target[key] !== label)
        throw Error('工具展示信息冲突 ' + tool.id + '.' + locale + '.' + key)
      target[key] = label
    }
  }
}

// Check after all layers have contributed translations and action roles.
export function checkDisplayNames(tools: Iterable<RegisteredTool>) {
  const names = new Set<string>()
  for (const tool of tools) {
    const roles = new Set([tool.role])
    for (const [, , , action] of tool.actions) if (action?.role) roles.add(action.role)
    for (const role of roles) {
      for (const locale of ['base', ...languages] as const) {
        const name = locale === 'base' ? tool.name : (tool.display?.[locale]?.name ?? tool.name)
        const key = role + '/' + locale + '/' + name.trim().toLowerCase()
        if (names.has(key)) throw Error('组内工具名称重复 ' + tool.id)
        names.add(key)
      }
    }
  }
}
