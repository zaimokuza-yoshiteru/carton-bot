import type { Locale } from '../i18n'
import type { Notice, UsageSummary } from './activity'
import zh from '../locales/zh/desktop'
import en from '../locales/en/desktop'

export type AlertItem = {
  id: string
  taskId?: string
  level: Notice['level']
  title: string
  body: string
  time: number
  usage?: string
}
export type Appearance = { language: Locale; dark: boolean; avatar: 'grok' | 'pet' }
export type DesktopState = Appearance & {
  pet: boolean
  enabled: boolean
  progress: boolean
  quietUntil: number
  active: number
  waiting?: number
  history: AlertItem[]
  bubble?: AlertItem
  supported: boolean
  delivery: 'idle' | 'sent' | 'notAllowed' | 'unavailable' | 'failed'
}
export type DesktopBridge = {
  companion: boolean
  snapshot(): Promise<DesktopState>
  subscribe(listener: (state: DesktopState) => void): () => void
  onTask(listener: (taskId: string | null) => void): () => void
  hover(interactive: boolean): void
  showPet(): void
  showWorkspace(taskId?: string): void
  test(level: AlertItem['level']): void
  enable(value: boolean): void
  progress(value: boolean): void
  snooze(minutes: 0 | 15): void
  dismiss(): void
  appearance(value: Appearance): void
}
declare global {
  interface Window {
    cartonDesktop?: DesktopBridge
  }
}

export function usageLabel(usage: UsageSummary, language: Locale, detailed = false) {
  const format = (value: number) =>
    value.toLocaleString(language === 'zh' ? 'zh-CN' : 'en-US', { maximumFractionDigits: 6 })
  const words = language === 'zh' ? zh : en
  const parts = []
  const { inputTokens, outputTokens, totalTokens, acu } = usage
  if (totalTokens !== undefined) parts.push((usage.partial ? '≥ ' : '') + format(totalTokens) + ' tokens')
  if (detailed || totalTokens === undefined) {
    if (inputTokens !== undefined) parts.push(words.input + ' ' + format(inputTokens))
    if (outputTokens !== undefined) parts.push(words.output + ' ' + format(outputTokens))
  }
  if (acu !== undefined) parts.push(format(acu) + ' ACU')
  return parts.join(' · ')
}
