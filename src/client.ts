import { monitoring, monitorBridge, note } from './monitor'
import { createRuntime, initialState, last, type Bridge, type State } from './core/runtime'

declare global {
  interface Window {
    carton?: Bridge
  }
}

export function read<T>(key: string, fallback: T): T {
  try {
    const json = localStorage.getItem('carton.' + key)
    return json ? JSON.parse(json) : fallback
  } catch {
    return fallback
  }
}

export function save(key: string, value: unknown) {
  try {
    localStorage.setItem('carton.' + key, JSON.stringify(value))
  } catch {
    window.dispatchEvent(new Event('storage-failed'))
  }
}

export const demoEntry =
  !monitoring &&
  !window.carton &&
  (location.pathname.endsWith('/demo.html') || new URLSearchParams(location.search).has('demo'))
let demoMode = demoEntry
export function setDemoMode(enabled: boolean) {
  demoMode = enabled
}

function browserBridge(): Bridge {
  const listeners = new Set<(state: State) => void>()
  const saved = read<State | null>('simulation.v1', null)
  let previous = saved?.version === 1 ? saved : undefined
  const runtime = createRuntime(saved?.version === 1 ? saved : initialState(Date.now()), (state) => {
    for (const task of state.tasks) {
      const event = last(task)
      if (previous?.tasks.find((item) => item.id === task.id)?.events.at(-1)?.eventId === event.eventId)
        continue
      if (event.status === 'failed' || event.status === 'blocked') {
        note(
          'SIM_' + event.status.toUpperCase() + '_' + event.op.replace('.', '_').toUpperCase(),
          'error',
          task.id
        )
      }
    }
    previous = state
    save('simulation.v1', state)
    for (const notify of listeners) notify(state)
  })
  note('WEB_STARTED')
  window.setInterval(() => {
    if (!demoMode) runtime.send({ type: 'tick' })
  }, 250)
  return {
    snapshot: async () => runtime.snapshot(),
    send(command) {
      const before = runtime.snapshot()
      runtime.send(command)
      note(
        'SIM_' + command.type.toUpperCase(),
        before === runtime.snapshot() ? 'warn' : 'info',
        'id' in command ? command.id : undefined
      )
    },
    subscribe(callback) {
      listeners.add(callback)
      return () => listeners.delete(callback)
    }
  }
}

export const bridge =
  monitoring || window.cartonDesktop?.companion ? monitorBridge() : (window.carton ?? browserBridge())
