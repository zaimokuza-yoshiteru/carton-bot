// These counters describe measured usage. A missing metric is different from a measured zero.
export type Usage = {
  inputTokens?: number
  outputTokens?: number
  totalTokens?: number
  acu?: number
}

// Only computed summaries can carry a lower-bound marker. It is not an event input.
export type UsageSummary = Usage & { partial?: true }

export type Notice = {
  level: 'info' | 'success' | 'failure'
  taskId: string
  traceId: string
  title: string
  titles?: Partial<Record<'zh' | 'en', string>>
  code: string
  count?: number
  usage?: UsageSummary
  automatic: boolean
  phase?: 'start' | 'progress' | 'waiting' | 'completed' | 'failed' | 'blocked' | 'rejected'
}

const maxCounter = 2147483647
const acuScale = 1_000_000
const split = (u: Usage) => (u.inputTokens ?? 0) + (u.outputTokens ?? 0)

export function parseUsage(value: unknown): Usage | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return
  const result: Usage = {}
  for (const [key, amount] of Object.entries(value)) {
    if (typeof amount !== 'number' || !Number.isFinite(amount) || amount < 0 || amount > maxCounter) return
    if (key === 'acu') {
      if (Math.round(amount * acuScale) / acuScale !== amount) return
    } else if (
      (key !== 'inputTokens' && key !== 'outputTokens' && key !== 'totalTokens') ||
      !Number.isSafeInteger(amount)
    )
      return
    result[key] = amount
  }
  if (!Object.keys(result).length) return
  const { inputTokens, outputTokens, totalTokens } = result
  const known = split(result)
  if (known > (totalTokens ?? maxCounter)) return
  if (totalTokens === undefined && inputTokens !== undefined && outputTokens !== undefined)
    result.totalTokens = known
  return result
}

const measured = (u: Usage) => Math.max(u.totalTokens ?? 0, split(u))
const partial = (u: UsageSummary) => {
  const oneSide = (u.inputTokens === undefined) !== (u.outputTokens === undefined)
  return u.partial || (oneSide && (u.totalTokens ?? -1) < split(u))
}

// Only add independent measurements, never successive snapshots of a single source.
export function addUsage(a: UsageSummary | undefined, b: UsageSummary): UsageSummary {
  const sum = { ...a }
  for (const key of ['inputTokens', 'outputTokens'] as const) {
    if (b[key] !== undefined) sum[key] = (sum[key] ?? 0) + b[key]
  }
  // Preserve reported totals even if another source knows only one side of its token count.
  if (
    a?.totalTokens !== undefined ||
    b.totalTokens !== undefined ||
    (sum.inputTokens !== undefined && sum.outputTokens !== undefined)
  ) {
    sum.totalTokens = (a ? measured(a) : 0) + measured(b)
    if ((a && partial(a)) || partial(b)) sum.partial = true
  }
  if (b.acu !== undefined)
    sum.acu = (Math.round((sum.acu ?? 0) * acuScale) + Math.round(b.acu * acuScale)) / acuScale
  return sum
}
