# Carton Bot 事件与诊断日志 v1

工作台和只读监控都支持这套上报协议。事件可用于记录任务、诊断、用量和提醒。对话、工具调用和确认使用独立的授权入口。上报令牌不能用于批准操作。

![本机监控的设置页，使用联调样例](pilot-settings.png)

## 写入约定

外部程序统一使用 `POST http://127.0.0.1:4397/v1/events`。每次一条 UTF-8 JSON，最大 8192 字节。请求头使用 `Content-Type: application/json` 和 `Authorization: Bearer <本机令牌>`。首次启动服务在用户主目录的 `.carton-bot/ingest.token` 创建令牌。客户端按当前用户读取。不要放进仓库、日志、网页、命令历史或截图。

本页示例使用公开样例中的来源和操作。自动化任务名称由宿主按规则的中英文标题提供，仅用于本机页面展示。v1 上报不接受任务名称、指令、会话正文或额外字段。先按[接入说明](integration.md)运行 `node build/workspace/start.js --template`，再从第二个终端上报。使用自己的注册表时，请相应替换 `source` 和 `op`。下面的 PowerShell 示例会上报一次零结果轮询。

```powershell
$token = (Get-Content -Raw -LiteralPath (Join-Path $HOME '.carton-bot/ingest.token')).Trim()
$headers = @{ Authorization = "Bearer $token" }
$payload = @{
  v = 1
  source = 'outlook_feed'
  eventId = [guid]::NewGuid().ToString()
  kind = 'poll'
  level = 'info'
  code = 'POLL_OK'
  count = 0
  durationMs = 68
} | ConvertTo-Json -Compress
Invoke-RestMethod -Method Post -Uri 'http://127.0.0.1:4397/v1/events' -ContentType 'application/json' -Headers $headers -Body $payload
```

### 共用字段

| 字段       | 规则                                                                                               |
| ---------- | -------------------------------------------------------------------------------------------------- |
| v          | 固定为整数 1                                                                                       |
| kind       | `poll` 采集统计、`step` 任务进度、`log` 独立诊断、`notify` 主动提醒或 `usage` 实测用量             |
| source     | 当前服务已加载的来源 ID                                                                            |
| eventId    | 每个来源内唯一的随机事件 ID，重试用相同 ID。推荐 UUID                                              |
| code       | 预先定义的状态码，例如 `SESSION_EXPIRED`。大写字母开头，后续允许大写字母、数字与下划线，最多 48 位 |
| durationMs | poll、step、log 可选。耗时毫秒，非负整数                                                           |
| traceId    | 同一任务跨来源共享的随机关联 ID。step、notify、usage 必填，log 可选，poll 不传                     |
| op         | 已注册的完整操作名，例如 `kibana.search`。step 必填，log 可选，其他不传                            |

eventId 和 traceId 仅允许 1 至 64 位英文字母、数字、连字符、下划线。请使用随机 ID。数字字段最大 2147483647。字段白名单会拒绝正文、任意扩展字段和错误格式。系统无法识别藏在合法标识符里的敏感值，请勿用真实账号、工单标题或业务编号充当 ID。

同一工具可以承担多个岗位。比如样例里的 Teams 在反馈岗位发送消息时，事件仍上报 `teams.teams_send_message`。工作台根据[注册表](integration.md)里的操作配置选择岗位和中英文名称。事件无需携带岗位、名称或语言字段。

### 采集、步骤与日志

```json
{
  "v": 1,
  "source": "teams_feed",
  "kind": "poll",
  "level": "info",
  "code": "POLL_OK",
  "eventId": "ev_1",
  "count": 0,
  "durationMs": 122
}
```

poll 必填 `count` 与 `level`。count 为本次去重后新增数量，非负整数。info 只更新统计，每分钟为近期有轮询的来源写一条累计摘要。warn、error 额外写诊断日志。

「设置 → 通用与诊断 → 接入状态」中，声明了 `intervalSeconds` 的来源在服务启动后 90 秒内、首次轮询前显示「启动中」，此后仍无轮询则显示「待接入」。收到首次轮询后按最近一次 `poll` 判断健康，超时阈值为 15 秒和三倍声明间隔中的较大值。`step` 和 `log` 不会延长这个期限。未声明间隔的来源按最近一次事件显示状态。

```json
{
  "v": 1,
  "source": "tool_runner",
  "kind": "step",
  "code": "QUERY_STARTED",
  "eventId": "ev_2",
  "traceId": "sample_a",
  "seq": 1,
  "op": "kibana.search",
  "status": "running"
}
```

step 必填 `seq` 和 `status`，级别由服务端生成。seq 在单条任务内严格递增，从正整数开始。status 是整个任务的状态。中间步骤使用 running，等待外部条件或人工决定用 waiting。completed、failed、blocked、rejected 都会结束任务，应在最终一步使用。失败后重新执行使用新 traceId。成功接收新步骤时，响应还会返回用于工作台显示的短编号 `taskId`。

```json
{
  "v": 1,
  "source": "tool_runner",
  "kind": "log",
  "level": "warn",
  "code": "SLOW_QUERY",
  "eventId": "ev_3",
  "traceId": "sample_a",
  "op": "kibana.search",
  "durationMs": 1900
}
```

log 必填 `level`。可选值为 info、warn、error。无需单独创建任务。日志文件采用逐行 JSON，保留接收字段，追加 `time`（服务端接收时间，Unix 毫秒）、级别和适用时的 `taskId`。来源为 system 的记录表示服务自身诊断。设备上可访问此回环端口的其他程序也可能读取或删除日志。请勿将服务暴露给其他设备。汇总事件 `POLL_SUMMARY` 带 polls、items、errors 三项本次进程累计值。

完整工作台的执行器可以通过进程内回调更新同一等待步骤，详情见[运行边界](limits.md)。v1 请求不接受等待进度字段。外部来源仍要按任务发送递增的 `step`，序号可以不连续。

## 查看业务错误与历史

固定码可以由上报方定义。来源和操作须先注册，`code` 无需预先登记。需要双语标题和建议时可加入[错误目录](diagnostics.md)。`log` 只写诊断，终态由 `step` 上报。错误详情通过本次授权入口按事件查询，v1 继续拒绝 `message`、`stack`、`detail` 和客户端时间字段。

已结束任务单独存入本机历史库。启动时接入旧任务使用 [HistoryProvider](history.md)，保留原始时间，避免将旧数据作为新事件触发通知和计量。

## 接入桌面提醒

先启动带示例模板的桌面工作台（构建后运行 `npm run desktop -- --template`），按[桌面提醒与桌宠](desktop.md)打开任务提醒。普通浏览器和独立监控服务可接收事件，只有桌面进程负责投递系统通知或桌宠气泡。下面的 Node.js 示例在项目根目录运行，只上报模拟事件。

```js
const { randomUUID } = require('node:crypto')
const { createReporter } = require('./build/integrations/client.js')

async function main() {
  const reporter = createReporter('tool_runner')
  const traceId = randomUUID()
  await reporter.step(traceId, 1, 'kibana.search', 'running', 'QUERY_STARTED')
  await reporter.report({
    kind: 'step',
    eventId: randomUUID(),
    traceId,
    seq: 2,
    op: 'kibana.search',
    status: 'completed',
    code: 'REPORT_READY',
    count: 3,
    usage: { inputTokens: 1024, outputTokens: 256, amount: 0.25, unit: 'ACU' }
  })
}
main().catch((error) => {
  console.error(error.message)
  process.exitCode = 1
})
```

第一条步骤、操作变化、状态变化和超时会自动产生提醒。同一操作反复上报相同状态时，工作台只更新轨迹。建议将结果码、`count` 和已知 `usage` 放在最终 `step` 中。这样用一条上报就能结束任务并展示结果。上例的完成提醒应显示 3 项、1,280 tokens 和 0.25 ACU。相邻提醒可能合并。

若要在步骤之间主动发提示，调用 `await reporter.notify(traceId, 'info', 'REPORT_STAGED', { count: 3, eventId: randomUUID() })`。下游也可以直接提交等价 JSON。

```json
{
  "v": 1,
  "source": "tool_runner",
  "kind": "notify",
  "traceId": "sample_a",
  "eventId": "ev_4",
  "level": "info",
  "code": "REPORT_STAGED",
  "count": 3
}
```

`level` 必须是 `info`（提示）、`success`（成功）或 `failure`（失败）。`count` 是可选的非负整数，零也会显示。通知从当前任务的注册信息取得工具和操作名称，结果文案可在 `WorkspacePlugin.noticeLabels` 为固定码提供中英文短语。事件不接受正文、链接、标题或可执行动作。`success` 与 `failure` 只表示提醒级别，结束任务仍需发送终态 `step`。

## 按任务上报用量

已知实际消耗时，在对应的 `step` 附上 `usage` 可同时记录操作和用量。若计量结果稍后才到，可分次使用同一个 `traceId` 补报。以下示例接着使用上面的客户端和任务编号。

```ts
await reporter.usage(traceId, { inputTokens: 1024, outputTokens: 256 })
await reporter.usage(traceId, { amount: 0.25, unit: 'ACU' })
await reporter.usage(traceId, { amount: 15, unit: 'Credits' })
```

直接上报自定义单位时，请求体可以这样填写。

```json
{
  "v": 1,
  "source": "tool_runner",
  "kind": "usage",
  "traceId": "sample_a",
  "eventId": "ev_5",
  "code": "USAGE_REPORTED",
  "usage": { "amount": 12.5, "unit": "GPU_MINUTES" }
}
```

| usage 字段                | 规则                                                                                                                                    |
| ------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| inputTokens、outputTokens | 各自选填，输入和输出的实测 token 数，非负整数                                                                                           |
| totalTokens               | 选填，非负整数，至少等于已提供的输入和输出之和。两项齐全且省略总数时自动相加                                                            |
| amount、unit              | 同时提供或同时省略。每次可报告一种单位，可以和 token 一起使用。数值为非负有限数，最多 6 位小数                                          |
| unit                      | 使用稳定的 1 至 32 位标识，以英文字母开头，后续允许英文字母、数字、下划线和连字符。自定义单位区分大小写。请勿填写账号、密钥、链接或正文 |
| acu                       | 兼容原有字段，等价于一对 amount 和 ACU。ACU 忽略大小写。新旧写法不能在同一条事件中混用                                                  |

`usage` 至少含一项实测指标。每个数值及单次上报的 token 合计最大 2147483647。未知指标留空，实测为零时填 0。token、ACU 和其他单位分别记录，不相互换算。账户余额和额度不能代表某个任务的实际消耗。

### 来源、任务和重试

- 外部来源对同一 `traceId` 报告**累计值**。例如先后用掉 100、40 个积分，应依次上报 100 和 140。每个来源和单位分别保留已收到的最高值。较早或重复的快照不会再次计量。重试同一事件时复用相同 `eventId`。新任务必须使用新的随机 `traceId`。
- 给不同供应商分配独立稳定的来源 ID。自定义单位按来源区分，例如两个来源的 Credits 在 `usage.meters` 中各占一行，包含 `source`、`amount` 和 `unit`。token 与标准 ACU 分别跨来源累加，ACU 为兼容已有客户端仍输出在 `usage.acu`。同一笔消耗只选一个来源上报。
- 工作台生成的 `usage.partial: true` 表示合并后的 token 总数仅为已知下限。上报端不能填写 `partial` 和 `meters`。只有输入或输出时可单独查看该项。无法推断未上报的用量。模型适配器采用单次请求计量，详见[模型用量](model.md#按任务记录模型用量)。
- `notify` 需要当前快照里的任务。`usage` 还可补报已有终态记录的旧任务，原轨迹已移出或应用已重启时，成功回执可能不再包含本次工作台的任务短编号。两者均不增加步骤、不续期、不改动任务状态，不写入诊断正文。单独补报不会重发提醒或重新打开任务。

### 日报的统计口径

本机看板以 `X-Carton-Client: dashboard` 请求头读取 `GET /api/usage`。默认返回本机今日，可使用 `?date=2026-12-13` 查询指定自然日。接口遵循原有工作台的本机访问限制。

- 日报中 `completed`、`failed`、`blocked`、`rejected` 只统计该日首次达到终态的任务。任务以最后一步的工具和来源归属。每项用量增量归入接收时当前步骤的工具及实际上报来源。需精确区分多个工具时，优先随对应操作的步骤上报。
- 用量按**本机接收时间**归日。昨天累计 100，今天收到累计 140，则昨天记 100，今天记新增 40。跨天任务的完成数与消耗可能记在不同日期。迟到的补报记入接收当日。如果只知道旧总量，跨日后才补齐输入输出，无法可靠拆分的增量不展示细项。
- `tools` 与 `sources` 为同一份记录的两个分组视角，不能把两张表相加。`coverageStart` 是开始记录的时间戳，单位为毫秒。`demo: true` 提醒当日含演示计量或启用样例模板期间的数据。
- 本机用户目录的 `.carton-bot/usage.sqlite` 保存任务标识摘要、来源和工具 ID、终态、统计日期和计量数值。无对话正文、模型回复、通知正文或账户凭据。切换界面、重启和清理诊断日志不会清除用量。需要重置时先停服务，再单独备份并移走用量数据库及其同名 `-wal` 和 `-shm` 文件。重置会丢失去重基线，重新补报的累计值将从零起算。

## 触发与诊断

`/v1/events` 仅负责上报。要启动已登记的流程，请按[触发器协议](automation.md#从采集器触发)使用独立的 `/v1/triggers` 和触发凭据。不得把操作参数、命令或回复地址塞入日志。对同一次流转重试时保留原事件标识。排查本次运行使用回执返回的 `traceId`，不要用当前窗口里的任务序号作为持久标识。

启用[群组采集规则](collection.md)时，通过 `/v1/triggers` 的 [`groups` 请求](automation.md#按群组筛选)读取允许列表，再用同一接口提交带 `group` 别名的 `trigger`。诊断上报的 v1 字段保持不变，`/v1/events` 不接收 `group`、`groups`、群名或消息正文。`poll.count` 只统计本轮实际接收且去重后的新增数量。

## 返回与排查

HTTP 200 表示服务进程接受事件。此时部分记录可能还在写入缓冲区，提醒能否显示还取决于本机设置与系统权限。返回 `duplicate:true` 表示同一 source 和 eventId 已在近期处理。服务进程保留最近 20,000 个唯一事件键。跨重启、逐出窗口或外部业务幂等请由接入方负责。

| 现象或错误码                             | 排查方式                                                                                                                                                      |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 连接被拒绝                               | 查看启动终端。检查端口 4397、进程以及浏览器地址是否为 127.0.0.1                                                                                               |
| 401 INVALID_TOKEN                        | 确认客户端和服务运行在同一用户，重新读取本机令牌                                                                                                              |
| 400 UNKNOWN_SOURCE / UNKNOWN_OPERATION   | 检查 source、工具 ID 和操作 ID，校验注册表后重启                                                                                                              |
| 400 UNSUPPORTED_FIELD / INVALID_METADATA | 按消息类型区分字段，只传规定的标识符、固定码和数字                                                                                                            |
| 400 INVALID_USAGE / INVALID_COUNT        | 检查用量字段、总数、精度和结果数量。含错误用量的 step 整条拒绝，修正后可用原序号重发                                                                          |
| 400 INVALID_DATE                         | 每次只填写一个有效的 YYYY-MM-DD 日期                                                                                                                          |
| 503 USAGE_UNAVAILABLE                    | 计量写入失败。核对数据库、目录权限和磁盘空间，修复后重启。用量存储故障不会让工具自动重试，期间可能有缺失记录                                                  |
| 409 UNKNOWN_TRACE                        | 先上报首个 step。已移出快照的任务仅在存在终态记录时可补报用量，不能再发提醒                                                                                   |
| 409 STALE_SEQUENCE / TRACE_CLOSED        | 检查多来源共用的 seq 和任务终态，不要重复业务动作                                                                                                             |
| 413 / 415                                | 减小消息或设置正确的 JSON 类型                                                                                                                                |
| 429 ACTIVE_LIMIT                         | 40 条活动轨迹已满。继续上报已有任务的终态，暂缓发送新轨迹                                                                                                     |
| 500 INTERNAL_ERROR 或日志写入失败        | 查看设置页的存储提醒和启动终端，检查路径是否可写、磁盘是否有空间                                                                                              |
| TRACE_EXPIRED                            | 外部任务超过 30 分钟没有新步骤，会在下一轮每分钟检查时被标记为 blocked。长时间等待时定期发送 seq 递增的 waiting 或 running 步骤，poll 和 log 不会延长任务期限 |
| REGISTRY_RESET                           | 旧分组配置无法与新注册表合并，已回退到默认目录。先备份，再重新配置                                                                                            |

## 日志位置与清理

- 服务端在 `~/.carton-bot/logs/` 保存 `events.0.jsonl` 至 `events.4.jsonl`。0 为当前文件。按大小轮转，每份约 2 MiB，最多 5 份。每秒或积累 128 条后同步写一批。进程意外退出可能丢失未刷盘事件。
- 写入失败时保留最多 1,024 条待写记录，超过后丢弃最旧记录。设置页显示错误和丢弃数。拒收数量单独统计，拒收错误码最多每 5 秒记一次，不记录请求体。
- 「设置 → 通用与诊断 → 诊断日志」展示最近 250 条记录。向下滚动时列表暂时保留当前记录，点「回到最新」或滚回顶部可继续查看新记录。支持按级别、来源、操作名、traceId 和错误码查找。点右侧轨迹上方的日志编号直接查同一 traceId。较早记录请在轮转文件中搜索。重启后短编号可能重复，跨重启优先用 traceId。
- 点「设置 → 通用与诊断 → 诊断日志 → 清理日志 → 确认清空」清空上述五个文件、待写缓冲和日志列表。任务、来源统计、接入令牌、目录配置、对话与执行器审计都会保留。运行中的服务仍会产生新日志。
- 双击 HTML 的浏览器演示只保留 200 条网页诊断。清理此处的记录不会影响磁盘日志。网页初始加载之前的错误仍需查看启动终端或浏览器控制台。
