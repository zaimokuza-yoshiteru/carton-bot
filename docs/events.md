# Carton Bot 事件与诊断日志 v1

工作台和只读监控都支持这套上报协议。事件可用于记录任务、诊断、用量和提醒。对话、工具调用和确认使用独立的授权入口。上报令牌不能用于批准操作。

![本机监控的设置页，使用联调样例](pilot-settings.png)

## 写入约定

外部程序统一使用 `POST http://127.0.0.1:4397/v1/events`。每次一条 UTF-8 JSON，最大 8192 字节。请求头使用 `Content-Type: application/json` 和 `Authorization: Bearer <本机令牌>`。首次启动服务在用户主目录的 `.carton-bot/ingest.token` 创建令牌。客户端按当前用户读取。不要放进仓库、日志、网页、命令历史或截图。

本页示例使用公开样例中的来源和操作。先按[接入说明](integration.md)运行 `node build/workspace/start.js --template`，再从第二个终端上报。使用自己的注册表时，请相应替换 `source` 和 `op`。下面的 PowerShell 示例会上报一次零结果轮询。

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

「设置 → 接入状态」中，声明了 `intervalSeconds` 的来源在服务启动后 90 秒内、首次轮询前显示「启动中」，此后仍无轮询则显示「待接入」。收到首次轮询后按最近一次 `poll` 判断健康，超时阈值为 15 秒和三倍声明间隔中的较大值。`step` 和 `log` 不会延长这个期限。未声明间隔的来源按最近一次事件显示状态。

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
    usage: { inputTokens: 1024, outputTokens: 256, acu: 0.25 }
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

优先随 `step` 发送 `usage`。也可以调用 `await reporter.usage(traceId, { totalTokens: 1280, acu: 0.25 }, randomUUID())` 在计量完成后补报。直接提交的等价数据如下。

```json
{
  "v": 1,
  "source": "tool_runner",
  "kind": "usage",
  "traceId": "sample_a",
  "eventId": "ev_5",
  "code": "USAGE_REPORTED",
  "usage": { "totalTokens": 1280, "acu": 0.25 }
}
```

| usage 字段                | 规则                                                                             |
| ------------------------- | -------------------------------------------------------------------------------- |
| inputTokens、outputTokens | 输入、输出的实测 token 数，非负整数                                              |
| totalTokens               | 实测总数，非负整数，至少等于已提供的输入和输出之和。两项齐全且省略总数时自动相加 |
| acu                       | 服务方报告的 ACU，非负有限数，最多 6 位小数                                      |

`usage` 至少包含一项。每个数值及单次上报的 token 合计最大 2147483647。缺失指标留空，实测为零时填 0。token 和 ACU 不相互换算。模型适配器的单次计量方式见[模型用量](model.md#按任务记录模型用量)。

- 每个 `source` 对同一 `traceId` 发送**累计值**。例如先后用掉 100 和 40 个 token，应依次上报 100 和 140。每个指标保留已收到的最大值，重复或较早的快照不会重复计量。重试同一事件时复用相同 `eventId`。
- 不同来源按实测值相加。同一笔消耗只由一个来源上报。若一个来源只提供输入或输出，合并后的总数可能只是已知下限，任务快照会标记 `usage.partial: true`。该标记由工作台生成，上报端不能填写。工作台无法判断完全没有上报的消耗。
- `notify` 和 `usage` 要求已有任务，可在任务结束后、仍保留在本次服务快照时补报。两者不会新增步骤、延长存活时间、改变任务状态或写入诊断日志。单独补报用量只更新任务快照，不会重发提醒。任务和用量随进程退出或轨迹逐出而释放。

## 返回与排查

HTTP 200 表示服务进程接受事件。此时部分记录可能还在写入缓冲区，提醒能否显示还取决于本机设置与系统权限。返回 `duplicate:true` 表示同一 source 和 eventId 已在近期处理。服务进程保留最近 20,000 个唯一事件键。跨重启、逐出窗口或外部业务幂等请由接入方负责。

| 现象或错误码                             | 排查方式                                                                                                                                                      |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 连接被拒绝                               | 查看启动终端。检查端口 4397、进程以及浏览器地址是否为 127.0.0.1                                                                                               |
| 401 INVALID_TOKEN                        | 确认客户端和服务运行在同一用户，重新读取本机令牌                                                                                                              |
| 400 UNKNOWN_SOURCE / UNKNOWN_OPERATION   | 检查 source、工具 ID 和操作 ID，校验注册表后重启                                                                                                              |
| 400 UNSUPPORTED_FIELD / INVALID_METADATA | 按消息类型区分字段，只传规定的标识符、固定码和数字                                                                                                            |
| 400 INVALID_USAGE / INVALID_COUNT        | 检查用量字段、总数、精度和结果数量。含错误用量的 step 整条拒绝，修正后可用原序号重发                                                                          |
| 409 UNKNOWN_TRACE                        | 请先上报首个 step，再补报提醒或计量。服务重启或轨迹已逐出后无法补报                                                                                           |
| 409 STALE_SEQUENCE / TRACE_CLOSED        | 检查多来源共用的 seq 和任务终态，不要重复业务动作                                                                                                             |
| 413 / 415                                | 减小消息或设置正确的 JSON 类型                                                                                                                                |
| 429 ACTIVE_LIMIT                         | 40 条活动轨迹已满。继续上报已有任务的终态，暂缓发送新轨迹                                                                                                     |
| 500 INTERNAL_ERROR 或日志写入失败        | 查看设置页的存储提醒和启动终端，检查路径是否可写、磁盘是否有空间                                                                                              |
| TRACE_EXPIRED                            | 外部任务超过 30 分钟没有新步骤，会在下一轮每分钟检查时被标记为 blocked。长时间等待时定期发送 seq 递增的 waiting 或 running 步骤，poll 和 log 不会延长任务期限 |
| REGISTRY_RESET                           | 旧分组配置无法与新注册表合并，已回退到默认目录。先备份，再重新配置                                                                                            |

## 日志位置与清理

- 服务端在 `~/.carton-bot/logs/` 保存 `events.0.jsonl` 至 `events.4.jsonl`。0 为当前文件。按大小轮转，每份约 2 MiB，最多 5 份。每秒或积累 128 条后同步写一批。进程意外退出可能丢失未刷盘事件。
- 写入失败时保留最多 1,024 条待写记录，超过后丢弃最旧记录。设置页显示错误和丢弃数。拒收数量单独统计，拒收错误码最多每 5 秒记一次，不记录请求体。
- 「设置 → 诊断日志」展示最近 250 条记录。向下滚动时列表暂时保留当前记录，点「回到最新」或滚回顶部可继续查看新记录。支持按级别、来源、操作名、traceId 和错误码查找。点右侧轨迹上方的日志编号直接查同一 traceId。较早记录请在轮转文件中搜索。重启后短编号可能重复，跨重启优先用 traceId。
- 点「设置 → 诊断日志 → 清理日志 → 确认清空」清空上述五个文件、待写缓冲和日志列表。任务、来源统计、接入令牌、目录配置、对话与执行器审计都会保留。运行中的服务仍会产生新日志。
- 双击 HTML 的浏览器演示只保留 200 条网页诊断。清理此处的记录不会影响磁盘日志。网页初始加载之前的错误仍需查看启动终端或浏览器控制台。
