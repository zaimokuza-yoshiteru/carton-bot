import { Clock3, ChevronRight, GitBranch, ScrollText, Sparkles } from 'lucide-react'
import type { AutomationCommand, AutomationRun } from '../core/automation'
import { describeCode, recordText } from '../records'
import { actionTitles } from '../core/catalog'
import { usageLabel } from '../core/desktop'
import { Badge, waitLabel } from '../panels'
import { locale, messages } from '../i18n'
import zh from '../locales/zh/activity'
import en from '../locales/en/activity'

const t = messages(zh, en)
function runAdvice(code: string) {
  switch (code) {
    case 'VERIFY_FAILED':
      return t('verificationStopped')
    case 'WAIT_TIMEOUT':
      return t('waitExpired')
    case 'CONFIRM_INTERRUPTED':
    case 'NEEDS_HUMAN':
      return t('checkBeforeRetry')
  }
}

export const dateTime = (at: number) =>
  new Date(at).toLocaleString(locale(), {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23'
  })

type Props = {
  run: AutomationRun
  demo?: boolean
  target: string
  disabled: boolean
  history: (id: string) => void
  locate: (id: string) => void
  inspect: (id: string) => void
  change: (command: Extract<AutomationCommand, { type: 'decide' }>) => void
  explain?: () => void
  explainBusy: boolean
}
export function RunDetails({
  run,
  demo,
  target,
  disabled,
  locate,
  history,
  inspect,
  change,
  explain,
  explainBusy
}: Props) {
  const definition = describeCode(run.code)
  const advice = runAdvice(run.code) ?? definition?.suggestion
  const pending = run.pending
  const expired = pending && pending.expiresAt <= Date.now()
  const decide = (decision: 'approved' | 'rejected') =>
    pending && void change({ type: 'decide', traceId: run.traceId, approvalId: pending.id, decision })
  return (
    <div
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
            · {t(demo ? 'demoReply' : 'reply')} · {t(run.feedback)}
          </>
        )}
      </p>
      {definition && <strong>{definition.title}</strong>}
      {advice && <p className="run-advice">{advice}</p>}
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
            <button disabled={disabled || expired} className="soft" onClick={() => decide('rejected')}>
              {t('reject')}
            </button>
            <button disabled={disabled || expired} className="primary" onClick={() => decide('approved')}>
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
        {!run.taskId && run.endedAt && (
          <button onClick={() => history(run.traceId)}>
            <GitBranch />
            {recordText('history')}
          </button>
        )}
        <button onClick={() => inspect(run.traceId)}>
          <ScrollText />
          {t('logs')}
        </button>
        {explain && (
          <button disabled={disabled || explainBusy} onClick={explain}>
            <Sparkles />
            {t('explain')}
          </button>
        )}
      </div>
    </div>
  )
}
