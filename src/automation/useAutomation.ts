import { useState, useEffect, useRef, useCallback } from 'react'
import { automationRequest } from '../assistant'
import type { AutomationSnapshot, AutomationCommand } from '../core/automation'
import type zh from '../locales/zh/activity'

// A response from a background poll must never overwrite a run or approval submitted after it.
export function useAutomation() {
  const [snapshot, set] = useState<AutomationSnapshot>()
  const [writing, busy] = useState(false)
  const [issue, fail] = useState<keyof typeof zh>()
  const [offline, disconnect] = useState(false)
  const mutating = useRef(false)
  const revision = useRef(0)
  const refresh = useCallback(async () => {
    if (mutating.current) return
    const current = ++revision.current
    try {
      const latest = await automationRequest({ type: 'list' })
      if (current === revision.current) {
        set(latest)
        disconnect(false)
        return true
      }
    } catch {
      if (current === revision.current) disconnect(true)
    }
  }, [])
  const active = !!snapshot?.rules.some((rule) => rule.active)
  useEffect(() => {
    let stopped = false,
      timer = 0
    async function read() {
      if (!document.hidden) await refresh()
      if (!stopped) timer = window.setTimeout(read, active ? 1000 : 5000)
    }
    void read()
    window.addEventListener('focus', refresh)
    return () => {
      stopped = true
      clearTimeout(timer)
      revision.current++
      window.removeEventListener('focus', refresh)
    }
  }, [refresh, active])
  async function change(command: Exclude<AutomationCommand, { type: 'list' | 'trigger' }>) {
    if (mutating.current) return
    mutating.current = true
    revision.current++
    busy(true)
    fail(undefined)
    try {
      set(await automationRequest(command))
      disconnect(false)
      return true
    } catch (error) {
      const code = error instanceof Error ? error.message : ''
      fail(
        code === 'AUTOMATION_BUSY'
          ? 'busy'
          : code === 'CONFIRM_INVALID' || code === 'GROUPS_CHANGED'
            ? 'change'
            : 'noRepeat'
      )
    } finally {
      mutating.current = false
      busy(false)
    }
  }

  return { snapshot, writing, offline, issue, refresh, change, clearIssue: () => fail(undefined) }
}
