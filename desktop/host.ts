import {
  app,
  BrowserWindow,
  ipcMain,
  Menu,
  nativeImage,
  Notification,
  screen,
  systemPreferences,
  Tray,
  type IpcMainEvent,
  type IpcMainInvokeEvent
} from 'electron'
import { join } from 'node:path'
import { readFileSync, writeFileSync } from 'node:fs'
import type { Notice } from '../src/core/activity'
import type { PetDrag } from '../src/core/desktop'
import type { State } from '../src/core/runtime'
import type { WorkspacePlugin } from '../workspace/team'
import zh from '../src/locales/zh/desktop'
import en from '../src/locales/en/desktop'
import { AlertCenter, deliveryFailure, type ReviewEvent } from './alerts'
import {
  dueDay,
  legacyCenter,
  localMinute,
  petSize,
  placePet,
  preferences,
  transferCenter,
  validDrag,
  validTime,
  type Position
} from './preferences'
import type { DailyReport } from '../src/core/usage-report'

const { width, height } = petSize
const preferencesFile = () => join(app.getPath('userData'), 'desktop.json')
function readPreferences() {
  try {
    return preferences(JSON.parse(readFileSync(preferencesFile(), 'utf8')))
  } catch {
    return preferences()
  }
}

export function secureWindow(window: BrowserWindow) {
  window.setMenu(null)
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  window.webContents.on('will-navigate', (event) => event.preventDefault())
  window.webContents.on('will-attach-webview', (event) => event.preventDefault())
}

export function desktopHost(
  win: BrowserWindow,
  page: string,
  labels?: WorkspacePlugin['noticeLabels'],
  retained?: (id: string) => boolean,
  daily?: () => DailyReport
) {
  let pet: BrowserWindow | undefined
  let tray: Tray | undefined
  let closed = false
  let loading = false
  const {
    position: legacy,
    center: initial,
    lastDaily: stamp,
    skipDaily: skip,
    daily: configured,
    ...prefs
  } = readPreferences()
  let lastDaily = stamp,
    skipDaily = skip
  let shownPreview: string | undefined
  let reportTimer: ReturnType<typeof setInterval> | undefined
  let position =
    initial ??
    (legacy && legacyCenter(screen.getDisplayMatching({ ...legacy, width, height }).workArea, legacy))
  const native = new Map<Notification, string | undefined>()
  function send(target: BrowserWindow | undefined, channel: string, payload: unknown) {
    if (target && !target.isDestroyed() && !target.webContents.isDestroyed())
      target.webContents.send(channel, payload)
  }
  function broadcast() {
    if (closed) return
    // Withdraw obsolete review prompts even if their banner is still visible.
    for (const [banner, id] of native) {
      if (id && !center.review(id)) {
        native.delete(banner)
        banner.close()
      }
    }
    send(win, 'carton:state', center.state)
    send(pet, 'carton:state', center.state)
  }
  const center = new AlertCenter(
    { ...prefs, daily: daily ? configured : undefined },
    Notification.isSupported(),
    (item, result) => {
      const language = center.state.language
      const deadline =
        item.expiresAt &&
        (language === 'zh' ? zh : en).until.replace(
          '{time}',
          new Date(item.expiresAt).toLocaleTimeString(language, {
            hour: '2-digit',
            minute: '2-digit',
            hourCycle: 'h23'
          })
        )
      const banner = new Notification({
        title: [item.taskId || 'Carton Bot', item.title].join(' · '),
        body: [item.body, item.usage, deadline].filter(Boolean).join('\n'),
        silent: true
      })
      native.set(banner, item.template === 'approval' ? item.id : undefined)
      if (native.size > 20) {
        const oldest = native.keys().next().value!
        native.delete(oldest)
        oldest.close()
      }
      banner.once('click', () => {
        if (closed) return
        if (item.template === 'approval') openReview(item.id)
        else if (item.date) openSummary(item.date)
        else showWorkspace(item.taskId)
      })
      banner.once('close', () => native.delete(banner))
      banner.once('failed', (_event, reason) => {
        native.delete(banner)
        result(deliveryFailure(process.platform, reason))
      })
      try {
        banner.show()
        // A synchronous failure removes the banner before show() returns.
        if (native.has(banner)) result('sent')
      } catch {
        native.delete(banner)
        result('failed')
      }
    },
    broadcast,
    labels
  )
  const status = center.state
  // Managed processes may report before the hidden dashboard is ready.
  status.pet = process.argv.includes('--pet')
  function save() {
    try {
      writeFileSync(
        preferencesFile(),
        JSON.stringify({
          enabled: status.enabled,
          progress: status.progress,
          snap: status.snap,
          autoHide: status.autoHide,
          daily: configured.enabled,
          time: configured.time,
          lastDaily,
          skipDaily,
          centerX: position?.x,
          centerY: position?.y
        }),
        { mode: 0o600 }
      )
    } catch {
      /* Session controls still work with a read-only profile. */
    }
  }
  function tick() {
    if (closed || !daily) return
    const day = dueDay(status.daily, lastDaily, new Date())
    if (!day || day === skipDaily) return
    try {
      const report = daily()
      // Do not duplicate a scheduled card on restart or a repeated local hour.
      lastDaily = day
      save()
      center.summary(report)
    } catch {
      /* A temporary storage error can be retried on the next tick. */
    }
  }
  if (daily) {
    reportTimer = setInterval(tick, 30000)
    win.webContents.once('did-finish-load', tick)
  }

  function openSummary(day: string) {
    showWorkspace()
    send(win, 'carton:summary', day)
  }
  function openReview(id: string) {
    const target = center.review(id)
    if (!target) return
    showWorkspace()
    send(win, 'carton:review', target)
  }
  let preview: PetDrag | undefined
  function locate(gesture?: PetDrag) {
    const dragging = gesture?.phase === 'move'
    const requested =
      position && gesture ? { x: position.x + gesture.dx, y: position.y + gesture.dy } : position
    const display = requested ? screen.getDisplayNearestPoint(requested) : screen.getPrimaryDisplay()
    const target = placePet(display.workArea, requested, status.snap, dragging)
    status.edge = target.edge
    status.anchor = target.anchor
    if (!dragging) position = target.center
    return { ...target.origin, width: target.width, height: target.height }
  }

  // Pointer deltas refer to the last committed center, even after the window
  // changes displays or the menu flips. Only persist a completed placement.
  function move(gesture?: PetDrag) {
    if (!pet || pet.isDestroyed()) return
    const bounds = pet.getBounds()
    const before = status.anchor
    const edge = status.edge
    preview = gesture?.phase === 'move' ? gesture : undefined
    const target = locate(gesture)
    if (target.width !== bounds.width || target.height !== bounds.height) pet.setBounds(target)
    else if (target.x !== bounds.x || target.y !== bounds.y) pet.setPosition(target.x, target.y)
    if (!preview) {
      save()
      broadcast()
    } else if (before?.x !== status.anchor?.x || before?.y !== status.anchor?.y || edge !== status.edge) {
      send(pet, 'carton:state', status)
    }
  }
  function clamp() {
    // Re-evaluate an in-flight preview without rebasing its total pointer delta.
    move(preview)
  }
  // macOS announces a Space change without a target display. Sample the cursor
  // only on that edge. An active drag always owns the pet's destination.
  function followSpace() {
    if (closed || loading || !pet || pet.isDestroyed() || !position || preview) return
    const from = screen.getDisplayNearestPoint(position)
    const to = screen.getDisplayNearestPoint(screen.getCursorScreenPoint())
    if (from.id === to.id) return
    position = transferCenter(position, from.workArea, to.workArea)
    move()
  }
  screen.on('display-added', clamp)
  screen.on('display-removed', clamp)
  screen.on('display-metrics-changed', clamp)
  function showWorkspace(taskId?: string) {
    if (closed || win.isDestroyed()) return
    center.mode(false)
    tray?.destroy()
    tray = undefined
    const previous = pet
    pet = undefined
    preview = undefined
    if (previous && !previous.isDestroyed()) previous.destroy()
    if (win.isMinimized()) win.restore()
    win.show()
    win.focus()
    if (taskId) {
      const exists = retained ? retained(taskId) : lastEvents.has(taskId)
      send(win, 'carton:task', exists ? taskId : null)
    }
  }
  function setupTray() {
    const words = status.language === 'en' ? en : zh
    const image = nativeImage.createFromPath(
      join(
        app.getAppPath(),
        process.platform === 'win32' ? 'desktop/icons/carton.ico' : 'src/avatars/assistant.png'
      )
    )
    if (image.isEmpty()) return
    tray = new Tray(image.resize({ width: 20, height: 20 }))
    tray.setToolTip('Carton Bot')
    tray.setContextMenu(
      Menu.buildFromTemplate([
        { label: words.back, click: () => showWorkspace() },
        { type: 'separator' },
        { label: words.quit, click: () => app.quit() }
      ])
    )
    if (process.platform !== 'darwin') tray.on('click', () => showWorkspace())
  }
  async function showPet() {
    if (loading || pet || closed) return
    loading = true
    try {
      const next = new BrowserWindow({
        ...locate(),
        // A non-activating panel can join full-screen Spaces without changing
        // the application type or bringing the hidden dashboard to the front.
        ...(process.platform === 'darwin' ? { type: 'panel', acceptFirstMouse: true } : {}),
        useContentSize: true,
        title: 'Carton Bot',
        show: false,
        frame: false,
        transparent: true,
        hasShadow: false,
        backgroundColor: '#00000000',
        alwaysOnTop: true,
        skipTaskbar: true,
        resizable: false,
        fullscreenable: false,
        maximizable: false,
        minimizable: false,
        webPreferences: {
          preload: join(__dirname, 'preload.js'),
          additionalArguments: ['--carton-companion'],
          contextIsolation: true,
          sandbox: true,
          nodeIntegration: false
        }
      })
      pet = next
      secureWindow(next)
      next.setAlwaysOnTop(true, 'floating')
      if (process.platform === 'darwin') {
        next.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true })
        const subscription = systemPreferences.subscribeWorkspaceNotification(
          'NSWorkspaceActiveSpaceDidChangeNotification',
          followSpace
        )
        next.once('closed', () => systemPreferences.unsubscribeWorkspaceNotification(subscription))
      }
      if (process.platform !== 'linux') next.setIgnoreMouseEvents(true, { forward: true })
      const restore = () => {
        if (pet === next && !closed) showWorkspace()
      }
      next.once('closed', restore)
      next.webContents.once('render-process-gone', restore)
      // Same storage origin for local characters, no session fragment or conversation controls.
      await next.loadURL(page)
      if (pet !== next || closed || next.isDestroyed()) return
      try {
        setupTray()
      } catch {
        /* The companion has its own return button. */
      }
      center.mode(true)
      win.hide()
      next.showInactive()
    } catch {
      if (!closed) showWorkspace()
    } finally {
      loading = false
    }
  }
  function trusted(event: IpcMainEvent | IpcMainInvokeEvent, target: BrowserWindow | undefined) {
    return (
      !closed &&
      target &&
      !target.isDestroyed() &&
      event.sender === target.webContents &&
      event.senderFrame === target.webContents.mainFrame &&
      event.senderFrame.url.split('#')[0] === page
    )
  }
  ipcMain.handle('carton:status', (event) => {
    if (!trusted(event, win) && !trusted(event, pet)) throw Error('UNAVAILABLE')
    return status
  })
  ipcMain.handle('carton:preview', (event) => {
    if (!daily || (!trusted(event, win) && !trusted(event, pet))) return
    try {
      const report = daily()
      shownPreview = report.date
      return center.summary(report, true)
    } catch {
      return undefined
    }
  })
  let lastTest = 0
  ipcMain.on('carton:desktop', (event, action, value) => {
    const fromPet = trusted(event, pet)
    if (!fromPet && !trusted(event, win)) return
    if (action === 'test' && ['info', 'success', 'failure'].includes(value) && Date.now() - lastTest >= 250) {
      lastTest = Date.now()
      center.test(value)
    } else if (
      action === 'summary' &&
      typeof value === 'string' &&
      (value === shownPreview ||
        status.history.some((row) => row.date === value) ||
        status.bubble?.date === value)
    ) {
      openSummary(value)
    } else if (action === 'review' && typeof value === 'string') {
      openReview(value)
    } else if ((action === 'autoHide' || action === 'snap') && typeof value === 'boolean') {
      status[action === 'snap' ? 'snap' : 'autoHide'] = value
      save()
      broadcast()
    } else if (action === 'workspace') {
      showWorkspace(
        typeof value === 'string' &&
          (value === status.bubble?.taskId || status.history.some((row) => row.taskId === value))
          ? value
          : undefined
      )
    } else if (action === 'enable' && typeof value === 'boolean') {
      center.enable(value)
      save()
    } else if (action === 'snooze' && (value === 0 || value === 15)) center.snooze(value)
    else if (fromPet) {
      if (action === 'movePet' && position && validDrag(value)) {
        move(value.phase === 'cancel' ? undefined : value)
      }
      if (action === 'hover' && typeof value === 'boolean' && process.platform !== 'linux')
        pet?.setIgnoreMouseEvents(!value, { forward: true })
      if (action === 'dismiss') center.dismiss()
    } else if (action === 'session' && daily && typeof value === 'string') {
      center.bindSession(value)
    } else if (
      action === 'schedule' &&
      daily &&
      typeof value?.enabled === 'boolean' &&
      validTime(value.time)
    ) {
      // Configuring an earlier time today should not unexpectedly fire a banner.
      if (value.enabled && (!configured.enabled || configured.time !== value.time)) {
        const now = localMinute(new Date())
        skipDaily = value.time < now.time ? now.day : ''
      }
      configured.time = value.time
      configured.enabled = value.enabled
      save()
      broadcast()
    } else if (action === 'pet') void showPet()
    else if (action === 'progress' && typeof value === 'boolean') {
      status.progress = value
      save()
      broadcast()
    } else if (action === 'appearance' && value) {
      status.language = value.language === 'en' ? 'en' : 'zh'
      status.dark = value.dark === true
      status.avatar = value.avatar === 'pet' ? 'pet' : 'grok'
      center.refresh()
    }
  })
  let lastEvents = new Map<string, string>()
  return {
    showWorkspace,
    showPet,
    approval(event: ReviewEvent) {
      if (!closed) center.approval(event)
    },
    receive(notice: Notice, active: number, waiting: number) {
      status.waiting = waiting
      status.active = active
      center.receive(notice)
    },
    simulation(state: State, initial = false) {
      status.waiting = state.tasks.filter((task) => task.events.at(-1)!.status === 'waiting').length
      status.active = state.tasks.filter((task) =>
        ['running', 'waiting'].includes(task.events.at(-1)!.status)
      ).length
      for (const task of state.tasks) {
        const current = task.events.at(-1)!
        if (initial || lastEvents.get(task.id) === current.eventId) continue
        const phase =
          current.status === 'running' ? (lastEvents.has(task.id) ? 'progress' : 'start') : current.status
        const level =
          phase === 'completed'
            ? 'success'
            : ['failed', 'blocked', 'rejected'].includes(phase)
              ? 'failure'
              : 'info'
        center.receive({
          taskId: task.id,
          traceId: task.id,
          phase,
          level,
          automatic: true,
          title: current.title,
          code: 'SIMULATION'
        })
      }
      lastEvents = new Map(state.tasks.map((task) => [task.id, task.events.at(-1)!.eventId]))
    },
    close() {
      closed = true
      screen.off('display-added', clamp)
      screen.off('display-removed', clamp)
      screen.off('display-metrics-changed', clamp)
      clearInterval(reportTimer)
      ipcMain.removeHandler('carton:preview')
      ipcMain.removeHandler('carton:status')
      ipcMain.removeAllListeners('carton:desktop')
      center.close()
      tray?.destroy()
      pet?.destroy()
      for (const banner of native.keys()) banner.close()
    }
  }
}
