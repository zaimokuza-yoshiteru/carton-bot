import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import {
  Bell,
  BellOff,
  CircleAlert,
  CircleCheck,
  Gauge,
  GripVertical,
  History,
  Info,
  LayoutDashboard,
  X
} from 'lucide-react'
import { Grok } from './avatars/Grok'
import { PetVideo, usePet } from './avatars/Pet'
import type { DesktopState } from './core/desktop'
import zh from './locales/zh/companion'
import en from './locales/en/companion'
import './companion.css'

const icons = { info: Info, success: CircleCheck, failure: CircleAlert }
const levels = ['info', 'success', 'failure'] as const

function CustomAvatar({ mode }: { mode: 'waiting' | 'working' | 'idle' }) {
  const { clips } = usePet()
  const file = clips[mode] ?? clips.idle
  return file ? <PetVideo file={file} /> : <Grok />
}

// A forwarded mousemove is also delivered while the transparent window ignores clicks.
// Re-test a stationary pointer when a bubble expires or the history panel closes.
function useHitAreas() {
  const point = useRef<[number, number] | null>(null)
  const interactive = useRef(false)
  function hit(element: EventTarget | null) {
    const next = element instanceof Element && !!element.closest('[data-pet-hit]')
    if (next !== interactive.current) {
      interactive.current = next
      window.cartonDesktop!.hover(next)
    }
  }
  useEffect(() => {
    function move(event: MouseEvent) {
      point.current = [event.clientX, event.clientY]
      hit(event.target)
    }
    function leave() {
      point.current = null
      hit(null)
    }
    document.addEventListener('mousemove', move)
    document.addEventListener('mouseleave', leave)
    return () => {
      document.removeEventListener('mousemove', move)
      document.removeEventListener('mouseleave', leave)
    }
  }, [])
  useLayoutEffect(() => {
    if (point.current) hit(document.elementFromPoint(...point.current))
  })
}

export function Companion() {
  const desktop = window.cartonDesktop!
  const [state, setState] = useState<DesktopState>()
  const [menu, setMenu] = useState(false)
  const trigger = useRef<HTMLButtonElement>(null)
  const close = useRef<HTMLButtonElement>(null)
  useHitAreas()
  useEffect(() => {
    let initial = true
    const stop = desktop.subscribe((next) => {
      initial = false
      setState(next)
      if (!next.pet) setMenu(false)
    })
    desktop.snapshot().then(
      (snapshot) => {
        if (initial) setState(snapshot)
      },
      () => {
        if (initial) desktop.showWorkspace()
      }
    )
    return () => {
      initial = false
      stop()
    }
  }, [desktop])
  function hideMenu() {
    setMenu(false)
    trigger.current?.focus({ preventScroll: true })
  }
  useEffect(() => {
    if (menu) close.current?.focus({ preventScroll: true })
    function escape(event: KeyboardEvent) {
      if (event.key !== 'Escape') return
      if (menu) hideMenu()
      else desktop.dismiss()
    }
    document.addEventListener('keydown', escape)
    return () => document.removeEventListener('keydown', escape)
  }, [desktop, menu])
  if (!state) return <div className="pet-root" aria-hidden />
  const t = state.language === 'en' ? en : zh
  const clock = (time: number) =>
    new Date(time).toLocaleTimeString(state.language, {
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23'
    })
  const quiet = state.quietUntil > Date.now()
  const muted = !state.enabled ? t.off : quiet ? t.muted + ' ' + clock(state.quietUntil) : ''
  const mode = !state.active ? 'idle' : state.active === state.waiting ? 'waiting' : 'working'
  const active = (mode === 'waiting' ? t.waiting : t.active).replace('{count}', String(state.active))
  const notice = menu ? undefined : state.bubble
  const Tone = notice ? icons[notice.level] : Info
  return (
    <div className="pet-root" data-dark={state.dark} lang={state.language}>
      <div className="pet-dock" data-pet-hit>
        <span className="pet-grip" title={t.move}>
          <GripVertical size={17} />
        </span>
        <button
          className="pet-restore"
          title={t.restore}
          aria-label={t.restore}
          onClick={() => desktop.showWorkspace()}
        >
          <LayoutDashboard />
        </button>
      </div>
      <button
        type="button"
        className="pet-face"
        data-mode={mode}
        data-pet-hit
        ref={trigger}
        title={[t.recent, state.active ? active : '', muted].filter(Boolean).join(' · ')}
        aria-label={t.recent}
        aria-expanded={menu}
        aria-controls={menu ? 'pet-menu' : undefined}
        onClick={() => setMenu(!menu)}
      >
        {state.pet && state.avatar === 'pet' ? <CustomAvatar mode={mode} /> : <Grok />}
        {(state.active > 0 || muted) && (
          <span className="pet-count" title={muted || active}>
            {muted && <BellOff size={13} />}
            {state.active > 0 && state.active}
          </span>
        )}
      </button>
      <div aria-live="polite" aria-atomic="true">
        {notice && (
          <div key={notice.id} className="pet-popover pet-bubble" data-level={notice.level} data-pet-hit>
            <button
              className="pet-message"
              title={notice.taskId ? t.task + ' ' + notice.taskId + ' · ' + notice.body : notice.body}
              onClick={() => (notice.taskId ? desktop.showWorkspace(notice.taskId) : desktop.dismiss())}
            >
              <span className="pet-symbol">
                <Tone size={19} />
              </span>
              <strong>{notice.title}</strong>
              {notice.taskId && <code>{notice.taskId}</code>}
              <span className="pet-description">{notice.body}</span>
              {notice.usage && (
                <span className="pet-cost">
                  <Gauge size={14} /> {notice.usage}
                </span>
              )}
            </button>
            <button
              className="pet-dismiss"
              title={t.dismiss}
              aria-label={t.dismiss}
              onClick={() => desktop.dismiss()}
            >
              <X />
            </button>
          </div>
        )}
      </div>
      {menu && (
        <section id="pet-menu" className="pet-popover pet-menu" data-pet-hit aria-label={t.recent}>
          <div className="pet-heading">
            <History size={16} />
            <strong>{t.recent}</strong>
            <span>{muted || active}</span>
            <button ref={close} onClick={hideMenu} title={t.close} aria-label={t.close}>
              <X />
            </button>
          </div>
          <div className="pet-history">
            {!state.history.length && <p>{t.empty}</p>}
            {state.history.map((item) => {
              const Icon = icons[item.level]
              return (
                <button
                  key={item.id}
                  data-level={item.level}
                  data-task={item.taskId}
                  disabled={!item.taskId}
                  title={[item.title, item.body, item.usage].filter(Boolean).join(' · ')}
                  onClick={() => desktop.showWorkspace(item.taskId)}
                >
                  <Icon />
                  <span>
                    <strong>{[item.taskId, item.title].filter(Boolean).join(' · ')}</strong>
                    <span>{item.body}</span>
                  </span>
                  <time>{clock(item.time)}</time>
                </button>
              )
            })}
          </div>
          <div className="pet-actions">
            <span>{t.test}</span>
            {levels.map((level) => {
              const Icon = icons[level]
              return (
                <button
                  key={level}
                  data-level={level}
                  data-test-level={level}
                  title={t[level]}
                  aria-label={t[level]}
                  onClick={() => {
                    hideMenu()
                    desktop.test(level)
                  }}
                >
                  <Icon />
                </button>
              )
            })}
            <button
              className="pet-snooze"
              onClick={() => (state.enabled ? desktop.snooze(quiet ? 0 : 15) : desktop.enable(true))}
            >
              {muted ? <Bell /> : <BellOff />}
              {!state.enabled ? t.enable : quiet ? t.resume : t.snooze}
            </button>
          </div>
        </section>
      )}
    </div>
  )
}
