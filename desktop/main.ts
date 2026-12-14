import { app, BrowserWindow, dialog, ipcMain, session } from 'electron'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { DatabaseSync } from 'node:sqlite'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import type { ReviewEvent } from './alerts'
import type { DailyReport } from '../src/core/usage-report'
import { desktopHost, secureWindow } from './host'
import { defaultTeam } from '../workspace/settings'
import { createRuntime, initialState, type Command, type State } from '../src/core/runtime'
import { startDemo, startWorkspace } from '../workspace/start'
import { defaultHome } from '../local/registry'
import { readAgents, supervise } from './agents'

const demo = process.argv.includes('--demo')
if (demo) {
  // Isolate preferences, session storage and the single instance lock from the everyday dashboard.
  const profile = mkdtempSync(join(tmpdir(), 'carton-preview-'))
  app.setPath('userData', profile)
  app.setPath('sessionData', profile)
  app.once('quit', () => {
    try {
      rmSync(profile, { recursive: true, force: true, maxRetries: 2 })
    } catch {
      // Some systems retain Chromium cache handles until the process exits.
    }
  })
}

function simulate(win: BrowserWindow, host: ReturnType<typeof desktopHost>) {
  const db = new DatabaseSync(join(app.getPath('userData'), 'carton.sqlite'))
  db.exec('CREATE TABLE IF NOT EXISTS runtime (id INTEGER PRIMARY KEY, data TEXT NOT NULL)')
  const row = db.prepare('SELECT data FROM runtime WHERE id=1').get()
  const save = db.prepare('INSERT OR REPLACE INTO runtime VALUES (1, ?)')
  const state: State = row ? JSON.parse(String(row.data)) : initialState(Date.now())
  if (state.version !== 1) throw Error('不支持的运行时存档版本')
  host.simulation(state, true)
  const runtime = createRuntime(state, (next) => {
    save.run(JSON.stringify(next))
    host.simulation(next)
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
  if (process.platform === 'win32')
    app.setAppUserModelId(app.isPackaged ? 'CartonBot.Desktop' : process.execPath)
  const simulator = !demo && process.argv.includes('--simulator')
  const agents = !demo && !simulator && process.argv.includes('--agents') ? readAgents(defaultHome) : []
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
      preload: join(__dirname, 'preload.js'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false
    }
  })
  session.defaultSession.setPermissionRequestHandler((_contents, _permission, callback) => callback(false))
  secureWindow(win)
  function attach(page: string, retained?: (id: string) => boolean, daily?: () => DailyReport) {
    const host = desktopHost(
      win,
      page,
      simulator || demo ? undefined : defaultTeam().noticeLabels,
      retained,
      daily
    )
    app.on('second-instance', (_event, argv) =>
      argv.includes('--pet') ? void host.showPet() : host.showWorkspace()
    )
    win.once('ready-to-show', () => {
      if (process.argv.includes('--pet')) void host.showPet()
      else win.show()
    })
    win.on('closed', () => app.quit())
    return host
  }
  if (simulator) {
    session.defaultSession.webRequest.onHeadersReceived({ urls: ['file://*/*'] }, (details, callback) =>
      callback({
        responseHeaders: {
          ...details.responseHeaders,
          'Content-Security-Policy': [
            "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; font-src data:; media-src blob:"
          ]
        }
      })
    )
    const page = pathToFileURL(join(__dirname, '../../dist/index.html')).href
    const host = attach(page)
    const stop = simulate(win, host)
    shutdown = async () => {
      host.close()
      await stop()
    }
    await win.loadURL(page)
    return
  }

  // The assistant capability is confined to the dashboard. The pet only loads the public page.
  const initialReviews: ReviewEvent[] = []
  let forwardReview = (event: ReviewEvent): void => {
    initialReviews.push(event)
  }
  const onApproval = (event: ReviewEvent) => forwardReview(event)
  const server = demo
    ? await startDemo(onApproval)
    : await startWorkspace({
        template: process.argv.includes('--template') ? true : undefined,
        onApproval
      })
  const host: ReturnType<typeof desktopHost> = attach(
    server.url + '/',
    (id) => [...server.monitor.tasks.values()].some((task) => task.id === id),
    () => server.monitor.daily()
  )
  forwardReview = host.approval
  for (const event of initialReviews) host.approval(event)
  initialReviews.length = 0
  const unsubscribe = server.monitor.subscribeNotices((notice) => {
    const phases = [...server.monitor.tasks.values()].map((task) => task.events.at(-1)!.status)
    const waiting = phases.filter((status) => status === 'waiting').length
    host.receive(notice, waiting + phases.filter((status) => status === 'running').length, waiting)
  })
  const stopAgents = supervise(agents, server.url, (code, level, extra) =>
    server.monitor.system(code, level, extra)
  )
  shutdown = async () => {
    unsubscribe()
    host.close()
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
