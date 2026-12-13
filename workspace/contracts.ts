// The UI receives safe display data only. It cannot supply an invoker, actor, trace or tool result.
export interface ActionCard {
  id: string
  tool: string
  details: string[]
  expiresAt: number
}
export interface Turn {
  traceId: string
  at: number
  question: string
  text: string
  code: string
  status: 'waiting' | 'completed' | 'failed' | 'blocked' | 'rejected'
  options?: string[]
  pending?: ActionCard
  action?: string
}
export interface Field {
  name: string
  required: boolean
  kind: 'string' | 'integer' | 'number' | 'boolean' | 'json'
  label?: string
  options?: string[]
}
export interface Conversation {
  turns: Turn[]
  model: boolean
  dryRun: boolean
  approvalRequired: boolean
  busy: boolean
  running?: { traceId: string; question: string }
  capabilities: {
    type: 'tool' | 'flow'
    name: string
    title: string
    description: string
    level: string
    fields: Field[]
  }[]
}
