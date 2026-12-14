import { messages, locale } from './i18n'
import zh from './locales/zh/records'
import en from './locales/en/records'
import { errorDefinition } from './monitor'

export const recordText = messages(zh, en)
export function dayOf(timestamp: number) {
  const date = new Date(timestamp)
  return [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, '0'),
    String(date.getDate()).padStart(2, '0')
  ].join('-')
}

export function describeCode(code: string) {
  const entry = errorDefinition(code)
  if (entry)
    return {
      title: entry.title[locale()],
      suggestion: entry.suggestion?.[locale()],
      retryable: entry.retryable
    }
  const t = recordText
  switch (code) {
    case 'TOOL_FAILED':
      return { title: t('failedRun'), suggestion: t('failedHelp') }
    case 'VERIFY_FAILED':
      return { title: t('verifyFailed'), suggestion: t('verifyHelp') }
    case 'WAIT_TIMEOUT':
      return { title: t('waitTimeout'), suggestion: t('waitHelp') }
  }
}
