import { useCallback, useEffect, useRef, useState } from 'react'
import type { DiagnosticKey, DiagnosticDetail } from './core/diagnosis'
import type { Conversation } from '../workspace/contracts'
import type { AutomationCommand, AutomationSnapshot } from './core/automation'
import { hasAssistant } from './monitor'
import { locale, messages } from './i18n'
import zh from './locales/zh/chat'
import en from './locales/en/chat'

const tr = messages(zh, en)
class RequestFailure extends Error {
  constructor(readonly key: keyof typeof zh) {
    super(key)
  }
}

function launch() {
  if (!hasAssistant || window.cartonDesktop?.companion) return { token: '', sessionId: '' }
  const empty = { token: '', sessionId: crypto.randomUUID() }
  const token = new URLSearchParams(location.hash.slice(1)).get('access')
  if (token) history.replaceState(null, '', location.pathname)
  try {
    if (token && /^[a-f0-9]{64}$/.test(token)) sessionStorage.setItem('carton.access', token)
    const sessionId = sessionStorage.getItem('carton.session') || empty.sessionId
    sessionStorage.setItem('carton.session', sessionId)
    return { token: sessionStorage.getItem('carton.access') || '', sessionId }
  } catch {
    return { ...empty, token: token || '' }
  }
}
const access = launch()
export const chatLanding = !!access.token
export function bindDesktopSession() {
  if (chatLanding) window.cartonDesktop?.bindSession(access.sessionId)
}

type Route = 'state' | 'ask' | 'clear' | 'decide' | 'approval' | 'explain'

export async function automationRequest(command: AutomationCommand): Promise<AutomationSnapshot> {
  return request('automation', command)
}
export async function diagnosticDetail(event: DiagnosticKey): Promise<DiagnosticDetail | null> {
  if (!chatLanding) return null
  const resp = await post('diagnostic', event, 5000)
  if (!resp.ok) throw Error('DETAIL_UNAVAILABLE')
  return resp.json()
}
function post(route: Route | 'automation' | 'diagnostic', payload: object, timeout: number) {
  return fetch('/api/assistant/' + route, {
    method: 'POST',
    headers: {
      'X-Carton-Client': 'dashboard',
      'Accept-Language': locale(),
      'Content-Type': 'application/json',
      Authorization: 'Bearer ' + access.token
    },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(timeout)
  })
}
async function request(route: 'automation', data: AutomationCommand): Promise<AutomationSnapshot>
async function request(route: Route, data?: object): Promise<Conversation>
async function request(
  route: Route | 'automation',
  data: object = {}
): Promise<Conversation | AutomationSnapshot> {
  const resp = await post(
    route,
    route === 'automation' ? data : { ...data, sessionId: access.sessionId },
    route === 'automation' ? 7000 : 50000
  )
  if (route === 'automation' && !resp.ok) {
    const problem = await resp.json().catch(() => null)
    throw Error(problem?.code ?? 'AUTOMATION_UNAVAILABLE')
  }
  if (resp.status === 401) throw new RequestFailure('expired')
  if (resp.status === 409) {
    const problem = await resp.json().catch(() => null)
    throw new RequestFailure(problem?.code === 'APPROVAL_CHANGED' ? 'approvalChanged' : 'stale')
  }
  if (resp.status === 429) throw new RequestFailure('busy')
  if (!resp.ok) throw new RequestFailure(route === 'approval' ? 'saveFailed' : 'resultUnavailable')
  return resp.json()
}

// Settings and chat share one server snapshot. A read started before a write cannot replace its result.
export function useConversation(active: boolean) {
  const language = locale()
  const [data, setData] = useState<Conversation>()
  const [error, setError] = useState<keyof typeof zh>()
  const [action, setAction] = useState<Route>()
  const posting = useRef(false)
  const revision = useRef(0)

  const refresh = useCallback(async () => {
    if (!chatLanding || posting.current) return
    const current = ++revision.current
    try {
      const next = await request('state')
      if (current !== revision.current) return
      setData(next)
      setError(undefined)
    } catch (e) {
      if (current === revision.current) setError(e instanceof RequestFailure ? e.key : 'disconnected')
    }
  }, [])

  useEffect(() => {
    if (!active || !chatLanding) return
    refresh()
    window.addEventListener('focus', refresh)
    return () => {
      revision.current++
      window.removeEventListener('focus', refresh)
    }
  }, [active, language, refresh])

  useEffect(() => {
    if (!active || !data || action || error) return
    const card = data.turns.at(-1)?.pending
    if (!data.busy && !card) return
    const timer = window.setTimeout(
      refresh,
      data.busy ? 1200 : Math.max(500, card!.expiresAt - Date.now() + 20)
    )
    return () => window.clearTimeout(timer)
  }, [active, data, action, error, refresh])

  async function submit(route: Exclude<Route, 'state'>, payload: object) {
    if (!chatLanding || posting.current || !data) return false
    posting.current = true
    revision.current++
    setAction(route)
    try {
      const body = route === 'ask' ? { ...payload, expectedApprovalRequired: data.approvalRequired } : payload
      setData(await request(route, body))
      setError(undefined)
      return true
    } catch (e) {
      setError(
        e instanceof RequestFailure ? e.key : route === 'approval' ? 'approvalUnknown' : 'resultUnknown'
      )
      return false
    } finally {
      posting.current = false
      setAction(undefined)
      // A language change during a mutation can refresh the catalog, never replay the mutation.
      if (language !== locale()) refresh()
    }
  }
  return { data, action, error: error ? tr(error) : '', refresh, submit }
}

export type ChatSession = ReturnType<typeof useConversation>
