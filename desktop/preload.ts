import { contextBridge, ipcRenderer } from 'electron'
import type { Bridge, State } from '../src/core/runtime'

const bridge: Bridge = {
  snapshot: () => ipcRenderer.invoke('snapshot'),
  send: (command) => ipcRenderer.send('command', command),
  subscribe(callback) {
    const listener = (_event: unknown, state: State) => callback(state)
    ipcRenderer.on('state', listener)
    return () => ipcRenderer.removeListener('state', listener)
  }
}
contextBridge.exposeInMainWorld('carton', bridge)
