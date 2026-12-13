import type { Notice } from '../src/core/activity'
import { usageLabel, type AlertItem, type DesktopState } from '../src/core/desktop'
import zh from '../src/locales/zh/desktop'
import en from '../src/locales/en/desktop'
import type { WorkspacePlugin } from '../workspace/team'

// Electron forwards the localized NSError description. Never forward the raw string to the UI.
export function deliveryFailure(platform: string, reason: string) {
  return platform === 'darwin' && /UNErrorDomain\D*1(?!\d)/i.test(reason) ? 'notAllowed' : 'failed'
}

export type Preferences = Pick<DesktopState, 'enabled' | 'progress'>
type RecordItem = { id: string; time: number; level: AlertItem['level']; notice?: Notice }
type Delivery = (item: AlertItem, result: (status: DesktopState['delivery']) => void) => void
const clean = (text: string) =>
  text
    .replace(/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/g, ' ')
    .trim()
    .slice(0, 160)
const priority = (level: AlertItem['level']) => (level === 'failure' ? 2 : level === 'success' ? 1 : 0)

// A single queue owns delivery. The UI never needs to poll or replay a snapshot to trigger alerts.
export class AlertCenter {
  readonly state: DesktopState
  private history: RecordItem[] = []
  private queue: RecordItem[] = []
  private serial = 0
  private timer?: ReturnType<typeof setTimeout>
  private wake?: ReturnType<typeof setTimeout>
  private sending?: string
  private current?: RecordItem
  constructor(
    preferences: Preferences,
    supported: boolean,
    private readonly native: Delivery,
    private readonly changed: () => void,
    private readonly labels: WorkspacePlugin['noticeLabels'] = {}
  ) {
    this.state = {
      ...preferences,
      supported,
      language: 'zh',
      dark: false,
      avatar: 'grok',
      pet: false,
      quietUntil: 0,
      active: 0,
      history: [],
      delivery: supported ? 'idle' : 'unavailable'
    }
  }

  private describe({ id, time, level, notice }: RecordItem): AlertItem {
    const lang = this.state.language
    const t = lang === 'en' ? en : zh
    if (!notice)
      return {
        id,
        time,
        level,
        title: t.testTitle.replace('{kind}', t[level]),
        body: t[level === 'info' ? 'testInfo' : level === 'success' ? 'testSuccess' : 'testFailure']
      }
    const { phase, code, taskId, usage, count } = notice
    const title = t[phase === 'progress' ? 'running' : (phase ?? level)]
    const label = this.labels?.[code]?.[lang]
    const detail = label || (!phase || level === 'failure' ? code : '')
    const body = [
      notice.titles?.[lang] ?? notice.title,
      detail,
      count === undefined ? '' : t.count.replace('{count}', String(count))
    ]
      .filter(Boolean)
      .join(' · ')
    return { id, time, level, taskId, title, body: clean(body), usage: usage && usageLabel(usage, lang) }
  }
  refresh() {
    if (this.state.bubble && this.current) this.state.bubble = this.describe(this.current)
    this.state.history = this.history.map((row) => this.describe(row))
    this.changed()
  }

  receive(notice: Notice) {
    const record = { id: String(++this.serial), time: Date.now(), level: notice.level, notice }
    this.history.unshift(record)
    this.history.length = Math.min(20, this.history.length)
    const { enabled, progress, pet, quietUntil } = this.state
    if (enabled && quietUntil <= record.time && (notice.phase !== 'progress' || progress || pet)) {
      // Keep one pending update per task. A rapid completion replaces the start banner.
      const same = (row?: RecordItem) => row?.notice?.taskId === notice.taskId
      const previous = this.queue.find(same)
      const rich = (row?: RecordItem) =>
        row?.level === record.level && !row.notice?.automatic && notice.automatic
      if (same(this.current) && rich(this.current)) {
        if (this.current?.notice && notice.usage) {
          this.current.notice.usage = notice.usage
        }
        this.refresh()
        return
      }
      if (previous && rich(previous)) {
        if (previous.notice && notice.usage) previous.notice.usage = notice.usage
      } else if (!previous || priority(previous.level) <= priority(record.level)) {
        this.queue = this.queue.filter((row) => row !== previous)
        this.queue.push(record)
        this.queue.sort((a, b) => priority(b.level) - priority(a.level) || b.time - a.time)
        this.queue.length = Math.min(this.queue.length, 16)
      }
      if (
        pet &&
        this.state.bubble &&
        (priority(record.level) > priority(this.state.bubble.level) ||
          (same(this.current) && priority(record.level) >= priority(this.state.bubble.level)))
      ) {
        clearTimeout(this.timer)
        this.timer = undefined
      }
      if (!this.timer) this.timer = setTimeout(() => this.next(), pet ? 180 : 550)
    }
    this.refresh()
  }

  test(level: AlertItem['level']) {
    const row = { id: String(++this.serial), time: Date.now(), level }
    this.history.unshift(row)
    this.history.length = Math.min(20, this.history.length)
    clearTimeout(this.timer)
    this.deliver(row)
    this.refresh()
  }

  private next() {
    this.timer = undefined
    this.current = undefined
    this.state.bubble = undefined
    const item = this.queue.shift()
    if (item) this.deliver(item)
    this.changed()
  }

  private deliver(row: RecordItem) {
    this.current = row
    const alert = this.describe(row)
    if (this.state.pet) this.state.bubble = alert
    else if (this.state.supported) {
      this.sending = row.id
      this.state.delivery = 'idle'
      const result = (value: DesktopState['delivery']) => {
        if (this.sending !== row.id) return
        this.state.delivery = value
        this.changed()
      }
      try {
        this.native(alert, result)
      } catch {
        result('failed')
      }
    }
    this.timer = setTimeout(
      () => this.next(),
      this.state.pet ? (row.level === 'failure' ? 10000 : 5500) : 1500
    )
  }

  dismiss() {
    clearTimeout(this.timer)
    this.next()
  }

  private reset() {
    clearTimeout(this.timer)
    this.timer = undefined
    this.current = undefined
    this.queue = []
    this.state.bubble = undefined
  }
  mode(pet: boolean) {
    if (this.state.pet === pet) return
    clearTimeout(this.timer)
    this.timer = undefined
    this.current = undefined
    this.state.bubble = undefined
    this.state.pet = pet
    if (this.queue.length) this.timer = setTimeout(() => this.next(), pet ? 180 : 550)
    this.changed()
  }
  enable(value: boolean) {
    this.state.enabled = value
    if (!value) this.reset()
    this.snooze(0)
  }
  snooze(minutes: 0 | 15) {
    clearTimeout(this.wake)
    this.state.quietUntil = 0
    if (minutes) {
      this.reset()
      this.state.quietUntil = Date.now() + minutes * 60000
      this.wake = setTimeout(() => this.snooze(0), minutes * 60000)
    }
    this.changed()
  }
  close() {
    clearTimeout(this.wake)
    this.reset()
    this.sending = undefined
  }
}
