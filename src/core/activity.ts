// These counters describe measured usage. A missing metric is different from a measured zero.
export type Usage = {
  inputTokens?: number
  outputTokens?: number
  totalTokens?: number
  /** Legacy alias for { amount, unit: 'ACU' }. */
  acu?: number
  amount?: number
  unit?: string
}

export type Meter = { unit: string; amount: number; source?: string }
// Only computed summaries can carry a lower-bound marker. It is not an event input.
export type UsageSummary = Usage & { partial?: true; meters?: Meter[] }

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
const scale = 1_000_000
export const units = (value: number) => Math.round(value * scale)
export const quantity = (value: number) => value / scale
const unitPattern = /^[A-Za-z][A-Za-z0-9_-]{0,31}$/
const split = (u: Usage) => (u.inputTokens ?? 0) + (u.outputTokens ?? 0)

export function parseUsage(value: unknown): Usage | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return
  const result: Usage = {}
  for (const [key, amount] of Object.entries(value)) {
    if (key === 'unit') {
      if (typeof amount !== 'string' || !unitPattern.test(amount)) return
      result.unit = amount
      continue
    }
    if (typeof amount !== 'number' || !Number.isFinite(amount) || amount < 0 || amount > maxCounter) return
    if (key === 'acu' || key === 'amount') {
      if (quantity(units(amount)) !== amount) return
    } else if (
      (key !== 'inputTokens' && key !== 'outputTokens' && key !== 'totalTokens') ||
      !Number.isSafeInteger(amount)
    )
      return
    result[key] = amount
  }
  if (!Object.keys(result).length) return
  if ((result.amount === undefined) !== (result.unit === undefined)) return
  if (result.unit !== undefined) {
    if (result.acu !== undefined) return
    if (result.unit.toUpperCase() === 'ACU') {
      result.acu = result.amount
      delete result.amount
      delete result.unit
    }
  }
  const { inputTokens, outputTokens, totalTokens } = result
  const known = split(result)
  if (known > (totalTokens ?? maxCounter)) return
  if (totalTokens === undefined && inputTokens !== undefined && outputTokens !== undefined)
    result.totalTokens = known
  return result
}

// Each external update carries one optional pair. A task can accumulate many different units.
export function metersOf(usage: UsageSummary) {
  if (usage.amount !== undefined && usage.unit) return [{ unit: usage.unit, amount: usage.amount }] as Meter[]
  return usage.meters ?? []
}

export const measured = (u: Usage) => Math.max(u.totalTokens ?? 0, split(u))
export const partial = (u: UsageSummary) => {
  const oneSide = (u.inputTokens === undefined) !== (u.outputTokens === undefined)
  return u.partial || (oneSide && (u.totalTokens ?? -1) < split(u))
}

// Only add independent measurements, never successive snapshots of a single source.
export function addUsage(a: UsageSummary | undefined, b: UsageSummary): UsageSummary {
  const sum: UsageSummary = { ...a }
  delete sum.amount
  delete sum.unit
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
  if (b.acu !== undefined) sum.acu = quantity(units(sum.acu ?? 0) + units(b.acu))
  const meters = new Map<string, Meter>()
  for (const meter of [...metersOf(a ?? {}), ...metersOf(b)]) {
    const key = (meter.source ?? '') + ':' + meter.unit
    const previous = meters.get(key)
    meters.set(key, { ...meter, amount: quantity(units(previous?.amount ?? 0) + units(meter.amount)) })
  }
  if (meters.size) sum.meters = [...meters.values()]
  return sum
}
