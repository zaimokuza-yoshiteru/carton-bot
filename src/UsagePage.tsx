import { ActivityPage } from './shell/ActivityPage'
import { useState, useEffect } from 'react'
import { History, ChevronLeft, ChevronRight, RefreshCw, ScrollText } from 'lucide-react'
import { metersOf, measured, partial } from './core/activity'
import { usageLabel } from './core/desktop'
import { names } from './core/catalog'
import { locale, messages } from './i18n'
import type { DailyReport, DailyTotals } from './core/usage-report'
import { recordText } from './records'
import type { HistoryQuery } from './core/history'
import { dailyUsage } from './monitor'
import zh from './locales/zh/activity'
import en from './locales/en/activity'

const t = messages(zh, en)
const states = ['completed', 'failed', 'blocked', 'rejected'] as const
const colors = ['var(--green)', 'var(--red)', 'var(--amber)', 'var(--muted)']
const total = (row: DailyTotals) => states.reduce((n, k) => n + row[k], 0)
const fmt = (n?: number) => (n === undefined ? '—' : n.toLocaleString(locale(), { maximumFractionDigits: 6 }))
function shift(day: string, offset: number) {
  const d = new Date(day + 'T12:00:00Z')
  d.setUTCDate(d.getUTCDate() + offset)
  return d.toISOString().slice(0, 10)
}
function Summary({ data }: { data: DailyReport }) {
  const n = total(data)
  let end = 0
  const stops = states.map((k, i) => {
    const start = end
    end += (data[k] * 100) / (n || 1)
    return colors[i] + ' ' + start + '% ' + end + '%'
  })
  const u = data.usage
  const meters = metersOf(u)
  const tokens =
    u.totalTokens === undefined && u.inputTokens === undefined && u.outputTokens === undefined
      ? undefined
      : measured(u)
  const fraction = (amount?: number) => ((amount ?? 0) * 100) / (tokens || 1) + '%'
  return (
    <div className="daily-cards">
      <section className="activity-card">
        <h3>{t('tasks')}</h3>
        <div className="daily-outcomes">
          <div
            className="daily-wheel"
            style={{ background: n ? 'conic-gradient(' + stops.join(',') + ')' : undefined }}
          >
            <b>{fmt(n)}</b>
          </div>
          <div>
            {states.map((k, i) => (
              <div className="metric" key={k}>
                <i style={{ background: colors[i] }} />
                {t(k)}
                <b>{fmt(data[k])}</b>
              </div>
            ))}
          </div>
        </div>
      </section>
      <section className="activity-card">
        <h3>{t('tokens')}</h3>
        <strong className="daily-number">
          {partial(u) ? '≥ ' : ''}
          {fmt(tokens)}
        </strong>
        <div className="daily-bar" aria-hidden>
          <i style={{ width: fraction(u.inputTokens) }} />
          <i style={{ width: fraction(u.outputTokens) }} />
        </div>
        <div className="metric">
          <i />
          {t('input')}
          <b>{fmt(u.inputTokens)}</b>
        </div>
        <div className="metric">
          <i style={{ background: 'var(--green)' }} />
          {t('output')}
          <b>{fmt(u.outputTokens)}</b>
        </div>
      </section>
      <section className="activity-card">
        <h3>{t('other')}</h3>
        {u.acu === undefined && !meters.length && <p>{t('unreported')}</p>}
        {u.acu !== undefined && (
          <div className="meter-unit">
            <strong>{fmt(u.acu)}</strong> ACU
          </div>
        )}
        {meters.map((m) => (
          <div className="meter-unit" key={(m.source ?? '') + ':' + m.unit}>
            <strong>{fmt(m.amount)}</strong> {m.unit} <small>{m.source}</small>
          </div>
        ))}
      </section>
    </div>
  )
}
type Props = {
  history: (filters: HistoryQuery) => void
  date: string
  pick: (date: string) => void
  inspect: (query: string) => void
}
export function UsagePage({ date, pick, inspect, history }: Props) {
  const [data, set] = useState<DailyReport>()
  const [group, choose] = useState<'tools' | 'sources'>('tools')
  const [error, fail] = useState(false)
  const [tick, reload] = useState(0)
  useEffect(() => {
    let closed = false,
      busy = false
    async function refresh() {
      if (busy || closed) return
      busy = true
      try {
        const result = await dailyUsage(date)
        if (!closed) {
          set(result)
          fail(false)
        }
      } catch {
        if (!closed) fail(true)
      } finally {
        busy = false
      }
    }
    fail(false)
    void refresh()
    const timer = window.setInterval(() => {
      if (!document.hidden && !date) void refresh()
    }, 15000)
    window.addEventListener('focus', refresh)
    return () => {
      closed = true
      clearInterval(timer)
      window.removeEventListener('focus', refresh)
    }
  }, [date, tick])
  const day = date || data?.today
  const rows = data && data.date === day ? data[group] : undefined
  function selectDay(value: string) {
    if (value.length === 10 && value >= '0001-01-01' && data && value <= data.today)
      pick(value === data.today ? '' : value)
  }
  return (
    <ActivityPage
      title={t('usage')}
      hint={t('usageHint')}
      actions={
        <div className="activity-buttons day-picker">
          <button
            className="square"
            aria-label={t('prev')}
            disabled={!day || day === '0001-01-01'}
            onClick={() => selectDay(shift(day!, -1))}
          >
            <ChevronLeft />
          </button>
          <input
            type="date"
            aria-label={t('date')}
            value={day ?? ''}
            max={data?.today}
            min="0001-01-01"
            onChange={(e) => selectDay(e.target.value)}
          />
          <button
            className="square"
            aria-label={t('next')}
            disabled={!day || day === data?.today}
            onClick={() => selectDay(shift(day!, 1))}
          >
            <ChevronRight />
          </button>
          <button className="soft" disabled={!date} onClick={() => pick('')}>
            {t('today')}
          </button>
          <button className="square" aria-label={t('retry')} onClick={() => reload((n) => n + 1)}>
            <RefreshCw />
          </button>
        </div>
      }
    >
      {error && <p role="alert">{t('failedLoad')}</p>}
      {data && rows ? (
        <>
          <Summary data={data} />
          <section className="activity-card daily-details">
            <div className="activity-line">
              <h3>{t('details')}</h3>
              <div className="activity-toggle">
                {(['tools', 'sources'] as const).map((k) => (
                  <button key={k} aria-pressed={group === k} onClick={() => choose(k)}>
                    {t(k)}
                  </button>
                ))}
              </div>
            </div>
            {!rows.length ? (
              <p className="activity-empty">{t('empty')}</p>
            ) : (
              rows.map((row) => (
                <div key={row.id} className="daily-item">
                  <div>
                    <strong>{group === 'tools' ? (names.get(row.id) ?? row.id) : row.id}</strong>
                    <p>
                      {states
                        .filter((k) => row[k] > 0)
                        .map((k) => t(k) + ' ' + fmt(row[k]))
                        .join(' · ') || t('tasks') + ' 0'}
                    </p>
                  </div>
                  <div>
                    <small>{t('quantity')}</small>
                    <div>{usageLabel(row.usage, locale(), true) || '—'}</div>
                  </div>
                  <div className="activity-buttons daily-links">
                    <button
                      className="soft"
                      onClick={() =>
                        history({
                          date: data.date,
                          ...(group === 'tools' ? { tool: row.id } : { source: row.id })
                        })
                      }
                    >
                      <History />
                      {recordText('relatedHistory')}
                    </button>
                    <button className="soft" onClick={() => inspect(row.id)}>
                      <ScrollText />
                      {t('recent')}
                    </button>
                  </div>
                </div>
              ))
            )}
          </section>
          <p className="activity-note">
            {data.demo && <b>{t('demoData')} · </b>}
            {data.coverageStart
              ? t('since', { time: new Date(data.coverageStart).toLocaleString(locale()) }) + ' · '
              : ''}
            {t('notes')}
          </p>
        </>
      ) : (
        !error && <p role="status">{t('loading')}</p>
      )}
    </ActivityPage>
  )
}
