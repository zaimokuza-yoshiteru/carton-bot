# 自动化、触发器和发布流程

在完整工作台打开「自动化」。每个人都在自己的设备上启用规则，使用自己的凭据和运行记录。服务运行时可以收起窗口。停止服务后，定时检查和事件接收都会暂停。

## 先跑一次演练

完成[源码构建](../README.md)后，在交互式终端运行 `node build/workspace/start.js --demo`，用终端提示的授权入口进入「自动化」。每次启动都会创建独立目录和随机端口。详见[四条完整演练](examples.md)。

1. 选「工单发布演练 → 运行示例」。虚构工单 DEMO-42 经历构建、SIT 检查、等待放行、UAT 检查和模拟回执。约 8 秒后，核对本次运行的 1,280 tokens、0.25 ACU 和 12.5 Credits。
2. 选「工作台巡检 → 设置触发方式」，选择固定间隔，保存 1 分钟。看到一次自动运行后改回「仅手动」。
3. 选「工单发布演练 → 设置触发方式 → 事件触发」，保存后在第二个终端进入同一项目。将下方的 `--demo` 和后两个值整段换为服务终端打印的「事件示例参数」。连续执行两次，事件 ID 保持一致。

```sh
node build/integrations/automation.example.js demo-42 --demo 54321 carton-demo-a1B2c3
```

第一次应收到 `duplicate: false` 和随机 `traceId`。第二次返回原任务当前状态和 `duplicate: true`。结束后停用事件触发。请勿省略参数，省略后示例客户端会找个人工作台。

要验证跨重启恢复，需要在专用测试用户下用 `--template` 联调，保留同一工作目录。该模式使用个人配置和账本。启用示例事件后，客户端使用 `node build/integrations/automation.example.js demo-42`。等待期间正常停止并重启原服务，再次提交原 ID，应能查到同一条运行。

## 设置触发方式

**从旧版本升级时，请核对「自动化」里的暂停提示。** 已启用的计划若缺少执行目标签名，或目标版本、权限、步骤等声明发生变化，会暂停自动触发并记录 `AUTOMATION_REVIEW_REQUIRED`。请先核对目标及操作权限，再重新选择并保存触发方式。选择「仅手动」或「已停用」并保存可维持停用。历史记录和已接收事件的防重信息保留。手动运行会调用当前版本。

每个规则同一时间只启用一种自动触发方式，未配置时不自动运行。普通规则随时可以手动运行一次。专用发布规则仅允许停用或接收事件。

| 方式           | 行为                                                               |
| -------------- | ------------------------------------------------------------------ |
| 仅手动或已停用 | 不创建新的自动运行。已启动的任务继续执行，已授权的写入仍可能发生。 |
| 固定间隔       | 使用 1 至 1440 分钟的整数。首次运行在保存一个间隔后。              |
| 每天           | 使用设备本地时间 `HH:MM`。更换时区后请核对下次运行时间。           |
| 事件触发       | 只接受登记的来源和事件码。不同事件可分别等待，重复事件复用原运行。 |

调度器每秒检查一次。定时触发遇到同一规则仍在运行、活动数已达 12 或迟到至少 1 分钟时会跳过，记录 `AUTOMATION_SKIPPED`。休眠期间错过的执行不会集中补跑。事件触发遇到容量不足返回 `AUTOMATION_BUSY`，采集器可稍后用原 ID 重试。

## 从采集器触发

采集器根据服务端已确认的一次流转生成一个稳定的随机 ID。将它与原始事件、工单、提交版本和回复位置的映射保存在采集器自己的持久存储中。多次读取同一条变更应复用该 ID，同一工单的下一次发布才分配新 ID。禁止使用标题、令牌、账号或原始工单正文。

```ts
import { createTrigger } from '../integrations/trigger'

async function receive(eventId: string) {
  return createTrigger('demo_tracker').send('RELEASE_READY', eventId)
}
```

[触发客户端](../integrations/trigger.ts)默认向本机 4397 端口发送请求。自定义端口时可传 `createTrigger(source, { port })`。服务注册事件规则时会创建 `~/.carton-bot/trigger.token`。只将读取权限授予可信的本机采集程序。所有已启用的事件规则共用该令牌，来源字段用于路由，业务身份仍需由适配器核验。日志上报凭据、触发凭据和对话授权分别生效。

`POST /v1/triggers` 接受 UTF-8 JSON，使用 `Authorization: Bearer <触发令牌>`。只允许以下四个字段。

```json
{ "type": "trigger", "source": "demo_tracker", "code": "RELEASE_READY", "eventId": "demo-42" }
```

- `source` 以小写字母开头，允许小写字母、数字、下划线、连字符，最多 48 位。`code` 以大写字母开头，允许大写字母、数字、下划线，最多 48 位。每个来源和事件码组合只能绑定一个规则。
- `eventId` 允许 1 至 64 位英文字母、数字、下划线、连字符。去重键包含来源、事件码和事件 ID。采集器不能传目标地址、工具参数、审批决定或回复内容。
- 接口返回 `traceId`、`duplicate`、`status`、`code`。首次响应仅表明已接收。规则启用期间重新发送同一事件可以查询状态，网络超时后依然沿用原 ID。收到 `TRIGGER_DISABLED` 时检查规则和触发方式。
- `completed` 与 `TOOL_COMPLETED` 一起表示流程正常结束。`SHADOW_ONLY` 表示未调用工具。「渠道回执」由注册流程的最终交付核验决定。状态未知时，先查原渠道，不要用新 ID 自动重发。
- [监控事件](events.md)只记录观察结果。发送一条成功日志或任务状态无法启动流程或改变执行器保存的结果。

### 定时拉取一页流转

[采集器模板](../integrations/collector.example.ts)中的 `createTransitionPoller` 适用于能读取工单变更记录的本机采集器。以下示例把业务读取和持久化留给已审核的适配器。将来源 `issue_feed` 同时登记到[监控注册表](integration.md)和发布规则，分别用于心跳和触发。

```ts
import { connectCollector, createTransitionPoller } from '../integrations/collector.example'
import { createTrigger } from '../integrations/trigger'
import { loadCursor, readPage, commit } from './issue-store'

const trigger = createTrigger('issue_feed')
const poll = createTransitionPoller({
  loadCursor,
  readPage,
  trigger: (id) => trigger.send('RELEASE_READY', id),
  commit,
  observe: connectCollector('issue_feed', (code) => console.warn(code))
})

// 每次采集周期调用一次。上次调用未结束时返回 busy。
await poll(AbortSignal.timeout(30_000))
```

1. 首次启用时明确选择起点。建议从当前时刻向后读取。对历史记录回填前先用只读模式验证范围。
2. `readPage` 按稳定顺序读取一页变更，核对来源、项目、流转和版本，持久保存不透明 ID 与业务目标的映射，再返回 `{ next, eventIds }`。如按更新时间排序，使用额外的唯一标识区分同一时间的记录。适当重叠查询窗口，重叠记录沿用原 ID。
3. `commit` 在一次事务中存下该页回执和下一页游标。发生超时或停机时从上次成功的游标重试。即使上一页最后一条已启动但回执丢失，工作台仍会返回已有任务。接口只确认接收，最终结果须另行核对。
4. `observe` 报告本次新接收数、用时和故障码。诊断失败不会使已提交的页面重新执行。采集器负责限流退避和退出时取消读取。工单触发之后，检查流水线进度由执行器的等待步骤负责。
5. 每台设备的去重库相互独立。对同一目标启用自动提交前，指定唯一负责的采集实例，或由目标端按同一业务键原子去重。多台设备各自生成的随机 ID 无法相互防重。

## 注册自己的任务

源码中的 `team/index.ts` 统一注册桌面和 Node 宿主使用的工具、流程及 `automations`。普通规则可按以下形式引用已注册的只读工具。名称、参数和实际处理逻辑由插件提供。

```ts
import type { AutomationDefinition } from '../workspace/automation'

const check: AutomationDefinition = {
  id: 'build_check',
  type: 'tool',
  name: 'read_build_state',
  version: '1',
  title: { zh: '检查构建', en: 'Check builds' },
  description: { zh: '读取最近构建状态', en: 'Read recent build status' }
}
```

把 `check` 放入 `automations` 数组。可选的 `args(origin)` 接收触发方式、来源、事件码、事件 ID 和开始时间，返回经过工具输入定义校验的固定参数。该函数在恢复时还会执行，必须保持确定性，不要在其中做网络请求或写操作。只允许从自动化调用的工具应设置 `automationOnly: true`，相关流程和工具会从对话目录移除。规则或适配器语义变化后提高 `version`，核对并重新启用计划。

## 接入真实发布

源码中的 `examples/automation-release.ts` 提供 `defineReleaseAutomation` 和 `ReleaseAdapter`。原 `workspace/automation-release.ts` 继续导出这两个接口。模板封装流程、权限和等待，具体服务调用由团队实现。建议从只读跟踪开始。以下示例假设已在 `team/release-adapter.ts` 实现并审核 `resolve`、`state`、`gate`，凭据由当前用户提供。

```ts
import type { WorkspacePlugin } from '../workspace/team'
import { defineReleaseAutomation } from '../workspace/automation-release'
import { resolve, state, gate, credentials } from './release-adapter'

export const team: WorkspacePlugin = {
  ...defineReleaseAutomation({
    id: 'release_tracker',
    source: 'issue_feed',
    code: 'RELEASE_READY',
    version: '1',
    credentials: ['tracker'],
    trackOnly: ['sit', 'uat'],
    resolve,
    state,
    gate
  }),
  levels: ['read'],
  credentials
}
```

- `trackOnly: ['sit', 'uat']` 只跟踪现有流水线。记录还没出现时继续查询，直到出现结果或达到截止时间。两个阶段都只读时可省略 `submit`。
- 若 SIT 由其他系统发起，只需在放行后按需提交 UAT，改为 `trackOnly: ['sit']`、实现 `submit` 并授权 `write`。省略 `trackOnly` 或设为空数组时两个阶段都允许提交。已有发起记录时仅跟踪。
- 不提供 `send` 和 `receipt` 时流程止于 UAT 核验。需要交付完成消息时，同时提供两者并授权 `send`。更改跟踪范围或启用回执后要重新启用事件触发。

已有插件应分别合并 `tools`、`flows` 和 `automations` 数组。执行 `npm run check:workspace` 预检，再构建并重启。工作台按插件与个人设置的权限交集加载完整流程。授权写入或发送前，请检查插件中所有同级工具，并确认「操作审批」开关。默认关闭审批，启用后每个写入和发送步骤都需要人工确认。专用模板初始停用，只能通过登记的事件触发。

| 适配器方法        | 应核实的条件                                                                                                                 |
| ----------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `resolve`         | 用固定来源和事件 ID 查回原工单，核对身份、范围和版本，返回不可变版本标识。格式同事件 ID。无权处理或无法核实就拒绝。          |
| `state`           | 按原工单、版本和阶段查询已有流水线。正在运行或已完成时直接跟踪。仅在确认不存在时返回 `missing`，超时和模糊结果用 `unknown`。 |
| `submit`          | 在服务端按 `job.idempotencyKey` 原子去重。再次核对版本与放行条件，只提交一次。SIT 和 UAT 各用独立的键。                      |
| `gate`            | 读取权威的放行结果。SIT 成功后等待，拒绝则终止。发起 UAT 前复核 SIT 和放行状态。                                             |
| `receipt`、`send` | 只回复原事件绑定的渠道。检查是否已有回执，确认缺失后以独立的幂等键发送完成消息，再读取回执核对。                             |

每个请求应设置超时并传递 `ctx.signal`。默认每分钟检查一次，SIT、放行和 UAT 每个等待步骤各有 6 小时上限，分别用 `everyMs`、`timeoutMs` 配置。轮询间隔最多 15 分钟。只有只读步骤会周期调用，等待期间释放资源锁。涉及同一资源的写入冲突会停止并返回 `RESOURCE_BUSY`，请先核实已运行的任务。模型解读可按需开启，不承担审批、定时或状态判定。

## 重启和排障

- 每个工作目录仅允许运行一个调度器。计划和运行记录保存在 `~/.carton-bot/automation.sqlite`。页面列出活动运行和最近 20 条已结束记录。手动与定时历史在启动时清理超过 30 天的记录。事件去重摘要和结果持续保留，事件 ID 在运行结束时清空。删除此库会丢失防重记录。
- 恢复依靠[执行器审计](../executor/README.md)和原始调用签名。未完成的等待沿用首次检查的截止时间。已发起的写操作只回读，不自动重发。缺少检查点、权限或流程变更、无法核实结果时会停止。重启后原审批失效，`CONFIRM_INTERRUPTED` 需要人工核对。
- 在「最近运行」打开诊断日志。重启后短编号可能重新分配，请以 `traceId` 关联记录。出现 `WAIT_TIMEOUT`、`VERIFY_FAILED` 或 `NEEDS_HUMAN` 时，先核实原渠道的实际状态和已完成步骤。已完成的写入不会自动回滚。
