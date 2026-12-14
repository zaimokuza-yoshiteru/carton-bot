import type { Locale } from '../i18n'
import { metersOf, type Notice, type UsageSummary } from './activity'
import zh from '../locales/zh/desktop'
import en from '../locales/en/desktop'

export type AlertItem = {
  id: string
  template?: 'message' | 'progress' | 'approval' | 'summary'
  routine?: boolean
  taskId?: string
  expiresAt?: number
  date?: string
  level: Notice['level']
  title: string
  body: string
  time: number
  usage?: string
}
export type Appearance = { language: Locale; dark: boolean; avatar: 'grok' | 'pet' }
export type PetDrag = {
  dx: number
  dy: number
  phase: 'move' | 'drop' | 'cancel'
  /** Signed horizontal distance from the face center to the grabbed point on the handle. */
  gripX?: number
}
export type DesktopState = Appearance & {
  pet: boolean
  edge: 'left' | 'right' | null
  anchor?: { x: number; y: number }
  snap: boolean
  autoHide: boolean
  daily?: { enabled: boolean; time: string }
  pending: AlertItem[]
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
  bindSession(session: string): void
  onReview(listener: (automation: boolean, taskId: string) => void): () => void
  onSummary(listener: (date: string) => void): () => void
  review(id: string): void
  showSummary(date: string): void
  preview(): Promise<AlertItem | undefined>
  schedule(enabled: boolean, time: string): void
  snap(value: boolean): void
  movePet(value: PetDrag): void
  autoHide(value: boolean): void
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
  const meters = metersOf(usage)
  for (const meter of meters) {
    const distinguish =
      meter.source && meters.some((other) => other.unit === meter.unit && other.source !== meter.source)
    parts.push((distinguish ? meter.source + ' ' : '') + format(meter.amount) + ' ' + meter.unit)
  }
  return parts.join(' · ')
}

/** Navigation requests carry no authority. Approval and summary targets are checked by the host. */
export function openAlert(bridge: DesktopBridge, item: AlertItem) {
  if (item.template === 'approval') bridge.review(item.id)
  else if (item.date) bridge.showSummary(item.date)
  else if (item.taskId) bridge.showWorkspace(item.taskId)
  else bridge.dismiss()
}
