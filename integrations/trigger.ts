import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { homedir } from 'node:os'
import type { Step } from './client'

export type TriggerReceipt = { traceId: string; duplicate: boolean; status: Step['status']; code: string }

const alias = (id: unknown): id is string => typeof id === 'string' && /^[a-z][a-z0-9_-]{0,47}$/.test(id)

// The collector supplies a stable delivery ID. A timeout must not lead to a fresh ID.
export function createTrigger(
  source: string,
  { port, home = join(homedir(), '.carton-bot') }: { port?: string | number; home?: string } = {}
) {
  const target = Number(port ?? (process.env.CARTON_URL ? new URL(process.env.CARTON_URL).port : 4397))
  if (!Number.isInteger(target) || target < 1 || target > 65535) throw Error('INVALID_PORT')
  const token = readFileSync(join(home, 'trigger.token'), 'utf8').trim()
  async function post<T>(body: object): Promise<T> {
    const response = await fetch('http://127.0.0.1:' + target + '/v1/triggers', {
      method: 'POST',
      redirect: 'error',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
      signal: AbortSignal.timeout(5000),
      body: JSON.stringify(body)
    }).catch(() => {
      throw Error('TRIGGER_UNAVAILABLE')
    })
    const result = (await response.json().catch(() => null)) as (T & { code?: string }) | null
    if (!response.ok || !result) {
      const code = result?.code
      throw Error(typeof code === 'string' && /^[A-Z_]{1,64}$/.test(code) ? code : 'TRIGGER_REJECTED')
    }
    return result
  }
  return {
    /** Read before each polling cycle. An empty list or a failure means skip all groups. */
    async groups(code: string): Promise<string[]> {
      const { groups } = await post<{ groups: unknown }>({ type: 'groups', source, code })
      if (
        !Array.isArray(groups) ||
        groups.length > 64 ||
        !groups.every(alias) ||
        new Set(groups).size !== groups.length
      )
        throw Error('TRIGGER_REJECTED')
      return groups
    },
    async send(code: string, eventId: string, group?: string): Promise<TriggerReceipt> {
      if (typeof eventId !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(eventId))
        throw Error('INVALID_EVENT_ID')
      if (group !== undefined && !alias(group)) throw Error('GROUP_NOT_ALLOWED')
      return post<TriggerReceipt>({ type: 'trigger', source, code, eventId, group })
    }
  }
}
