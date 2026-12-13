import { useEffect, useState } from 'react'
import { Bell, BellOff, ChevronRight, CircleAlert, CircleCheck, Clock3, Info, PawPrint } from 'lucide-react'
import { Grok } from './avatars/Grok'
import { Modal } from './panels'
import { read } from './client'
import type { DesktopBridge, DesktopState } from './core/desktop'
import { messages, type Locale } from './i18n'
import zh from './locales/zh/desktop'
import en from './locales/en/desktop'
import './desktop.css'

const t = messages(zh, en)
const icons = { info: Info, success: CircleCheck, failure: CircleAlert }
const levels = ['info', 'success', 'failure'] as const

export function DesktopControls({
  desktop,
  language,
  dark
}: {
  desktop: DesktopBridge
  language: Locale
  dark: boolean
}) {
  const [state, setState] = useState<DesktopState>()
  const [open, setOpen] = useState(false)
  const [expired, setExpired] = useState(false)
  const [seen, setSeen] = useState('')
  function sync() {
    desktop.appearance({ language, dark, avatar: read('avatar.v2', 'grok') })
  }
  useEffect(sync, [language, dark])
  useEffect(() => {
    let loading = true
    const off = desktop.subscribe((next) => {
      loading = false
      setState(next)
      if (next.pet) setOpen(false)
    })
    desktop.snapshot().then((next) => {
      if (loading) setState(next)
    })
    return () => {
      loading = false
      off()
    }
  }, [desktop])
  useEffect(
    () =>
      desktop.onTask((id) => {
        setExpired(id === null)
        setOpen(id === null)
      }),
    [desktop]
  )
  const last = state?.history[0]?.id
  useEffect(() => {
    if ((open || state?.pet) && last) setSeen(last)
  }, [open, last, state?.pet])
  if (!state) return null
  const quiet = state.quietUntil > Date.now()
  const muted = quiet || !state.enabled
  const time = (ms: number) =>
    new Date(ms).toLocaleTimeString(language, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
  function enter() {
    sync()
    desktop.showPet()
    setOpen(false)
  }
  const status = state.delivery
  const problem = status === 'failed' || status === 'notAllowed' || status === 'unavailable'
  const hint = status === 'failed' ? 'failedDelivery' : status === 'idle' ? 'testHint' : status
  return (
    <>
      <button className="square pet-open" aria-label={t('enter')} title={t('enter')} onClick={enter}>
        <PawPrint />
      </button>
      <button
        className="square alerts-open"
        aria-label={t('center')}
        title={t(problem ? hint : 'center')}
        onClick={() => {
          setExpired(false)
          setOpen(true)
        }}
      >
        {muted ? <BellOff /> : <Bell />}
        {!muted && (problem || (last && last !== seen)) && <i data-error={problem} />}
      </button>
      {open && (
        <Modal title={t('center')} close={() => setOpen(false)}>
          <div className="alert-center">
            <button className="alert-launch" onClick={enter}>
              <Grok />
              <span>
                <strong>{t('pet')}</strong>
                <small>{t('petHint')}</small>
              </span>
              <ChevronRight />
            </button>
            {(['enabled', 'progress'] as const).map((key) => (
              <div className="alert-option" key={key}>
                <div>
                  <strong>{t(key)}</strong>
                  <small>{t(key === 'enabled' ? 'enabledHint' : 'progressHint')}</small>
                </div>
                <button
                  role="switch"
                  aria-checked={state[key]}
                  aria-label={t(key)}
                  disabled={key === 'progress' && !state.enabled}
                  onClick={() => desktop[key === 'enabled' ? 'enable' : 'progress'](!state[key])}
                >
                  <span />
                </button>
              </div>
            ))}
            {state.enabled && (
              <div className="alert-quiet">
                <button onClick={() => desktop.snooze(quiet ? 0 : 15)}>
                  <Clock3 />
                  {t(quiet ? 'resume' : 'pause')}
                </button>
                {quiet && <small>{t('paused', { time: time(state.quietUntil) })}</small>}
              </div>
            )}
            <div className="alert-test">
              <strong>{t('test')}</strong>
              <div>
                {levels.map((level) => {
                  const Icon = icons[level]
                  return (
                    <button
                      data-test-level={level}
                      key={level}
                      data-kind={level}
                      onClick={() => desktop.test(level)}
                    >
                      <Icon />
                      {t(level)}
                    </button>
                  )
                })}
              </div>
              <small role="status" data-error={problem}>
                {t(hint)}
              </small>
            </div>
            <strong>{t('history')}</strong>
            {expired && <small role="alert">{t('expired')}</small>}
            <div className="alert-rows">
              {!state.history.length && <small>{t('empty')}</small>}
              {state.history.map((item) => {
                const Icon = icons[item.level]
                return (
                  <button
                    key={item.id}
                    data-task={item.taskId}
                    data-kind={item.level}
                    disabled={!item.taskId}
                    title={item.taskId ? t('go', { id: item.taskId }) : undefined}
                    onClick={() => {
                      setOpen(false)
                      desktop.showWorkspace(item.taskId)
                    }}
                  >
                    <Icon />
                    <span>
                      <strong>{[item.taskId, item.title].filter(Boolean).join(' · ')}</strong>
                      <small>{item.body}</small>
                      {item.usage && <small>{item.usage}</small>}
                    </span>
                    <time>{time(item.time)}</time>
                  </button>
                )
              })}
            </div>
          </div>
        </Modal>
      )}
    </>
  )
}
