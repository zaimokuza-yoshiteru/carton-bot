export type Locale = 'zh' | 'en'
const storageKey = 'carton.locale'

function preferred(): Locale {
  try {
    return typeof window !== 'undefined' && window.localStorage.getItem(storageKey) === 'en' ? 'en' : 'zh'
  } catch {
    return 'zh'
  }
}

let current = preferred()
export function locale() {
  return current
}

function setDocumentLanguage() {
  if (typeof document !== 'undefined') document.documentElement.lang = current === 'zh' ? 'zh-CN' : 'en'
}
setDocumentLanguage()

export function setLocale(next: Locale) {
  current = next
  setDocumentLanguage()
  if (typeof window === 'undefined') return
  try {
    window.localStorage.setItem(storageKey, next)
  } catch {
    window.dispatchEvent(new Event('storage-failed'))
  }
}

type Values = Record<string, string | number>

export function messages<K extends string>(zh: Record<K, string>, en: Record<K, string>) {
  return (key: K, values?: Values): string => {
    const text = (current === 'en' ? en : zh)[key]
    return values
      ? text.replace(/\{(\w+)\}/g, (match, name) =>
          Object.hasOwn(values, name) ? String(values[name]) : match
        )
      : text
  }
}
