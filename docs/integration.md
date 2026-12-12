# 注册工具与接入采集器

只读服务接收外部程序发来的进度，在页面中展示任务轨迹。第一次使用请按 [README](../README.md) 准备网页，启动本机服务并运行联调样例。

## 最小接入流程

1. 用采集器的 `source` 标识上报一次 `poll`，包括新增数量和本轮耗时。
2. 识别到新的任务时生成随机 `traceId`。按发生顺序发送 `step`，每一步使用更大的 `seq`。
3. 如果执行中产生了告警，可发送带相同 `traceId` 的 `log`。在最后一个步骤发送终态。
4. 在工作台点开对应任务，检查执行轨迹、日志编号和状态。若只有心跳，请在设置页查看采集统计。

![使用样例数据的本机监控](pilot-live.png)

## 注册一个工具

[默认注册表](../integrations/registry.json)将来源和工具分开。参考 [Teams MCP](https://github.com/pipelinedave/teams-mcp) 和 [Outlook Web MCP](https://github.com/astewartau/outlook-web-mcp) 的操作划分，分别提供 19 和 21 个示例操作名。其余示例包括 Devin CLI、Bitbucket、Kibana、OpenShift、Batch。没有安装两个仓库的插件，也没有引入它们的登录方式。名字和阶段可以按实际实现调整。

**工具管理里的分组配置负责展示。要接收新操作，还需在注册表声明它。** 下面用项目构建为例。

1. 将 [tool.example.json](../integrations/tool.example.json) 的整个对象追加到 `registry.json` 的 `tools` 数组。也可以将现有对象替换成自己的工具。推荐保留已有 `id` 以沿用它的工具位。
2. 在 `sources` 数组中为新的独立采集器或执行器添加来源。已有 `tool_runner` 可以复用。采集器声明如 `{"id":"build_feed","name":"构建采集器","intervalSeconds":5}`。这个间隔仅用于判断上报是否超时。调度仍在采集脚本里。
3. 执行 `node local/check.mjs` 校验。重启服务，刷新页面，在「工具管理 → 已注册」搜索项目构建。工具详情中的 `ci_build.start` 是完整操作名。已注册只代表能识别其状态，上报情况见设置页。
4. 要将个人注册表放在项目外，可先在启动终端设置 `$env:CARTON_REGISTRY = "$HOME\.carton-bot\custom.json"`。先把一份完整注册表复制到该位置。检查器和服务端会读取同一文件。

| 配置项 | 说明 |
| --- | --- |
| `id` | 工具和来源分别唯一。用小写字母开头，后续允许小写字母、数字、下划线、连字符，最多 48 位 |
| `role` | 选择既有分组 ID，见下表。分组的显示名称和形象可改 |
| `group` | 可选的工具包路径，例如 `持续集成/流水线` |
| `actions` | 每项依次填写操作 ID、展示名、运行阶段编号。完整操作名由工具 ID 和操作 ID 以点号连接 |
| 阶段 | 0 消息采集，1 上下文，2 智能分析，3 策略确认，4 工具执行，5 结果核验，6 反馈归档 |

| 分组 | ID | 分组 | ID |
| --- | --- | --- | --- |
| 消息收发 | inbox | 智能分析 | insight |
| 资料检索 | library | 研发协作 | engineering |
| 日志监控 | observe | 容器平台 | platform |
| 批量作业 | batch | 发布流程 | release |
| 测试验证 | quality | 数据服务 | data |

第一版实时注册只接受这十个稳定岗位 ID。界面新建的分组可用于规划目录。分组外观存在当前浏览器，实时目录与模拟目录分开保存。变更注册表前建议从分组配置导出备份。旧配置与新注册表冲突时工作台会回退到新默认目录并记录 `REGISTRY_RESET`。

## 在已有采集器上报

可以直接复用[上报客户端](../integrations/client.mjs)和[采集器与工具包装模板](../integrations/collector.example.mjs)。下面示例文件放在项目根目录，保存为 `example.mjs`，再运行 `node example.mjs`。需要先添加上面的构建工具。

```js
import { randomUUID } from 'node:crypto'
import { connectCollector, observeAction } from './integrations/collector.example.mjs'

const reportIssue = code => console.warn(code)
const poll = connectCollector('teams_feed',reportIssue)
const step = observeAction('tool_runner',reportIssue)
const traceId = randomUUID()
await poll({count:1,durationMs:112})
await step({traceId,seq:1,op:'teams.teams_get_activity',status:'running',code:'REQUEST_SEEN'})
await step({traceId,seq:2,op:'ci_build.start',status:'running',code:'BUILD_STARTED'})
await step({traceId,seq:3,op:'ci_build.verify',status:'completed',code:'CHECK_OK',durationMs:180})
```

将 `poll` 放在已有采集循环的结束处。零条新增也上报一次计数。采集失败可传 `failureCode:'COLLECTOR_TIMEOUT'`。只在识别出新业务请求后创建随机 `traceId`，并沿用到所有后续步骤。真实签名和输入输出留在原系统。对同一个任务按顺序上报，避免并行分支各自从 1 开始编号。

每轮采集结束后再安排下一轮，避免同一浏览器会话重叠操作。遇到连续超时先降低频率并在原系统排查。上报失败只重试遥测，不重复实际动作。提供的客户端对传输错误用同一事件 ID 重试一次，每次超时 2.5 秒。若采集器要求严格的 2 秒周期，建议由独立、容量受限的发送队列调用此客户端，队列满时优先合并重复的成功轮询。包装模板会向调用方回调固定错误码，不含事件正文。

## 接入验证

- 在首次试用时先使用 5 秒间隔。检查空轮询只更新设置页的计数，一条新增请求只创建一条轨迹。
- 如果收到 `UNKNOWN_OPERATION`，确认工具 ID 和操作 ID 与当前服务的注册表一致。更改注册表后重启服务。
- 使用样例数据演练超时、断开、重复事件与乱序步骤。确保监控不可用时不会重复执行实际操作。

[事件与日志规范](events.md) · [容量和运行边界](limits.md)
