import { toolCount, toolsFor, type Role } from '../core/catalog'
import { messages } from '../i18n'
import zh from '../locales/zh/network'
import en from '../locales/en/network'

export const t = messages(zh, en)

export const traceCount = (count: number) => t(count === 1 ? 'trace' : 'traces', { count })
export const roleCount = (role: Role) => {
  const count = toolCount(toolsFor(role))
  return t(count === 1 ? 'oneTool' : 'tools', { count })
}
