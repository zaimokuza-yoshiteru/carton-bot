import { useState, useEffect, useRef, useCallback } from 'react'
import {
  Clock3,
  Play,
  RefreshCw,
  ScrollText,
  SlidersHorizontal,
  Sparkles,
  Workflow,
  BellDot,
  GitBranch,
  ChevronRight
} from 'lucide-react'
import { type ChatSession, automationRequest } from './assistant'
import { usageLabel } from './core/desktop'
import { actionTitles } from './core/catalog'
import type {
  AutomationRule,
  AutomationRun,
  AutomationSnapshot,
  AutomationSchedule,
  AutomationCommand
} from './core/automation'
import { Modal, Badge, waitLabel } from './panels'
import { locale, messages } from './i18n'
import zh from './locales/zh/activity'
import en from './locales/en/activity'

const t = messages(zh, en)
const dateTime = (at: number) =>
  new Date(at).toLocaleString(locale(), {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23'
  })
function timing({ schedule: s, eventOnly }: AutomationRule) {
  if (s.kind === 'interval') return t('per', { n: s.minutes })
  if (s.kind === 'daily') return t('daily') + ' ' + s.time
  return s.kind === 'manual' && eventOnly ? t('off') : t(s.kind)
}

type EditProps = {
  rule: AutomationRule
  save: (s: AutomationSchedule) => void
  disabled: boolean
  close: () => void
}
function EditTrigger({ rule, save, disabled, close }: EditProps) {
  const s = rule.schedule
  const [kind, setKind] = useState(s.kind)
  const [minutes, changeMinutes] = useState(s.kind === 'interval' ? String(s.minutes) : '15')
  const [at, changeTime] = useState(s.kind === 'daily' ? s.time : '09:00')
  return (
    <form
      className="activity-form"
      onSubmit={(e) => {
        e.preventDefault()
        save(
          kind === 'interval'
            ? { kind, minutes: Number(minutes) }
            : kind === 'daily'
              ? { kind, time: at }
              : { kind }
        )
      }}
    >
      <strong>{rule.title[locale()]}</strong>
      <label>
        {t('frequency')}
        <select disabled={disabled} value={kind} onChange={(e) => setKind(e.target.value as typeof kind)}>
          <option value="manual">{t(rule.eventOnly ? 'off' : 'manual')}</option>
          {!rule.eventOnly && <option value="daily">{t('daily')}</option>}
          {!rule.eventOnly && <option value="interval">{t('interval')}</option>}
          {rule.event && <option value="event">{t('event')}</option>}
        </select>
      </label>
      {kind === 'daily' && (
        <label>
          {t('at')}
          <input required type="time" value={at} onChange={(e) => changeTime(e.target.value)} />
        </label>
      )}
      {kind === 'interval' && (
        <label>
          {t('every')}
          <input
            required
            min={1}
            max={1440}
            step={1}
            type="number"
            value={minutes}
            onChange={(e) => changeMinutes(e.target.value)}
          />
        </label>
      )}
      {kind === 'event' && (
        <code>
          {rule.event?.source} · {rule.event?.code}
        </code>
      )}
      <p>{t(kind === 'event' ? 'eventHint' : 'scheduleHint')}</p>
      <div className="activity-buttons">
        <button type="button" className="soft" disabled={disabled} onClick={close}>
          {t('cancel')}
        </button>
        <button className="primary" disabled={disabled}>
          {t('save')}
        </button>
      </div>
    </form>
  )
}

type Props = {
  selected: string
  select: (id: string) => void
  session: ChatSession
  reviewId: string
  inspect: (id: string) => void
  locate: (id: string) => void
  showChat: () => void
}
type Dialog =
  | { kind: 'configure'; rule: AutomationRule }
  | { kind: 'run'; rule: AutomationRule }
  | { kind: 'explain'; run: AutomationRun }
export function Automation({ selected, select, session, reviewId, inspect, locate, showChat }: Props) {
  const [snapshot, set] = useState<AutomationSnapshot>()
  const [dialog, open] = useState<Dialog>()
  const [writing, busy] = useState(false)
  const [issue, fail] = useState<keyof typeof zh>()
  const [offline, disconnect] = useState(false)
  const mutating = useRef(false)
  const revision = useRef(0)
  const refresh = useCallback(async () => {
    if (mutating.current) return
    const current = ++revision.current
    try {
      const latest = await automationRequest({ type: 'list' })
      if (current === revision.current) {
        set(latest)
        disconnect(false)
      }
    } catch {
      if (current === revision.current) disconnect(true)
    }
  }, [])
  const active = !!snapshot?.rules.some((rule) => rule.active)
  useEffect(() => {
    let stopped = false,
      timer = 0
    async function read() {
      if (!document.hidden) await refresh()
      if (!stopped) timer = window.setTimeout(read, active ? 1000 : 5000)
    }
    void read()
    window.addEventListener('focus', refresh)
    return () => {
      stopped = true
      clearTimeout(timer)
      revision.current++
      window.removeEventListener('focus', refresh)
    }
  }, [refresh, active])
  const [target, setTarget] = useState(reviewId)
  useEffect(() => {
    setTarget(reviewId)
    if (reviewId) open(undefined)
  }, [reviewId])
  const reviewing = snapshot?.runs.find((r) => r.taskId === target)
  useEffect(() => {
    if (reviewing?.id) select(reviewing.id)
  }, [reviewing?.id, select])
  const rule = snapshot?.rules.find((item) => item.id === (reviewing?.id || selected)) ?? snapshot?.rules[0]
  const runs = snapshot?.runs.filter((item) => item.id === rule?.id) ?? []
  const locked = writing || session.action === 'explain'
  function close() {
    if (!locked) {
      open(undefined)
      fail(undefined)
    }
  }
  async function change(command: AutomationCommand) {
    if (mutating.current) return
    mutating.current = true
    revision.current++
    busy(true)
    fail(undefined)
    try {
      set(await automationRequest(command))
      open(undefined)
      disconnect(false)
    } catch (error) {
      const code = error instanceof Error ? error.message : ''
      fail(code === 'AUTOMATION_BUSY' ? 'busy' : code === 'CONFIRM_INVALID' ? 'change' : 'noRepeat')
      open(undefined)
    } finally {
      mutating.current = false
      busy(false)
    }
  }
  function details(run: AutomationRun) {
    const pending = run.pending
    const expired = pending && pending.expiresAt <= Date.now()
    const decide = (decision: 'approved' | 'rejected') =>
      pending && void change({ type: 'decide', traceId: run.traceId, approvalId: pending.id, decision })
    return (
      <div
        key={run.traceId}
        className="activity-run"
        ref={(el) => {
          if (el && run.taskId === target && !el.dataset.located) {
            el.scrollIntoView({ block: 'nearest' })
            el.focus({ preventScroll: true })
            el.dataset.located = '1'
          }
        }}
        tabIndex={-1}
      >
        <div className="activity-line">
          <div className="activity-buttons">
            {run.status === 'waiting' && !pending ? (
              <span className="badge waiting">
                <i />
                {t('waiting')}
              </span>
            ) : (
              <Badge status={run.status} />
            )}
            <strong>{run.op ? (actionTitles.get(run.op) ?? run.op) : run.code}</strong>
          </div>
          <time>{dateTime(run.startedAt)}</time>
        </div>
        <p>
          {run.trigger === 'manual' ? t('once') : t(run.trigger)} · {run.source}{' '}
          {run.op && (
            <>
              {' '}
              · <code>{run.code}</code>
            </>
          )}
          {run.feedback && (
            <>
              {' '}
              · {t(rule?.demo ? 'demoReply' : 'reply')} · {t(run.feedback)}
            </>
          )}
        </p>
        {run.path && run.path.length > 1 && (
          <ol className="run-path" aria-label={t('path')}>
            {run.path.map((op, i) => (
              <li key={i}>
                {i > 0 && <ChevronRight size={13} />}
                <span>{actionTitles.get(op) ?? op}</span>
              </li>
            ))}
          </ol>
        )}
        {run.usage && (
          <p>
            {t('quantity')} · {usageLabel(run.usage, locale())}
          </p>
        )}
        {run.wait && (
          <div className="run-wait">
            <Clock3 size={15} />
            {waitLabel(run.wait)}
          </div>
        )}
        {pending && (
          <div className="run-review">
            <strong>{t('review')}</strong>
            {pending.details.map((v, i) => (
              <p key={i}>{v}</p>
            ))}
            <p>{expired ? t('expired') : t('until', { time: dateTime(pending.expiresAt) })}</p>
            <div className="activity-buttons">
              <button
                disabled={locked || expired || offline}
                className="soft"
                onClick={() => decide('rejected')}
              >
                {t('reject')}
              </button>
              <button
                disabled={locked || expired || offline}
                className="primary"
                onClick={() => decide('approved')}
              >
                {t('approve')}
              </button>
            </div>
          </div>
        )}
        <div className="activity-buttons run-links">
          {run.taskId && (
            <button onClick={() => locate(run.taskId!)}>
              <GitBranch />
              {t('trace')}
            </button>
          )}
          <button onClick={() => inspect(run.traceId)}>
            <ScrollText />
            {t('logs')}
          </button>
          {session.data?.model && (
            <button
              disabled={
                locked ||
                offline ||
                !!session.action ||
                session.data.busy ||
                !!session.data.turns.at(-1)?.pending
              }
              onClick={() => open({ kind: 'explain', run })}
            >
              <Sparkles />
              {t('explain')}
            </button>
          )}
        </div>
      </div>
    )
  }
  return (
    <div role="main" className="activity-page">
      <div className="activity-wrap">
        <div className="activity-heading">
          <div>
            <h1>{t('auto')}</h1>
            <p>{t('autoHint')}</p>
          </div>
          <button
            className="square"
            aria-label={t('retry')}
            onClick={() => {
              fail(undefined)
              void refresh()
            }}
          >
            <RefreshCw />
          </button>
        </div>
        {(offline || issue) && <p role="alert">{t(issue ?? 'failedLoad')}</p>}
        {snapshot && rule ? (
          <div className="auto-grid">
            <div className="activity-card rule-list">
              {snapshot.rules.map((item) => {
                const pending = snapshot.runs.some((r) => r.id === item.id && r.pending)
                const Icon = pending ? BellDot : item.schedule.kind === 'event' ? Workflow : Clock3
                return (
                  <button
                    key={item.id}
                    aria-pressed={item.id === rule.id}
                    onClick={() => {
                      setTarget('')
                      select(item.id)
                      fail(undefined)
                    }}
                  >
                    <Icon />
                    <span>
                      <strong>{item.title[locale()]}</strong>
                      {item.demo && <em>{t('demo')}</em>}
                      <small>
                        {pending
                          ? t('attention')
                          : item.active
                            ? t('active', { n: item.active })
                            : timing(item)}
                      </small>
                    </span>
                    <ChevronRight />
                  </button>
                )
              })}
            </div>
            <div className="rule-content">
              <section className="activity-card">
                <div className="activity-line">
                  <h2>{rule.title[locale()]}</h2>
                  {!rule.eventOnly && (
                    <button
                      className="primary"
                      disabled={locked || offline || !!rule.active}
                      onClick={() =>
                        rule.demo ? void change({ type: 'run', id: rule.id }) : open({ kind: 'run', rule })
                      }
                    >
                      <Play />
                      {t(rule.active ? 'runningTask' : rule.demo ? 'runDemo' : 'run')}
                    </button>
                  )}
                </div>
                <p>{rule.description[locale()]}</p>
                <div className="activity-line rule-schedule">
                  <div>
                    <strong>{timing(rule)}</strong>
                    {rule.nextAt && <p>{t('nextAt', { time: dateTime(rule.nextAt) })}</p>}
                    {rule.schedule.kind === 'event' && (
                      <p>
                        {rule.event?.source} · {rule.event?.code}
                      </p>
                    )}
                  </div>
                  <button
                    className="soft"
                    disabled={locked || offline}
                    onClick={() => open({ kind: 'configure', rule })}
                  >
                    <SlidersHorizontal />
                    {t('configure')}
                  </button>
                </div>
              </section>
              <section className="activity-card">
                <h3>
                  {t('recentRuns')}
                  {!!runs.length && <span>{runs.length}</span>}
                </h3>
                {runs.length ? (
                  runs.map(details)
                ) : (
                  <div className="activity-empty">
                    <Workflow size={30} />
                    <strong>{t('noRuns')}</strong>
                    <p>
                      {t(
                        rule.schedule.kind !== 'manual'
                          ? 'waitingTip'
                          : rule.eventOnly
                            ? 'eventTip'
                            : 'manualTip'
                      )}
                    </p>
                  </div>
                )}
              </section>
            </div>
          </div>
        ) : (
          !offline && <p role="status">{t('loading')}</p>
        )}
        {dialog && (
          <Modal title={t(dialog.kind)} close={close}>
            {dialog.kind === 'configure' ? (
              <EditTrigger
                rule={dialog.rule}
                disabled={locked}
                close={close}
                save={(schedule) => void change({ type: 'configure', id: dialog.rule.id, schedule })}
              />
            ) : (
              <div className="activity-form">
                <strong>{dialog.kind === 'run' ? dialog.rule.title[locale()] : dialog.run.code}</strong>
                <p>{t(dialog.kind === 'run' ? 'runHint' : 'explainHint')}</p>
                {dialog.kind === 'explain' && session.error && <p role="alert">{session.error}</p>}
                <div className="activity-buttons">
                  <button className="soft" disabled={locked} onClick={close}>
                    {t('cancel')}
                  </button>
                  <button
                    className="primary"
                    disabled={locked || offline}
                    onClick={async () => {
                      if (dialog.kind === 'run') await change({ type: 'run', id: dialog.rule.id })
                      else if (await session.submit('explain', { traceId: dialog.run.traceId })) showChat()
                    }}
                  >
                    {t(dialog.kind === 'run' ? 'run' : 'explainNow')}
                  </button>
                </div>
              </div>
            )}
          </Modal>
        )}
      </div>
    </div>
  )
}
