import { useCallback, useEffect, useRef, useState } from 'react'
import type { Conversation } from '../workspace/contracts'
import { hasAssistant } from './monitor'

function launch() {
  if (!hasAssistant) return { token: '', sessionId: '' }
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

type Route = 'state' | 'ask' | 'clear' | 'decide' | 'approval'

async function request(route: Route, data: object = {}): Promise<Conversation> {
  const resp = await fetch('/api/assistant/' + route, {
    method: 'POST',
    headers: {
      'X-Carton-Client': 'dashboard',
      'Content-Type': 'application/json',
      Authorization: 'Bearer ' + access.token
    },
    body: JSON.stringify({ ...data, sessionId: access.sessionId }),
    signal: AbortSignal.timeout(50000)
  })
  if (resp.status === 401) throw Error('本次授权已失效，请从桌面端或终端中的新链接进入。')
  if (resp.status === 409) {
    const problem = await resp.json().catch(() => null)
    if (problem?.code === 'APPROVAL_CHANGED')
      throw Error('其他窗口已切换操作审批，本次未执行。请刷新后核对。')
    throw Error('会话状态已变化，请刷新对话。')
  }
  if (resp.status === 429) throw Error('工作台繁忙，请稍后重试。')
  if (!resp.ok && route === 'approval') throw Error('审批设置保存失败，请刷新后重试。')
  if (!resp.ok) throw Error('未能获取结果，请核对执行记录。')
  return resp.json()
}

// Settings and chat share one server snapshot. A read started before a write cannot replace its result.
export function useConversation(active: boolean) {
  const [data, setData] = useState<Conversation>()
  const [error, setError] = useState('')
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
      setError('')
    } catch (e) {
      if (current === revision.current) setError(e instanceof Error ? e.message : '连接中断')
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
  }, [active, refresh])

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
      setError('')
      return true
    } catch (e) {
      setError(
        e instanceof Error && e.name === 'Error'
          ? e.message
          : route === 'approval'
            ? '无法确认审批设置，请刷新后核对。'
            : '连接已中断，请刷新对话核对结果，勿重复提交。'
      )
      return false
    } finally {
      posting.current = false
      setAction(undefined)
    }
  }
  return { data, action, error, refresh, submit }
}

export type ChatSession = ReturnType<typeof useConversation>
