// Child process only. Exit between a write attempt and the commit of its result.
import { z } from 'zod'
import { Executor, defineTool } from '../executor'

const write = defineTool({
  name: 'change',
  title: '更新样例',
  description: '模拟有外部效果的写操作',
  input: z.strictObject({ item: z.string() }),
  level: 'irreversible',
  carton: { tool: 'sample', label: '项目检查', role: 'quality', action: 'change', stage: 4 },
  resources: ['browser'],
  confirm: ({ item }) => [item],
  handler: () => process.exit(42)
})
if (require.main === module) {
  const app = new Executor({ database: process.argv[2], tools: [write], levels: ['irreversible'] })
  app
    .invoke({ type: 'tool', name: 'change', args: { item: 'fixture' } }, { traceId: 'crashed' })
    .then(({ pending }) => app.decide(pending!.id, 'approved'))
}
export default write
