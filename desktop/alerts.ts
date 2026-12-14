import type { Notice } from '../src/core/activity'
import type { DailyReport, DailyTotals } from '../src/core/usage-report'
import { usageLabel, type AlertItem, type DesktopState } from '../src/core/desktop'
import zh from '../src/locales/zh/desktop'
import en from '../src/locales/en/desktop'
import type { WorkspacePlugin } from '../workspace/team'
import type { ApprovalNotice } from '../workspace/assistant'

// Electron forwards the localized NSError description. Never forward the raw string to the UI.
export function deliveryFailure(platform: string, reason: string) {
  return platform === 'darwin' && /UNErrorDomain\D*1(?!\d)/i.test(reason) ? 'notAllowed' : 'failed'
}

export type Preferences = Pick<DesktopState, 'enabled' | 'progress'> &
  Partial<Pick<DesktopState, 'snap' | 'autoHide' | 'daily'>>
export type ReviewEvent = ApprovalNotice
type Summary = DailyTotals & Pick<DailyReport, 'date' | 'demo'> & { pending: number }
type RecordItem = {
  id: string
  time: number
  level: AlertItem['level']
  notice?: Notice
  review?: Pick<ReviewEvent, 'taskId' | 'expiresAt'> & { automation: boolean }
  summary?: Summary
}
type Delivery = (item: AlertItem, result: (status: DesktopState['delivery']) => void) => void
const clean = (text: string) =>
  text
    .replace(/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/g, ' ')
    .trim()
    .slice(0, 160)
const priority = (item: RecordItem) =>
  item.review ? 3 : item.level === 'failure' ? 2 : item.level === 'success' ? 1 : 0

function summaryCard(
  report: Summary,
  language: DesktopState['language'],
  time = Date.now(),
  id = 'preview'
): AlertItem {
  const t = language === 'en' ? en : zh
  const { date, completed, failed, blocked, rejected, pending, usage } = report
  const body = t.totals
    .replace('{done}', String(completed))
    .replace('{failed}', String(failed))
    .replace('{blocked}', String(blocked))
    .replace('{rejected}', String(rejected))
  return {
    id,
    time,
    template: 'summary',
    level: 'info',
    date,
    title: t.summary + ' · ' + date.slice(5),
    body: [report.demo && t.demoData, body, pending ? t.pending.replace('{count}', String(pending)) : '']
      .filter(Boolean)
      .join(' · '),
    usage: clean(usageLabel(usage, language)) || undefined
  }
}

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
  private expires?: ReturnType<typeof setTimeout>
  private pending = new Map<string, RecordItem>()
  private session?: string

  constructor(
    preferences: Preferences,
    supported: boolean,
    private readonly native: Delivery,
    private readonly changed: () => void,
    private readonly labels: WorkspacePlugin['noticeLabels'] = {}
  ) {
    this.state = {
      edge: null,
      snap: false,
      autoHide: true,
      ...preferences,
      supported,
      language: 'zh',
      dark: false,
      avatar: 'grok',
      pet: false,
      quietUntil: 0,
      active: 0,
      history: [],
      pending: [],
      delivery: supported ? 'idle' : 'unavailable'
    }
  }

  private describe({ id, time, level, notice, review, summary }: RecordItem): AlertItem {
    const lang = this.state.language
    const t = lang === 'en' ? en : zh
    if (summary) return summaryCard(summary, lang, time, id)
    if (review)
      return {
        id,
        time,
        level,
        template: 'approval',
        title: t.approval,
        taskId: review.taskId,
        expiresAt: review.expiresAt,
        body: clean(
          notice?.titles?.[lang] ?? notice?.title ?? (review.automation ? t.reviewAutomation : t.reviewChat)
        )
      }
    if (!notice)
      return {
        id,
        time,
        level,
        template: 'message',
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
    const template = phase && level === 'info' ? 'progress' : 'message'
    return {
      id,
      time,
      level,
      taskId,
      title,
      template,
      routine: phase === 'progress',
      body: clean(body),
      usage: usage && clean(usageLabel(usage, lang))
    }
  }

  refresh() {
    if (this.state.bubble && this.current) this.state.bubble = this.describe(this.current)
    this.state.history = this.history.map((row) => this.describe(row))
    this.state.pending = [...this.pending.values()].map((row) => this.describe(row))
    this.changed()
  }

  // Bind the privileged dashboard once. The companion can request navigation,
  // but never receives session IDs, decision IDs, inputs or approval commands.
  bindSession(id: string) {
    if (!this.session && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id)) this.session = id
  }

  // This entry is exclusively called by trusted workspace callbacks. The v1
  // 'waiting' status or CONFIRM_REQUIRED code alone can never create a review.
  approval({ sessionId, taskId, expiresAt }: ReviewEvent) {
    const automation = sessionId === 'automation'
    if (!automation && sessionId !== this.session) return
    const previous = this.pending.get(taskId)
    if (previous?.review?.automation !== undefined && previous.review.automation !== automation) return
    if (previous?.review?.expiresAt === expiresAt) return
    this.pending.delete(taskId)
    if (Number.isSafeInteger(expiresAt) && expiresAt > Date.now()) {
      const waiting = this.history.find(
        (item) =>
          item.notice?.taskId === taskId &&
          item.notice.phase === 'waiting' &&
          item.notice.automatic &&
          item.notice.code === 'CONFIRM_REQUIRED'
      )
      // The application reports a normal wait immediately before it issues the review.
      if (waiting) this.history = this.history.filter((item) => item !== waiting)
      this.queue = this.queue.filter((item) => item.notice?.taskId !== taskId || item.level !== 'info')
      const row: RecordItem = {
        id: String(++this.serial),
        time: Date.now(),
        level: 'info',
        review: { automation, taskId, expiresAt },
        notice: waiting?.notice
      }
      this.pending.set(taskId, row)
      if (this.enabled()) this.enqueue(row)
    }
    this.prune()
  }

  review(id: string) {
    const review = [...this.pending.values()].find((row) => row.id === id)?.review
    if (review && review.expiresAt > Date.now())
      return { taskId: review.taskId, automation: review.automation }
  }

  private prune() {
    clearTimeout(this.expires)
    const now = Date.now()
    let earliest = Infinity
    for (const [key, row] of this.pending) {
      if (row.review!.expiresAt <= now) this.pending.delete(key)
      else earliest = Math.min(earliest, row.review!.expiresAt)
    }
    if (Number.isFinite(earliest))
      this.expires = setTimeout(() => this.prune(), Math.min(2147483647, earliest - now))
    this.queue = this.queue.filter((row) => !row.review || this.review(row.id))
    if (this.current?.review && !this.review(this.current.id)) this.dismiss()
    this.refresh()
  }

  summary(report: DailyReport, preview = false) {
    const { date, completed, failed, rejected, blocked, usage, demo } = report
    const summary = { date, completed, failed, rejected, blocked, usage, demo, pending: this.pending.size }
    if (preview) return summaryCard(summary, this.state.language)
    const row: RecordItem = { id: String(++this.serial), time: Date.now(), level: 'info', summary }
    this.remember(row)
    if (this.enabled()) this.enqueue(row)
    this.refresh()
  }

  private enabled() {
    return this.state.enabled && this.state.quietUntil <= Date.now()
  }

  private remember(record: RecordItem) {
    this.history.unshift(record)
    this.history.length = Math.min(20, this.history.length)
  }

  private enqueue(record: RecordItem) {
    this.queue.push(record)
    this.queue.sort((a, b) => priority(b) - priority(a) || b.time - a.time)
    this.queue.length = Math.min(this.queue.length, 16)
    if (
      this.state.pet &&
      this.current &&
      (priority(record) > priority(this.current) ||
        (record.notice &&
          this.current.notice?.taskId === record.notice.taskId &&
          priority(record) >= priority(this.current)))
    ) {
      clearTimeout(this.timer)
      this.timer = undefined
    }
    if (!this.timer) this.timer = setTimeout(() => this.next(), this.state.pet ? 180 : 550)
  }

  receive(notice: Notice) {
    const record = { id: String(++this.serial), time: Date.now(), level: notice.level, notice }
    this.remember(record)
    const { progress, pet } = this.state
    if (this.enabled() && (notice.phase !== 'progress' || progress || pet)) {
      // Keep one pending update per task. A rapid completion replaces the start banner.
      const same = (row?: RecordItem) => !row?.review && row?.notice?.taskId === notice.taskId
      const previous = this.queue.find(same)
      const rich = (row?: RecordItem) =>
        row?.level === record.level && !row.notice?.automatic && notice.automatic
      if (same(this.current) && rich(this.current)) {
        if (this.current?.notice && notice.usage) this.current.notice.usage = notice.usage
      } else if (previous && rich(previous)) {
        if (previous.notice && notice.usage) previous.notice.usage = notice.usage
      } else if (!previous || priority(previous) <= priority(record)) {
        this.queue = this.queue.filter((row) => row !== previous)
        this.enqueue(record)
      }
    }
    this.refresh()
  }

  test(level: AlertItem['level']) {
    const row = { id: String(++this.serial), time: Date.now(), level }
    this.remember(row)
    clearTimeout(this.timer)
    this.deliver(row)
    this.refresh()
  }

  private next() {
    this.timer = undefined
    this.current = undefined
    this.state.bubble = undefined
    let item = this.queue.shift()
    while (item?.review && !this.review(item.id)) item = this.queue.shift()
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
      this.state.pet ? (row.review || row.summary || row.level === 'failure' ? 10000 : 5500) : 1500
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
    clearTimeout(this.expires)
    this.pending.clear()
    this.reset()
    this.sending = undefined
  }
}
