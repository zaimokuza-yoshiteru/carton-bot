import { active, delay, last, update, taskLabel, type State, type Task } from './runtime'

import { roleByNode, roles, type Connector } from './catalog'

export function owner(task: Task) {
  return roleByNode.get(pathFor(task, false).at(-1) ?? '')
}

export function signal(task: Task) {
  const role = owner(task)
  return role ? roles[role].tone : '#797770'
}

export function workload(tasks: Task[]) {
  const running = tasks.filter((task) => last(task).status === 'running').length
  const held = tasks.length - running
  const needs = tasks.some((task) => last(task).status === 'failed')
    ? '待处理'
    : tasks.some((task) => taskLabel(task) === '等待中')
      ? '等待中'
      : '待确认'
  if (running && held) return running + ' 运行 · ' + held + ' ' + needs
  if (held) return held + ' 项' + needs
  return running > 1 ? running + ' 项并行' : running ? '1 项运行中' : '空闲'
}

export function previewTools(tools: Connector[], groups: Map<string, Task[]>, selected: string) {
  if (tools.length <= 3) return tools
  const score = (id: string) => (id === selected ? 2 : groups.has(id) ? 1 : 0)
  const pinned = tools.toSorted((first, second) => score(second.id) - score(first.id)).slice(0, 2)
  return tools.filter((tool) => pinned.includes(tool))
}

export function pathFor(task: Task, system: boolean) {
  const path: string[] = []
  for (const event of task.events) {
    const node = system ? 'stage' + task.steps[event.index].stage : event.nodeId
    if (node !== 'bot' && path.at(-1) !== node) path.push(node)
  }
  return path
}

export function traffic(
  tasks: Task[],
  selected: ReadonlySet<string>,
  system: boolean,
  lingering?: ReadonlySet<string>
) {
  const groups = new Map<string, Task[]>()
  for (const task of tasks) {
    if (!active(task) && !selected.has(task.id) && !lingering?.has(task.id)) continue
    const node = pathFor(task, system).at(-1) ?? 'bot'
    const group = groups.get(node) ?? []
    if (selected.has(task.id)) group.unshift(task)
    else group.push(task)
    groups.set(node, group)
  }
  return groups
}

export const cadence = 1450

export function demoFrames(start: number) {
  let state: State = { version: 1, paused: false, next: 428, tasks: [] }
  const frames: State[] = []
  for (let index = 0; index < 17; index++) {
    const now = start + index * delay
    state = update(state, { type: 'tick' }, now)
    if (index === 0 || index === 6) {
      state = update(state, { type: 'launch', scenario: index === 0 ? 'parallel' : 'workflows' }, now)
    }
    for (const task of state.tasks) {
      const event = last(task)
      if (event.status === 'waiting' && event.timestamp < now) {
        state = update(state, { type: 'accept', id: task.id, eventId: event.eventId }, now)
      }
    }
    frames.push({
      ...state,
      tasks: state.tasks.map((task) => ({
        ...task,
        events: task.events.map((event) => ({
          ...event,
          timestamp: start + ((event.timestamp - start) / delay) * cadence
        }))
      }))
    })
  }
  return frames
}
