# Carton 执行器 SDK

`@carton-bot/executor` 供 Node.js 24 及以上的受信宿主使用。每个宿主创建一个长期运行的 `Executor`，把工具和流程作为 TypeScript 模块传入。对话、定时任务和人工入口可共用同一实例。SDK 不依赖 React、Electron 或本机监控服务。

## 从源码试用

从 Carton Bot 源码根目录执行 `npm run package:sdk`，生成 `release/carton-bot-executor-0.1.0.tgz`。压缩包包含编译产物、类型声明、说明和包元数据，已设置 `private: true`。当前版本仅用于本地验证，尚未发布到 npm。

使用方将压缩包放入自己项目的 `vendor/` 目录，执行以下命令并保留锁文件。SDK 和使用方声明同一版本的 Zod，以便共用输入 schema。

```sh
npm install --ignore-scripts --save-exact ./vendor/carton-bot-executor-0.1.0.tgz zod@4.6.6
```

## 注册第一个工具

使用源码时从 `../executor` 引入。独立项目安装上一步生成的 SDK 压缩包和相同版本的 Zod 4 后，使用以下导入方式。这个示例只读取内存中的测试数据。

```ts
import { Executor, defineFlow, defineTool } from '@carton-bot/executor'
import { z } from 'zod'

const input = z.strictObject({ service: z.enum(['api', 'worker']) })
const readStatus = defineTool({
  name: 'read_status',
  title: '检查服务',
  description: '读取指定服务当前的运行状态，返回 ready 或 waiting。',
  input,
  level: 'read',
  carton: {
    tool: 'service_health',
    label: '服务检查',
    role: 'observe',
    action: 'inspect',
    stage: 1
  },
  handler({ service }) {
    const fixtures = { api: 'ready', worker: 'waiting' }
    return fixtures[service]
  }
})

const check = defineFlow({
  name: 'wait_ready',
  title: '等待服务就绪',
  description: '每 5 秒检查一次，最多等待 1 分钟。',
  input,
  steps: [
    {
      id: 'health',
      tool: readStatus.name,
      args: ({ service }) => ({ service }),
      wait: { everyMs: 5_000, timeoutMs: 60_000, until: (value) => value === 'ready' }
    }
  ]
})

const plugin = { tools: [readStatus], flows: [check] }
const executor = new Executor(plugin)
async function example() {
  try {
    const result = await executor.invoke({ type: 'flow', name: 'wait_ready', args: { service: 'api' } })
    console.log(result.status, result.code, result.traceId)
  } finally {
    executor.close()
  }
}
void example()
```

在 Carton Bot 源码中接入时，保留上例的 `plugin`，由 `workspace/start.ts` 的 `startWorkspace({ plugin })` 统一创建执行器、连接本机监控和对话。启动后输入 `/wait_ready {"service":"api"}`。个人注册表可以为同一工具补充其他操作，工具 ID、名称、岗位和分组须一致，完整操作名不可重复。

独立项目自行提供 `report(step)`，并在接收端载入 `executor.registry()` 返回的 v1 清单。默认每次轮询都向 `report` 交付开始和结果事件。

## 多岗位和中英文展示

同一工具的读取与反馈可以分属不同岗位。下例中工具位于 `inbox`，发送操作显示在 `feedback`。两处共享工具 ID `messages`，事件仍使用 `messages.reply` 和阶段 6。

```ts
const carton = {
  tool: 'messages',
  label: '消息',
  role: 'inbox',
  group: '会话',
  display: {
    zh: { name: '消息', group: '会话', description: '读取消息和发送回复' },
    en: { name: 'Messages', group: 'Chats', description: 'Read messages and send replies' }
  },
  action: 'reply',
  stage: 6,
  actionRole: 'feedback',
  actionDisplay: { zh: '发送回复', en: 'Send reply' }
} as const
```

`actionRole` 缺省时沿用工具的 `role`。省略 `actionRole` 和 `actionDisplay` 时，清单保留原来的三元组。填写后，第四项包含相应的 `role` 和 `display`。阶段编号独立于岗位。翻译仅影响界面，工具包仍按原始 `group` 分组，模型能力目录继续使用工具定义的标题、说明和输入约束。

翻译可以分散在多个操作和注册层中，同一工具的同一语言、同一字段必须一致。每种语言独立回退到原文，同一岗位下工具不能重名。名称和工具包路径限 64 个字符，工具说明限 256 个字符。

## 等待进度

工作台启用了执行器的可选回调 `onWait({ traceId, eventId, polls, elapsedMs })`。此时每个等待步骤只通过 `report` 发送首次开始、首次条件未满足和最终结果，序号可能跳跃。每次轮询照常写入 SQLite 审计。

宿主用 `traceId` 和 `eventId` 定位当前事件并原位更新进度。执行器在慢查询和轮询间隔中每分钟发送一次心跳，到达截止时间、退出该步骤或关闭执行器时停止。恢复未完成的等待后，`polls` 从本次运行重新计数，`elapsedMs` 仍从首次尝试计算。回调仅用于进程内通信，v1 事件字段保持不变。

## 工具约定

| 字段或方法                             | 规则                                                                                                                                                       |
| -------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `name`、`carton.tool`、`carton.action` | 使用固定小写 ID。工具和流程共享名称空间。同一个监控工具可有多项操作，每项操作 ID 唯一，工具标签、岗位和分组一致。                                          |
| `input`                                | 同步 Zod 对象，输入和解析结果都应使用 JSON 数据。执行器严格校验顶层字段，嵌套对象也建议用 `z.strictObject`。必填项和说明会进入模型目录，禁止写入真实凭据。 |
| `level`                                | 默认仅开放 `read`。宿主的 `levels` 是完整允许列表，`write`、`send` 和 `irreversible` 分别授权。任何步骤缺少权限时，整个流程从目录移除。                    |
| `confirm(args, ctx)`                   | 非只读操作注册时必填。开启审批后，只读查询并返回非空字符串数组，写清目标、版本与影响。批准后在资源锁内重新查询并核对。                                     |
| `credentials`                          | 只填凭据名。宿主实现 `credentials.get(name)`，按需从系统凭据库获取字符串。工具只从 `ctx.credentials` 取自己声明的值。                                      |
| `resources`                            | 声明需要独占的资源名。共用同一 SQLite 文件的执行器才能跨进程互斥。资源占用返回 `RESOURCE_BUSY`，等待人确认或等待下一轮轮询时会释放。                       |
| `handler`                              | 每次返回一段可供用户查看的简短文字。给网络请求传入 `ctx.signal` 并设置超时。写操作应在目标系统使用版本条件或幂等键。                                       |
| `sensitive`                            | 标记为 `true` 后，返回值统一替换为固定提示，后续步骤同样只能读取提示。插件负责在合规渠道交付原文。                                                         |
| `version`、`reconcile`                 | 修改工具或流程语义时更新版本号。写操作被中断时，`reconcile(args,ctx)` 只读核实目标，能够证明已完成则返回安全摘要，无法证明则返回 `undefined`。             |

工具代码和凭据提供方拥有宿主进程权限，只加载经过审查的模块。执行器能过滤已知凭据的原值，无法识别编码后的凭据和其他业务隐私。预览、工具摘要和目录元数据本身必须适合展示。每步摘要与流程汇总都会截断超长文本，原始响应和文件由插件自行管理。多步流程按顺序使用 `args(input, results)` 产生参数，`results` 以步骤 ID 索引已脱敏的字符串。可用 `verify(value)` 阻止不符合预期的结果继续流转。

`verify` 和 `wait.until` 必须同步返回布尔值。字符串、Promise 或普通异常都会终止流程并返回 `VERIFY_FAILED`。异步查询放入工具的 `handler`。恢复同一读取步骤时，若重建出的参数摘要与此前尝试不一致，执行器会停止，以免继续检查另一个目标。

`close()` 立即请求取消。需要释放临时目录时使用 `await executor.drain()`，它会请求关闭并等候活动调用退出、数据库释放。处理器必须遵守 `ctx.signal`，否则等待可能延长。

## 让用户知道失败原因

在宿主的 `errors` 中登记可安全展示的双语说明。识别出明确的业务失败时，在工具的 `handler` 或流程的同步 `verify`、`wait.until` 中抛出 `ToolError`。下例模拟一次尚未就绪的查询。

```ts
import { Executor, ToolError, defineTool, type ErrorCatalog } from '@carton-bot/executor'
import { z } from 'zod'

const errors: ErrorCatalog = {
  INDEX_NOT_READY: {
    title: { zh: '索引尚未就绪', en: 'Index not ready' },
    suggestion: { zh: '先检查索引进度。', en: 'Check indexing progress first.' },
    retryable: true
  }
}
const lookup = defineTool({
  name: 'lookup',
  title: '查询索引',
  description: '只读示例查询',
  input: z.strictObject({}),
  level: 'read',
  carton: { tool: 'sample', label: '示例', role: 'observe', action: 'lookup', stage: 1 },
  handler() {
    throw new ToolError('INDEX_NOT_READY')
  }
})

const plugin = { tools: [lookup], errors }
async function run() {
  const executor = new Executor(plugin)
  try {
    const result = await executor.invoke({ type: 'tool', name: 'lookup', args: {} })
    console.log(result.status, result.code) // failed INDEX_NOT_READY
  } finally {
    await executor.drain()
  }
}
void run()
```

在源码工作台中，把 `tools` 和 `errors` 加到 `team/index.ts` 的现有配置。宿主和工具从同一份 `../executor` 导入执行器与 `ToolError`。启动时会校验并复制目录，也可提前调用 `validateErrorCatalog(errors)`。错误码以大写字母开头，最多 48 位，只能使用大写字母、数字和下划线。请避开 `TOOL_COMPLETED`、`CONFIRM_REQUIRED` 等系统保留码。标题每种语言最多 80 字，可选建议每种语言最多 240 字。说明需为单行静态文本，避免包含凭据、地址或任务原文。

- 已登记的业务错误会结束流程。执行结果、步骤事件、审计和自动化回执携带同一错误码。执行结果的 `text` 使用目录中的中文说明，宿主可按 `code` 查找英文说明。已完成的写入不会回滚。
- 直接返回错误码字符串会被当作普通结果。未登记的 `ToolError` 和普通异常按原有规则处理，工具调用通常得到 `TOOL_FAILED`，流程条件得到 `VERIFY_FAILED`。执行器不会转发异常消息、堆栈或额外字段。需要排查原始原因时，用 `ctx.traceId` 关联工具侧的受控记录。
- `retryable` 只是给用户的重试提示。它不会自动重试、批准写入或覆盖超时。写操作结果不明时，先核实目标系统的状态。

## 审批与恢复

独立 SDK 默认开启审批。工作台默认关闭审批，默认权限只有 `read`。若宿主已授予写入、发送或不可逆操作权限，关闭审批后，模型选中的这些操作也会直接执行。必要的业务校验应放在 `handler` 或目标系统中，避免仅靠审批预览进行校验。

受信宿主可以在创建 `Executor` 时传入 `approvalRequired` 布尔值或同步函数 `() => boolean`。仅明确的 `false` 关闭审批。未提供、函数抛错或返回非布尔值时均要求审批。执行器在每次调用或恢复时读取一次设置，整个流程沿用同一策略。中途切换只影响新任务，已经发出的审批卡仍需用户决定。

关闭审批时，已授权且声明了 `confirm` 的工具跳过预览与等待，报告和审计记录 `CONFIRM_SKIPPED`，保留发起者身份，确认编号为空。工具权限、参数校验、凭据获取、资源锁、演练和写入恢复保护仍然生效。

1. 受信宿主提供 `actor`、`entry` 和会话标识 `sessionId`。已有任务可传入随机 `traceId` 和最后用过的 `startSeq`。模型只可提交目录中允许的调用，宿主用 `validate` 预检，`invoke` 再次校验。
2. `invoke` 返回 `waiting` 时，将 `pending.details` 和过期时间展示给当前用户。只有用户点击按钮后，宿主才能调用 `decide(pending.id, 'approved' 或 'rejected', sessionId)`。后续步骤可能返回新的审批卡。自由文本不能代替按钮。
3. 审批默认 10 分钟过期。确认号只能消费一次，绑定原会话、轨迹、工具、参数摘要和目标预览。目标变化会结束任务。演练可设 `dryRun: true`，它仅校验请求及首步参数，跳过凭据、审批和实际调用。
4. 默认使用内存数据库。需恢复时配置受保护的本机 SQLite 文件路径 `database`，同时由宿主安全保存原始请求和调用身份。执行器仅存摘要。进程崩溃或主动关闭后，由受信宿主显式调用 `resume(traceId, originalRequest, originalOptions)`。审批策略须与原任务一致，否则返回 `TRACE_CONFLICT`。对话页不自动恢复旧任务。
5. 恢复时重放只读步骤。未完成的轮询沿用首次尝试的截止时间。已完成的等待步骤会重新读取一次，条件已不满足时以 `VERIFY_FAILED` 停止。未使用的确认号失效，需要重新审批。已记账的写尝试只运行 `reconcile`，无法核实则返回 `NEEDS_HUMAN`。已结束的任务拒绝恢复。新轨迹的业务去重由目标系统负责。

## 排查一次调用

在工作台打开对应的轨迹编号，查看固定状态码和时间。监控上报失败不会触发工具重试。持久化审计保留请求来源、操作、参数摘要、确认编号、结果码和耗时，默认保留 14 天，宿主可用 `retentionDays` 调整。启动和每小时会清理超过保留期且已无活跃宿主的轨迹。

```sql
SELECT seq, at, actor, entry, step, op, result_code, duration_ms, confirm_id
FROM executor_audit
WHERE trace_id = ?
ORDER BY seq;
```

本机 SQLite 文件可由拥有写权限的用户修改。需要独立合规审计时，应由团队接入访问受控的审计存储。
