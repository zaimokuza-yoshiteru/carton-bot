import { useState } from 'react'
import type { AutomationRule, AutomationSchedule } from '../core/automation'
import { locale, messages } from '../i18n'
import zh from '../locales/zh/activity'
import en from '../locales/en/activity'

const t = messages(zh, en)
type EditProps = {
  rule: AutomationRule
  save: (s: AutomationSchedule) => void
  disabled: boolean
  close: () => void
}
export function EditTrigger({ rule, save, disabled, close }: EditProps) {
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
