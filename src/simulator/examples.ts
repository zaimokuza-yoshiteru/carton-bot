import zh from '../locales/zh/examples'
import en from '../locales/en/examples'

// Simulator records keep their original text. Match a whole built-in phrase, never a substring.
const translations = new Map<string, string>()
const numbered = new Map<string, string>()
for (const key of Object.keys(zh) as (keyof typeof zh)[]) {
  const source = zh[key]
  const entries = source.includes('{id}') ? numbered : translations
  entries.set(source, en[key])
}

export function exampleText(text: string, lang: 'zh' | 'en'): string {
  if (lang === 'zh') return text
  const exact = translations.get(text)
  if (exact !== undefined) return exact
  const id = /[0-9]+/.exec(text)?.[0]
  if (!id) return text
  const template = numbered.get(text.replace(id, '{id}'))
  return template?.replace('{id}', id) ?? text
}
