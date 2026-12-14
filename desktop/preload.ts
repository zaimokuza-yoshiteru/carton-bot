import { contextBridge, ipcRenderer } from 'electron'
import type { Bridge, State } from '../src/core/runtime'

import type { DesktopBridge } from '../src/core/desktop'

const companion = process.argv.includes('--carton-companion')
const send = (command: string, value?: unknown) => ipcRenderer.send('carton:desktop', command, value)
function subscribe<T>(channel: string, callback: (value: T) => void) {
  const listener = (_event: unknown, value: T) => callback(value)
  ipcRenderer.on(channel, listener)
  return () => {
    ipcRenderer.removeListener(channel, listener)
  }
}
const desktop: DesktopBridge = {
  companion,
  snapshot: () => ipcRenderer.invoke('carton:status'),
  subscribe: (listener) => subscribe('carton:state', listener),
  onTask: (listener) => subscribe('carton:task', listener),
  bindSession: (id) => {
    if (!companion) send('session', id)
  },
  onReview: (listener) =>
    subscribe<{ automation: boolean; taskId: string }>('carton:review', ({ automation, taskId }) =>
      listener(automation, taskId)
    ),
  onSummary: (listener) => subscribe('carton:summary', listener),
  review: (id) => send('review', id),
  showSummary: (date) => send('summary', date),
  preview: () => ipcRenderer.invoke('carton:preview'),
  schedule: (enabled, time) => send('schedule', { enabled, time }),
  autoHide: (value) => send('autoHide', value),
  snap: (value) => send('snap', value),
  movePet: (value) => {
    if (companion) send('movePet', value)
  },
  showPet: () => send('pet'),
  showWorkspace: (id) => send('workspace', id),
  test: (level) => send('test', level),
  hover: (value) => send('hover', value),
  enable: (enabled) => send('enable', enabled),
  progress: (value) => send('progress', value),
  snooze: (minutes) => send('snooze', minutes),
  dismiss: () => send('dismiss'),
  appearance: (value) => send('appearance', value)
}
contextBridge.exposeInMainWorld('cartonDesktop', desktop)

const bridge: Bridge = {
  snapshot: () => ipcRenderer.invoke('snapshot'),
  send: (command) => ipcRenderer.send('command', command),
  subscribe(callback) {
    const listener = (_event: unknown, state: State) => callback(state)
    ipcRenderer.on('state', listener)
    return () => ipcRenderer.removeListener('state', listener)
  }
}
// The live dashboard and the companion never receive simulator commands or raw IPC.
if (location.protocol === 'file:' && !companion) contextBridge.exposeInMainWorld('carton', bridge)
