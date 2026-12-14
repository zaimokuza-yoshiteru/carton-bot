import { useState, useEffect } from 'react'
import { Play, RefreshCw, SlidersHorizontal, Workflow, TriangleAlert } from 'lucide-react'
import type { ChatSession } from './assistant'
import type { AutomationRule, AutomationRun } from './core/automation'
import { Modal } from './panels'
import { isolatedDemo } from './monitor'
import { RulePicker, timing } from './automation/RulePicker'
import { EditTrigger } from './automation/TriggerForm'
import { dateTime, RunDetails } from './automation/RunDetails'
import { useAutomation } from './automation/useAutomation'
import { locale, messages } from './i18n'
import zh from './locales/zh/activity'
import en from './locales/en/activity'

const t = messages(zh, en)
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
  const [dialog, open] = useState<Dialog>()
  const { snapshot, writing, offline, issue, refresh, change: submit, clearIssue } = useAutomation()
  async function change(command: Parameters<typeof submit>[0]) {
    await submit(command)
    open(undefined)
  }
  const [target, setTarget] = useState(reviewId)
  useEffect(() => {
    setTarget(reviewId)
    if (reviewId) open(undefined)
  }, [reviewId])
  const reviewing = snapshot?.runs.find((r) => r.taskId === target)
  useEffect(() => {
    if (reviewing?.id) select(reviewing.id)
  }, [reviewing?.id, select])
  const rules = isolatedDemo
    ? (snapshot?.rules ?? []).toSorted((a, b) => Number(!!b.guide) - Number(!!a.guide))
    : (snapshot?.rules ?? [])
  const rule = rules.find((item) => item.id === (reviewing?.id || selected)) ?? rules[0]
  const runs = snapshot?.runs.filter((item) => item.id === rule?.id) ?? []
  const locked = writing || session.action === 'explain'
  function close() {
    if (!locked) {
      open(undefined)
      clearIssue()
    }
  }
  return (
    <div role="main" className="activity-page">
      <div className="activity-wrap">
        <div className="activity-heading">
          <div>
            <h1>{t('auto')}</h1>
            <p>{t(isolatedDemo ? 'demoHint' : 'autoHint')}</p>
          </div>
          <button
            className="square"
            aria-label={t('retry')}
            onClick={() => {
              clearIssue()
              void refresh()
            }}
          >
            <RefreshCw />
          </button>
        </div>
        {(offline || issue) && <p role="alert">{t(issue ?? 'failedLoad')}</p>}
        {snapshot && rule ? (
          <div className="auto-grid">
            <RulePicker
              rules={rules}
              runs={snapshot.runs}
              current={rule.id}
              choose={(id) => {
                setTarget('')
                select(id)
                clearIssue()
              }}
            />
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
                {rule.guide && (
                  <dl className="flow-guide">
                    <dt>{t('exampleInput')}</dt>
                    <dd>{rule.guide.input[locale()]}</dd>
                    <dt>{t('expected')}</dt>
                    <dd>{rule.guide.expected[locale()]}</dd>
                  </dl>
                )}
                {rule.needsReview && (
                  <p role="status" className="rule-warning">
                    <TriangleAlert size={16} />
                    {t('triggerChanged')}
                  </p>
                )}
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
                  runs.map((run) => (
                    <RunDetails
                      key={run.traceId}
                      run={run}
                      target={target}
                      demo={rule.demo}
                      disabled={locked || offline}
                      locate={locate}
                      inspect={inspect}
                      change={change}
                      explain={session.data?.model ? () => open({ kind: 'explain', run }) : undefined}
                      explainBusy={
                        !!session.action || !!session.data?.busy || !!session.data?.turns.at(-1)?.pending
                      }
                    />
                  ))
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
