import { app, BrowserWindow, ipcMain, session } from 'electron'
import { DatabaseSync } from 'node:sqlite'
import { join } from 'node:path'
import { createRuntime, initialState, type Command, type State } from '../src/core/runtime'

if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  app.whenReady().then(() => {
    const db = new DatabaseSync(join(app.getPath('userData'), 'carton.sqlite'))
    db.exec('CREATE TABLE IF NOT EXISTS runtime (id INTEGER PRIMARY KEY, data TEXT NOT NULL)')
    const row = db.prepare('SELECT data FROM runtime WHERE id=1').get()
    const save = db.prepare('INSERT OR REPLACE INTO runtime VALUES (1, ?)')
    const state: State = row ? JSON.parse(String(row.data)) : initialState(Date.now())
    if (state.version !== 1) throw Error('不支持的运行时存档版本')
    const win = new BrowserWindow({
      width: 1480, height: 940, minWidth: 1000, minHeight: 710, backgroundColor: '#f7f8fb',
      autoHideMenuBar: true, show: false,
      webPreferences: { preload: join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true, nodeIntegration: false }
    })
    session.defaultSession.setPermissionRequestHandler((_contents, _permission, callback) => callback(false))
    session.defaultSession.webRequest.onHeadersReceived((details, callback) => callback({
      responseHeaders: { ...details.responseHeaders,
        'Content-Security-Policy': ["default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; font-src data:"]
      }
    }))
    win.setMenu(null)
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    win.webContents.on('will-navigate', event => event.preventDefault())
    app.on('second-instance', () => {
      if (win.isMinimized()) win.restore()
      win.focus()
    })
    const runtime = createRuntime(state, next => {
      save.run(JSON.stringify(next))
      win.webContents.send('state', next)
    })
    ipcMain.handle('snapshot', () => runtime.snapshot())
    ipcMain.on('command', (event, command: Command) => {
      if (event.sender !== win.webContents || !command || typeof command.type !== 'string') return
      if (['launch', 'accept', 'reject', 'retry', 'pause', 'resume'].includes(command.type)) runtime.send(command)
    })
    const timer = setInterval(() => runtime.send({ type: 'tick' }), 250)
    win.once('ready-to-show', () => win.show())
    win.on('closed', () => {
      clearInterval(timer)
      db.close()
      app.quit()
    })
    win.loadFile(join(__dirname, '../../dist/index.html'))
  })
}
