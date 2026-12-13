import { app, BrowserWindow, dialog, ipcMain, session } from 'electron'
import { DatabaseSync } from 'node:sqlite'
import { join } from 'node:path'
import { createRuntime, initialState, type Command, type State } from '../src/core/runtime'
import { startWorkspace } from '../workspace/start'
import { defaultHome } from '../local/registry'
import { readAgents, supervise } from './agents'

function simulate(win: BrowserWindow) {
  const db = new DatabaseSync(join(app.getPath('userData'), 'carton.sqlite'))
  db.exec('CREATE TABLE IF NOT EXISTS runtime (id INTEGER PRIMARY KEY, data TEXT NOT NULL)')
  const row = db.prepare('SELECT data FROM runtime WHERE id=1').get()
  const save = db.prepare('INSERT OR REPLACE INTO runtime VALUES (1, ?)')
  const state: State = row ? JSON.parse(String(row.data)) : initialState(Date.now())
  if (state.version !== 1) throw Error('不支持的运行时存档版本')
  const runtime = createRuntime(state, (next) => {
    save.run(JSON.stringify(next))
    if (!win.isDestroyed()) win.webContents.send('state', next)
  })
  ipcMain.handle('snapshot', () => runtime.snapshot())
  ipcMain.on('command', (event, command: Command) => {
    if (event.sender !== win.webContents || !command || typeof command.type !== 'string') return
    if (['launch', 'accept', 'reject', 'retry', 'pause', 'resume'].includes(command.type))
      runtime.send(command)
  })
  const timer = setInterval(() => runtime.send({ type: 'tick' }), 250)
  return async () => {
    clearInterval(timer)
    db.close()
  }
}

async function openWindow() {
  const simulator = process.argv.includes('--simulator')
  const agents = !simulator && process.argv.includes('--agents') ? readAgents(defaultHome) : []
  const root = app.getAppPath()
  app.dock?.setIcon(join(root, 'src/avatars/assistant.png'))
  const win = new BrowserWindow({
    icon: process.platform === 'win32' ? join(root, 'desktop/icons/carton.ico') : undefined,
    width: 1480,
    height: 940,
    minWidth: 1000,
    minHeight: 710,
    backgroundColor: '#f7f8fb',
    autoHideMenuBar: true,
    show: false,
    webPreferences: {
      preload: simulator ? join(__dirname, 'preload.js') : undefined,
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false
    }
  })
  session.defaultSession.setPermissionRequestHandler((_contents, _permission, callback) => callback(false))
  win.setMenu(null)
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  win.webContents.on('will-navigate', (event) => event.preventDefault())
  app.on('second-instance', () => {
    if (win.isDestroyed()) return
    if (win.isMinimized()) win.restore()
    win.focus()
  })
  win.once('ready-to-show', () => win.show())
  win.on('closed', () => app.quit())
  if (simulator) {
    session.defaultSession.webRequest.onHeadersReceived({ urls: ['file://*/*'] }, (details, callback) =>
      callback({
        responseHeaders: {
          ...details.responseHeaders,
          'Content-Security-Policy': [
            "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; font-src data:"
          ]
        }
      })
    )
    shutdown = simulate(win)
    await win.loadFile(join(__dirname, '../../dist/index.html'))
    return
  }

  // Live HTTP pages already carry the server's same-origin CSP. No preload or IPC.
  const server = await startWorkspace({ template: process.argv.includes('--template') ? true : undefined })
  const stopAgents = supervise(agents, server.url, (code, level, extra) =>
    server.monitor.system(code, level, extra)
  )
  shutdown = async () => {
    try {
      await stopAgents()
    } finally {
      await server.close()
    }
  }
  await win.loadURL(server.launchUrl)
}

let shutdown: (() => Promise<void>) | undefined
let stopping = false
if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  app.on('before-quit', (event) => {
    if (!shutdown) return
    event.preventDefault()
    if (stopping) return
    stopping = true
    shutdown()
      .catch(() => {
        dialog.showErrorBox('Carton Bot', '停止本机服务或执行器失败，请检查剩余进程。')
      })
      .finally(() => {
        shutdown = undefined
        app.quit()
      })
  })
  app
    .whenReady()
    .then(openWindow)
    .catch((error: NodeJS.ErrnoException) => {
      // Never display the launch URL (it contains a private session fragment).
      dialog.showErrorBox(
        'Carton Bot',
        error.code === 'EADDRINUSE'
          ? '本机端口已被占用。请先关闭其他 Carton Bot 服务。'
          : '启动失败。请检查网页构建、注册表、执行器配置和本机目录权限。'
      )
      app.quit()
    })
}
