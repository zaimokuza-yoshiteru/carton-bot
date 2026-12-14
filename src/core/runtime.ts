import { catalog } from './catalog'
import type { UsageSummary } from './activity'
import {
  plan,
  scenarios,
  repo,
  revision,
  type Launch,
  type Scenario,
  type Step
} from '../simulator/scenarios'

import { messages } from '../i18n'
import zh from '../locales/zh/core'
import en from '../locales/en/core'
const t = messages(zh, en)

export const labels = {
  get running() {
    return t('running')
  },
  get waiting() {
    return t('waiting')
  },
  get completed() {
    return t('completed')
  },
  get failed() {
    return t('failed')
  },
  get blocked() {
    return t('blocked')
  },
  get rejected() {
    return t('rejected')
  }
}
export type Status = keyof typeof labels
export type Trace = {
  version: 1
  eventId: string
  code?: string
  source?: string
  durationMs?: number
  sequence: number
  taskId: string
  timestamp: number
  nodeId: string
  index: number
  op: string
  status: Status
  type: string
  title: string
  summary: string
  wait?: { polls: number; elapsedMs: number }
}
export type Task = ReturnType<typeof plan> & {
  id: string
  scenario: Scenario | 'external'
  traceId?: string
  imported?: boolean
  // Reviewed, static automation label supplied by the host. Never accepted from an event.
  taskTitle?: { zh: string; en: string }
  usage?: UsageSummary
  truncated?: boolean
  number: number
  events: Trace[]
}
export type State = { version: 1; paused: boolean; next: number; tasks: Task[] }
export type Command =
  | { type: 'launch'; scenario: Launch }
  | { type: 'pause' | 'resume' }
  | { type: 'accept' | 'reject' | 'retry'; id: string; eventId: string }
export type Bridge = {
  snapshot(): Promise<State>
  subscribe(callback: (state: State) => void): () => void
  send(command: Command): void
}

export const last = (task: Task) => task.events[task.events.length - 1]
export function externalStatus(status: Status, code?: string) {
  if (status === 'failed') return t('failedExternal')
  if (status === 'waiting' && code !== 'CONFIRM_REQUIRED') return t('waitingExternal')
  return labels[status]
}
export function taskLabel(task: Task) {
  const event = last(task)
  if (task.scenario === 'external')
    return externalStatus(event.status, event.code ?? event.summary.split(' · ')[0])
  return labels[event.status]
}
export const active = (task: Task) =>
  ['running', 'waiting'].includes(last(task).status) ||
  (task.scenario !== 'external' && last(task).status === 'failed')
export const delay = 3200

function record(
  task: Task,
  index: number,
  timestamp: number,
  status: Status,
  type: string,
  summary?: string,
  title?: string
): Task {
  const step = task.steps[index]
  const sequence = task.events.length + 1
  const event: Trace = {
    version: 1,
    eventId: task.id + ':' + sequence,
    sequence,
    taskId: task.id,
    timestamp,
    index,
    status,
    type,
    nodeId: catalog.get(step.op)!.connector.id,
    op: step.op,
    summary: summary ?? step.summary,
    title: title ?? step.title
  }
  return { ...task, events: [...task.events, event] }
}

function enter(task: Task, index: number, now: number) {
  const step = task.steps[index]
  const kind = catalog.get(step.op)!.capability.kind
  if (kind === 'approval') {
    const consent = task.events.at(-1)
    if (consent?.type !== 'approval.granted' || consent.summary !== scope(task)) {
      return record(task, index, now, 'blocked', 'policy.denied', '缺少本次操作的确认', '策略拦截')
    }
  }
  if (step.op === 'bot.confirm') return record(task, index, now, 'waiting', 'approval.requested')
  if (step.fault === 'conflict')
    return record(
      task,
      index,
      now,
      'blocked',
      'policy.denied',
      '提交已变更为 b34de56，原确认失效。未执行批准，请重新审阅。',
      '版本已变更'
    )
  return record(task, index, now, 'running', kind + '.started')
}

const scope = (task: Task) => task.confirmation?.scope ?? repo + ' · #' + task.number + ' · ' + revision
const failures = {
  offline: '会话已过期，重新连接后恢复采集。',
  timeout: '推理超时，保留上下文并等待重试。',
  delivery: '已核验批准，回复发送失败。重试只会补发消息。'
}

function advance(task: Task, now: number) {
  const current = last(task)
  if (current.status !== 'running' || now - current.timestamp < delay) return task
  const step: Step = task.steps[current.index]
  if (step.fault && step.fault !== 'conflict' && current.type !== 'step.retry') {
    return record(
      task,
      current.index,
      now,
      'failed',
      'step.failed',
      failures[step.fault],
      step.title + '失败'
    )
  }
  if (current.index + 1 === task.steps.length) {
    return record(task, current.index, now, 'completed', 'task.completed', task.result, '任务已完成')
  }
  return enter(task, current.index + 1, now)
}

function createTask(number: number, scenario: Scenario, now: number) {
  return enter({ ...plan(scenario, number), id: 'CB-' + number, scenario, number, events: [] }, 0, now)
}

export function initialState(now: number): State {
  function seed(number: number, scenario: Scenario, progress: number, offset: number) {
    const start = now - offset - progress * delay
    let task = createTask(number, scenario, start)
    for (let index = 1; index <= progress; index++) task = advance(task, start + index * delay)
    return task
  }
  return {
    version: 1,
    paused: false,
    next: 429,
    tasks: [seed(428, 'pr', 4, 200), seed(427, 'issue', 1, 1400), seed(426, 'mail', 4, 125000)]
  }
}

export function update(state: State, command: Command | { type: 'tick' }, now: number): State {
  if (command.type === 'pause' || command.type === 'resume') {
    return { ...state, paused: command.type === 'pause' }
  }
  if (state.paused) return state
  if (command.type === 'launch') {
    const batch: Scenario[] =
      command.scenario === 'parallel'
        ? ['pr', 'mail', 'issue']
        : command.scenario === 'workflows'
          ? ['deploy', 'logs', 'batch']
          : [command.scenario]
    if (
      batch.some((id) => !Object.hasOwn(scenarios, id)) ||
      state.tasks.filter(active).length + batch.length > 30
    )
      return state
    const added = batch.map((scenario, index) => createTask(state.next + index, scenario, now))
    const tasks = [...added, ...state.tasks]
    let finished = 0
    return {
      ...state,
      next: state.next + batch.length,
      tasks: tasks.filter((task) => active(task) || ++finished <= 60)
    }
  }
  const tasks = state.tasks.map((task) => {
    if (command.type === 'tick') return advance(task, now)
    const event = last(task)
    if (!('id' in command) || task.id !== command.id || event.eventId !== command.eventId) return task
    if (command.type === 'retry' && event.status === 'failed') {
      return record(
        task,
        event.index,
        now,
        'running',
        'step.retry',
        '正在重试：' + task.steps[event.index].title
      )
    }
    if (event.status !== 'waiting') return task
    if (command.type === 'reject')
      return record(
        task,
        event.index,
        now,
        'rejected',
        'approval.rejected',
        '已拒绝，后续步骤已停止。',
        '用户拒绝'
      )
    if (command.type === 'accept') {
      const accepted = record(task, event.index, now, 'running', 'approval.granted', scope(task), '确认通过')
      return enter(accepted, event.index + 1, now)
    }
    return task
  })
  return tasks.every((task, index) => task === state.tasks[index]) ? state : { ...state, tasks }
}

export function createRuntime(seed: State, save: (state: State) => void) {
  let state = seed
  return {
    snapshot: () => state,
    send(command: Command | { type: 'tick' }) {
      const next = update(state, command, Date.now())
      if (next === state) return
      save(next)
      state = next
    }
  }
}
