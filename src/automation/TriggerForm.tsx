import { useRef, useState } from 'react'
import { Pause, SlidersHorizontal } from 'lucide-react'
import { dateTime } from './RunDetails'
import type { AutomationRule, AutomationSchedule } from '../core/automation'
import { timing } from './RulePicker'
import { locale, messages } from '../i18n'
import zh from '../locales/zh/activity'
import en from '../locales/en/activity'

const t = messages(zh, en)

type SummaryProps = {
  rule: AutomationRule
  disabled: boolean
  configure: () => void
  disableTrigger: () => void
}
export function TriggerSummary({ rule, disabled, configure, disableTrigger }: SummaryProps) {
  const editTrigger = useRef<HTMLButtonElement>(null)
  return (
    <div className="activity-line rule-schedule">
      <div role="status">
        <strong>{timing(rule)}</strong>
        {rule.defaultSchedule && !rule.needsReview && (
          <small className="trigger-source">{t(rule.followsDefault ? 'followCode' : 'personal')}</small>
        )}
        {rule.nextAt && <p>{t('nextAt', { time: dateTime(rule.nextAt) })}</p>}
        {rule.schedule.kind === 'event' && (
          <p>
            {rule.event?.source} · {rule.event?.code}
          </p>
        )}
        {rule.defaultSchedule && !rule.followsDefault && !rule.needsReview && (
          <p>{t('codeDefault', { schedule: timing(rule, rule.defaultSchedule) })}</p>
        )}
      </div>
      <div className="activity-buttons">
        {rule.followsDefault && rule.schedule.kind !== 'manual' && (
          <button
            className="soft"
            disabled={disabled}
            onClick={() => {
              // The stop action disappears on success. Keep keyboard focus on its neighbour.
              editTrigger.current?.focus({ preventScroll: true })
              disableTrigger()
            }}
          >
            <Pause />
            {t('disableTrigger')}
          </button>
        )}
        <button
          ref={editTrigger}
          className="soft"
          aria-disabled={disabled}
          onClick={() => {
            if (!disabled) configure()
          }}
        >
          <SlidersHorizontal />
          {t('configure')}
        </button>
      </div>
    </div>
  )
}

type EditProps = {
  rule: AutomationRule
  current?: AutomationRule
  error?: string
  reload: () => void
  save: (s: AutomationSchedule | 'default') => void
  disabled: boolean
  close: () => void
}
export function EditTrigger({ rule, current, error, reload, save, disabled, close }: EditProps) {
  const s = rule.schedule
  const [kind, setKind] = useState<AutomationSchedule['kind'] | 'default'>(
    rule.followsDefault ? 'default' : s.kind
  )
  const effective = kind === 'default' ? rule.defaultSchedule?.kind : kind
  // Polls can observe a stop from a different window while this form is open.
  // Ignore routine changes to nextAt and run status, but never overwrite a changed trigger.
  const stale =
    current?.id !== rule.id ||
    current.followsDefault !== rule.followsDefault ||
    current.needsReview !== rule.needsReview ||
    JSON.stringify(current.schedule) !== JSON.stringify(s)
  const saveDisabled = disabled || !!error || stale || (kind === 'default' && !!rule.followsDefault)
  const [minutes, changeMinutes] = useState(s.kind === 'interval' ? String(s.minutes) : '15')
  const [at, changeTime] = useState(s.kind === 'daily' ? s.time : '09:00')
  return (
    <form
      className="activity-form"
      onSubmit={(e) => {
        e.preventDefault()
        if (saveDisabled) return
        if (kind === 'default') return save('default')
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
          {rule.defaultSchedule && (
            <option value="default">
              {t('followCode')} · {timing(rule, rule.defaultSchedule)}
            </option>
          )}
          <option value="manual">{t(rule.eventOnly ? 'off' : 'manual')}</option>
          {!rule.eventOnly && <option value="daily">{t('daily')}</option>}
          {!rule.eventOnly && <option value="interval">{t('interval')}</option>}
          {rule.event && <option value="event">{t('event')}</option>}
        </select>
      </label>
      {kind === 'daily' && (
        <label>
          {t('at')}
          <input
            disabled={disabled}
            required
            type="time"
            value={at}
            onChange={(e) => changeTime(e.target.value)}
          />
        </label>
      )}
      {kind === 'interval' && (
        <label>
          {t('every')}
          <input
            disabled={disabled}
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
      {effective === 'event' && (
        <code>
          {rule.event?.source} · {rule.event?.code}
        </code>
      )}
      <div>
        {rule.defaultSchedule && <p>{t(kind === 'default' ? 'followHint' : 'personalHint')}</p>}
        <p>{t(effective === 'event' ? 'eventHint' : 'scheduleHint')}</p>
      </div>
      {stale ? <p role="alert">{t('scheduleChanged')}</p> : error ? <p role="alert">{error}</p> : null}
      <div className="activity-buttons">
        <button type="button" className="soft" disabled={disabled} onClick={close}>
          {t('cancel')}
        </button>
        {error && !stale && (
          <button type="button" className="soft" onClick={reload}>
            {t('retry')}
          </button>
        )}
        <button className="primary" disabled={saveDisabled}>
          {t('save')}
        </button>
      </div>
    </form>
  )
}
