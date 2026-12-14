import { useEffect, useRef, useState } from 'react'
import { ChartNoAxesColumn, ChevronRight, Copy, GitBranch, ScrollText, Sparkles, X } from 'lucide-react'
import { diagnosticDetail, chatLanding, type ChatSession } from './assistant'
import { diagnosticKey, taskDiagnostics, type DiagnosticRow, type DiagnosticDetail } from './core/diagnosis'
import { type Task, last, externalStatus } from './core/runtime'
import { actionTitles } from './core/catalog'
import { taskHistory } from './monitor'
import { locale } from './i18n'
import { time } from './panels'
import { useModal, usePromptFocus } from './focus'
import { describeCode, dayOf, recordText as t } from './records'

export type Inspection = { row: DiagnosticRow; events: DiagnosticRow[]; task?: Task }
type Props = {
  inspection: Inspection
  live: Task[]
  session?: ChatSession
  close: () => void
  openTrace: (task: Task) => void
  logs?: (traceId: string) => void
  usage: (date: string) => void
  showChat: () => void
}

function same(a: DiagnosticRow, b: DiagnosticRow) {
  return (
    a === b || (!!a.eventId && a.source === b.source && a.eventId === b.eventId && a.traceId === b.traceId)
  )
}

export function DiagnosticDrawer({
  inspection,
  live,
  session,
  close,
  openTrace,
  usage,
  logs,
  showChat
}: Props) {
  const dialog = useModal()
  const heading = useRef<HTMLHeadingElement>(null)
  const [row, select] = useState(inspection.row)
  const [extra, setExtra] = useState<DiagnosticDetail | null>()
  const [retry, refresh] = useState(0)
  const [failed, fail] = useState(false)
  const [copied, copy] = useState<boolean>()
  const [confirm, ask] = useState(false)
  const prompt = usePromptFocus(confirm)
  const [saved, resolve] = useState(inspection.task)
  const { traceId, code, level } = row
  const event = diagnosticKey(row)
  const task = saved ?? live.find((task) => traceId && task.traceId === traceId)
  const entry = describeCode(code)
  const advice = extra?.suggestion ?? entry?.suggestion
  const language = locale()
  useEffect(() => {
    if (task || !traceId) return
    let current = true
    taskHistory({ traceId })
      .then((page) => {
        if (current) resolve(page.tasks[0])
      })
      .catch(() => {})
    return () => {
      current = false
    }
  }, [task, traceId])
  useEffect(() => {
    const key = diagnosticKey(row)
    if (!key || !chatLanding) return
    let current = true
    diagnosticDetail(key)
      .then((data) => {
        if (current) setExtra(data)
      })
      .catch(() => {
        if (current) fail(true)
      })
    return () => {
      current = false
    }
  }, [row, language, retry])
  const related = traceId ? inspection.events.filter((item) => item.traceId === traceId) : []
  if (task)
    for (const step of taskDiagnostics(task)) {
      if (!related.some((item) => same(item, step))) related.push(step)
    }
  related.sort((a, b) => a.time - b.time)
  function change(item: DiagnosticRow) {
    if (same(item, row)) return
    ask(false)
    copy(undefined)
    select(item)
    fail(false)
    setExtra(undefined)
    dialog.current?.scrollTo(0, 0)
    heading.current?.focus({ preventScroll: true })
  }
  const title = t(level === 'error' ? 'error' : 'diagnosis')
  const busy = !!session?.action || !!session?.data?.busy || !!session?.data?.turns.at(-1)?.pending
  return (
    <dialog
      className="diagnosis-sheet"
      ref={dialog}
      aria-label={title}
      onCancel={(e) => {
        e.preventDefault()
        e.stopPropagation()
        if (confirm) ask(false)
        else close()
      }}
      onMouseDown={(e) => {
        if (e.target === dialog.current) close()
      }}
    >
      <div className="sheet-content">
        <div className="row sheet-heading">
          <h3 ref={heading} tabIndex={-1} data-focus-anchor>
            {title}
          </h3>
          <button className="square" aria-label={t('close')} onClick={close}>
            <X />
          </button>
        </div>
        <section className={'sheet-status ' + level}>
          <strong>{entry?.title ?? code}</strong>
          {entry && <code>{code}</code>}
          {entry?.retryable !== undefined && <small>{t(entry.retryable ? 'retryable' : 'noRetry')}</small>}
        </section>
        <dl>
          {row.status && (
            <>
              <dt>{t('status')}</dt>
              <dd>{externalStatus(row.status, code)}</dd>
            </>
          )}
          <dt>{t('time')}</dt>
          <dd>{new Date(row.time).toLocaleString(language, { hourCycle: 'h23' })}</dd>
          <dt>{t('source')}</dt>
          <dd>{row.source}</dd>
          {row.op && (
            <>
              <dt>{t('op')}</dt>
              <dd>
                {actionTitles.get(row.op) && <>{actionTitles.get(row.op)} · </>}
                {row.op}
              </dd>
            </>
          )}
          {row.durationMs !== undefined && (
            <>
              <dt>{t('duration')}</dt>
              <dd>{row.durationMs} ms</dd>
            </>
          )}
          {row.taskId && (
            <>
              <dt>{t('task')}</dt>
              <dd>{row.taskId}</dd>
            </>
          )}
          {traceId && (
            <>
              <dt>Trace ID</dt>
              <dd>
                <code>{traceId}</code>
                <button
                  className="copy-trace"
                  aria-label={t('copy')}
                  onClick={async () => {
                    try {
                      await navigator.clipboard.writeText(traceId)
                      copy(true)
                    } catch {
                      copy(false)
                    }
                  }}
                >
                  <Copy />
                  {copied && t('copied')}
                </button>
                {copied === false && <p role="alert">{t('copyFailed')}</p>}
              </dd>
            </>
          )}
        </dl>
        <section className="diagnosis-body" aria-live="polite">
          {failed ? (
            <>
              <p>{t('detailFailed')}</p>
              <button
                onClick={() => {
                  fail(false)
                  refresh((n) => n + 1)
                }}
              >
                {t('retry')}
              </button>
            </>
          ) : extra ? (
            <p>{extra.summary}</p>
          ) : event && !chatLanding ? (
            <p>{t('noAccess')}</p>
          ) : (
            <p>{event && extra === undefined ? t('loading') : t('noDetail')}</p>
          )}
          {advice && (
            <>
              <h4>{t('advice')}</h4>
              <p>{advice}</p>
            </>
          )}
        </section>
        <div className="sheet-actions">
          {task && (
            <button onClick={() => openTrace(task)}>
              <GitBranch />
              {t('trace')}
            </button>
          )}
          {logs && traceId && (
            <button onClick={() => logs(traceId)}>
              <ScrollText />
              {t('viewLogs')}
            </button>
          )}
          {task && !task.imported && chatLanding && (
            <button onClick={() => usage(dayOf(last(task).timestamp))}>
              <ChartNoAxesColumn />
              {t('usage')}
            </button>
          )}
          {session?.data?.model && event && !confirm && (
            <button ref={prompt.trigger} disabled={busy} onClick={() => ask(true)}>
              <Sparkles />
              {t('explain')}
            </button>
          )}
        </div>
        {confirm && session && event && (
          <section className="sheet-confirm">
            <p>{t('aiHint')}</p>
            {session.error && <p role="alert">{session.error}</p>}
            <div className="sheet-actions">
              <button ref={prompt.cancel} onClick={() => ask(false)}>
                {t('cancel')}
              </button>
              <button
                className="primary"
                disabled={busy}
                onClick={async () => {
                  if (await session.submit('explain', { event })) showChat()
                }}
              >
                {t('confirmAI')}
              </button>
            </div>
          </section>
        )}
        {related.length > 1 && (
          <section className="sheet-events">
            <h4>{t('related')}</h4>
            {related.map((item, index) => (
              <button key={index} aria-current={same(row, item)} onClick={() => change(item)}>
                <i className={item.level} />
                <time>{time(item.time)}</time>
                <span>{item.code}</span>
                <ChevronRight />
              </button>
            ))}
          </section>
        )}
      </div>
    </dialog>
  )
}
