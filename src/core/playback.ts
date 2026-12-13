import { active, last, type Status, type Task } from './runtime'

const stepMs = 1200
const terminalMs = 4000
const maxPending = 5

type Cursor = { sequence: number; status: Status; shownAt?: number }

export type Playback = {
  tasks: Task[]
  replaying: boolean
  lingering: ReadonlySet<string>
  nextAt?: number
  cursors: ReadonlyMap<string, Cursor>
  hidden: boolean
  resumedAt?: number
}

// Derive only the network frame. The server's bounded event window is the queue:
// cursors use seq because array indices move when the oldest step is evicted.
export function playback(
  previous: Playback | undefined,
  tasks: Task[],
  now: number,
  hidden = false
): Playback {
  const cursors = new Map<string, Cursor>()
  const lingering = new Set<string>()
  const resumedAt = previous?.hidden && !hidden ? now : previous?.resumedAt
  let next = Infinity
  let replaying = false

  const frames = tasks.map((task) => {
    const latest = last(task)
    const before = previous?.cursors.get(task.id)
    const reset = !previous || hidden || previous.hidden || (before && before.sequence > latest.sequence)
    const cutoff =
      resumedAt === undefined ? 0 : task.events.findLastIndex((item) => item.timestamp < resumedAt) + 1
    if (reset || cutoff === task.events.length) {
      cursors.set(task.id, { sequence: latest.sequence, status: latest.status })
      return task
    }

    const current = before ? task.events.findIndex((event) => event.sequence === before.sequence) : -1
    const readyAt = before?.shownAt === undefined ? now : before.shownAt + stepMs
    const end = task.events.length - 1
    let index = current
    if (current < cutoff || readyAt <= now) {
      // Show a fresh trace's first step, then shed old intermediate frames in a burst.
      index = before ? Math.max(Math.min(current + 1, end), cutoff, end - maxPending + 1) : cutoff
    }
    const event = task.events[index]
    const shownAt = current === index && before?.status === event.status ? before.shownAt : now
    cursors.set(task.id, { sequence: event.sequence, status: event.status, shownAt })
    if (index < end) {
      replaying = true
      next = Math.min(next, (shownAt ?? now) + stepMs)
      return { ...task, events: task.events.slice(0, index + 1) }
    }
    if (!active(task) && shownAt !== undefined && shownAt + terminalMs > now) {
      lingering.add(task.id)
      next = Math.min(next, shownAt + terminalMs)
    }
    return task
  })

  return {
    tasks: frames,
    replaying,
    cursors,
    lingering,
    hidden,
    resumedAt,
    nextAt: Number.isFinite(next) ? next : undefined
  }
}
