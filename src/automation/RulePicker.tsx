import { BellDot, ChevronRight, Clock3, FlaskConical, TriangleAlert, Workflow } from 'lucide-react'
import type { AutomationRule, AutomationRun } from '../core/automation'
import { labels } from '../core/runtime'
import { locale, messages } from '../i18n'
import zh from '../locales/zh/activity'
import en from '../locales/en/activity'

const t = messages(zh, en)

export function timing(rule: AutomationRule, s = rule.schedule) {
  if (s.kind === 'interval') return t('per', { n: s.minutes })
  if (s.kind === 'daily') return t('daily') + ' ' + s.time
  return s.kind === 'manual' && rule.eventOnly ? t('off') : t(s.kind)
}

type Props = {
  rules: AutomationRule[]
  runs: AutomationRun[]
  current: string
  choose: (id: string) => void
}

export function RulePicker({ rules, runs, current, choose }: Props) {
  const choices = rules.map((rule) => {
    const recent = runs.find((run) => run.id === rule.id)
    const pending = runs.some((run) => run.id === rule.id && run.pending)
    const Icon = pending
      ? BellDot
      : rule.needsReview
        ? TriangleAlert
        : rule.guide
          ? FlaskConical
          : rule.schedule.kind === 'event'
            ? Workflow
            : Clock3
    let hint = timing(rule)
    if (pending) hint = t('attention')
    else if (rule.needsReview) hint = t('checkTrigger')
    else if (rule.active) hint = t('active', { n: rule.active })
    else if (rule.demo && recent && rule.schedule.kind === 'manual') hint = labels[recent.status]
    return { rule, Icon, hint }
  })
  return (
    <>
      <select
        className="rule-picker"
        aria-label={t('chooseRule')}
        value={current}
        onChange={(event) => choose(event.target.value)}
      >
        {choices.map(({ rule, hint }) => (
          <option key={rule.id} value={rule.id}>
            {rule.title[locale()]} · {hint}
          </option>
        ))}
      </select>
      <div className="activity-card rule-list" role="group" aria-label={t('chooseRule')}>
        {choices.map(({ rule, Icon, hint }) => (
          <button key={rule.id} aria-pressed={rule.id === current} onClick={() => choose(rule.id)}>
            <Icon />
            <span>
              <strong>{rule.title[locale()]}</strong>
              {rule.demo && <em>{t('demo')}</em>}
              <small>{hint}</small>
            </span>
            <ChevronRight />
          </button>
        ))}
      </div>
    </>
  )
}
