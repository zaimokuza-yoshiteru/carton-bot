import zh from '../locales/zh/core'
import en from '../locales/en/core'
import { locale } from '../i18n'
import { actionTitles, names } from './catalog'
import { exampleText } from '../simulator/examples'
import { focusStep } from './focus'
import type { Task } from './runtime'

// Localize copies only. Trace IDs, original events and the simulator's consent scope stay untouched.
export function displayTask(task: Task): Task {
  if (task.scenario === 'external') {
    const steps = task.steps.map((step) => ({ ...step, title: actionTitles.get(step.op) ?? step.title }))
    const focus = focusStep(steps)
    const tool = focus && names.get(focus.op.split('.')[0])
    return {
      ...task,
      name: task.taskTitle?.[locale()] ?? (focus && tool ? tool + ' · ' + focus.title : task.name),
      steps,
      events: task.events.map((event) =>
        event.summary === zh.stale
          ? locale() === 'en'
            ? { ...event, title: en.expired, summary: en.stale }
            : event
          : { ...event, title: actionTitles.get(event.op) ?? event.title }
      )
    }
  }
  if (locale() === 'zh') return task
  const text = (value: string) => exampleText(value, 'en')
  const step = <T extends { title: string; summary: string }>(item: T) => ({
    ...item,
    title: text(item.title),
    summary: text(item.summary)
  })
  return {
    ...task,
    name: text(task.name),
    result: text(task.result),
    steps: task.steps.map(step),
    events: task.events.map(step),
    confirmation: task.confirmation && {
      ...task.confirmation,
      title: text(task.confirmation.title),
      scope: text(task.confirmation.scope)
    }
  }
}
