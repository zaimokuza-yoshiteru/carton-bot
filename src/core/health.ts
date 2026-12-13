// Use the same heartbeat policy for conversation results and the diagnostics panel.
interface Heartbeat {
  intervalSeconds?: number
  lastSeen: number
  lastPoll: number
  level?: string
  pollLevel?: string
}
export function healthStatus(source: Heartbeat, startedAt?: number, now = Date.now()) {
  const { intervalSeconds, lastSeen, lastPoll } = source
  const seen = intervalSeconds ? lastPoll : lastSeen
  if (!seen) return intervalSeconds && startedAt && now - startedAt < 90000 ? '启动中' : '待接入'
  if (intervalSeconds && now - seen > Math.max(15000, intervalSeconds * 3000)) return '已超时'
  const level = intervalSeconds ? source.pollLevel : source.level
  return level === 'error' ? '异常' : level === 'warn' ? '警告' : '已上报'
}
