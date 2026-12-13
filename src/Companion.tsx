import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import {
  Bell,
  CalendarDays,
  ClipboardCheck,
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
import { openAlert, type AlertItem, type DesktopState } from './core/desktop'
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
  const [hover, setHover] = useState(false)
  const point = useRef<[number, number] | null>(null)
  const interactive = useRef(false)
  function hit(element: EventTarget | null) {
    const next = element instanceof Element && !!element.closest('[data-pet-hit]')
    if (next !== interactive.current) {
      interactive.current = next
      setHover(next)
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
  return hover
}

function useTuck(state: DesktopState | undefined, expanded: boolean) {
  const [tucked, setTucked] = useState(false)
  const hover = useHitAreas()
  const wake = !!state?.bubble && !state.bubble.routine
  const idle = state?.autoHide && state.edge && !expanded && !hover && !wake
  useEffect(() => {
    setTucked(false)
    if (!idle) return
    const id = setTimeout(() => setTucked(true), 15000)
    return () => clearTimeout(id)
  }, [idle, state?.edge])
  return Boolean(idle && tucked)
}

export function Companion() {
  const desktop = window.cartonDesktop!
  const [state, setState] = useState<DesktopState>()
  const [menu, setMenu] = useState(false)
  const trigger = useRef<HTMLButtonElement>(null)
  const close = useRef<HTMLButtonElement>(null)
  const [preview, setPreview] = useState<AlertItem | null>()
  const [keyboard, setKeyboard] = useState(false)
  const tucked = useTuck(state, menu || keyboard || !!preview)
  useEffect(() => {
    if (state?.bubble?.template === 'approval' || state?.bubble?.level === 'failure') setPreview(undefined)
  }, [state?.bubble?.id])
  function dismiss() {
    if (preview) setPreview(undefined)
    else desktop.dismiss()
  }
  async function report() {
    try {
      const summary = await desktop.preview()
      if (!summary) throw Error('NO_SUMMARY')
      setPreview(summary)
      hideMenu()
    } catch {
      setPreview(null)
    }
  }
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
      else dismiss()
    }
    document.addEventListener('keydown', escape)
    return () => document.removeEventListener('keydown', escape)
  }, [desktop, menu, preview])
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
  const notice = menu || tucked ? undefined : (preview ?? state.bubble)
  const review = notice?.template === 'approval'
  const pending = t.pending.replace('{count}', String(state.pending.length))
  const Tone = review ? ClipboardCheck : notice?.date ? CalendarDays : notice ? icons[notice.level] : Info
  return (
    <div
      className="pet-root"
      data-dark={state.dark}
      lang={state.language}
      data-edge={state.edge}
      data-tucked={tucked}
      onFocus={(event) => setKeyboard(event.target.matches(':focus-visible'))}
      onBlur={() => setKeyboard(false)}
    >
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
        aria-label={tucked ? t.reveal : t.recent}
        aria-description={state.pending.length ? pending : undefined}
        aria-expanded={menu}
        aria-controls={menu ? 'pet-menu' : undefined}
        onClick={() => {
          setPreview(undefined)
          setMenu(!menu)
        }}
      >
        {state.pet && state.avatar === 'pet' ? <CustomAvatar mode={mode} /> : <Grok />}
        {state.pending.length > 0 && (
          <span className="pet-pending" title={pending}>
            <ClipboardCheck size={13} />
            {state.pending.length}
          </span>
        )}
        {(state.active > 0 || muted) && (
          <span className="pet-count" title={muted || active}>
            {muted && <BellOff size={13} />}
            {state.active > 0 && state.active}
          </span>
        )}
      </button>
      <div aria-live="polite" aria-atomic="true">
        {notice && (
          <div
            key={notice.id}
            className="pet-popover pet-bubble"
            data-template={notice.template}
            data-level={notice.level}
            data-pet-hit
          >
            <button
              className="pet-message"
              title={notice.taskId ? t.task + ' ' + notice.taskId + ' · ' + notice.body : notice.body}
              onClick={() => openAlert(desktop, notice)}
            >
              <span className="pet-symbol">
                <Tone size={19} />
              </span>
              <strong>{notice.title}</strong>
              {notice.taskId && <code>{notice.taskId}</code>}
              <span className="pet-description">{notice.body}</span>
              {notice.usage && (
                <span className="pet-cost">
                  <Gauge size={14} />
                  <span>{notice.usage}</span>
                </span>
              )}
              {notice.date && <span className="pet-details">{t.details} →</span>}
            </button>
            {review ? (
              <div className="pet-decision">
                <span>{t.until.replace('{time}', clock(notice.expiresAt!))}</span>
                <button onClick={dismiss}>{t.later}</button>
                <button onClick={() => desktop.review(notice.id)}>{t.review}</button>
              </div>
            ) : (
              <button className="pet-dismiss" title={t.dismiss} aria-label={t.dismiss} onClick={dismiss}>
                <X />
              </button>
            )}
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
            {preview === null && <p role="alert">{t.previewFailed}</p>}
            {!state.history.length && !state.pending.length && <p>{t.empty}</p>}
            {[...state.pending, ...state.history].map((item) => {
              const Icon = item.expiresAt ? ClipboardCheck : item.date ? CalendarDays : icons[item.level]
              return (
                <button
                  key={item.id}
                  data-level={item.level}
                  data-task={item.taskId}
                  data-template={item.template}
                  disabled={!item.taskId && !item.date}
                  title={[item.title, item.body, item.usage].filter(Boolean).join(' · ')}
                  onClick={() => openAlert(desktop, item)}
                >
                  <Icon />
                  <span>
                    <strong>{[item.taskId, item.title].filter(Boolean).join(' · ')}</strong>
                    <span>{item.body}</span>
                  </span>
                  <time>{item.expiresAt ? t.review : clock(item.time)}</time>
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
            {state.daily && (
              <button className="pet-summary" title={t.preview} aria-label={t.preview} onClick={report}>
                <CalendarDays />
              </button>
            )}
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
