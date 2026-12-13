# 注册工具与接入采集器

已有程序只需要展示任务进度时，注册来源和操作，向本机服务上报事件即可。要让对话调用工具或流程，还需在宿主中用 `defineTool` 或 `defineFlow` 实现能力，通过 `startWorkspace({ plugin })` 接入并授权。参见[执行器 SDK](../executor/README.md)。

以下命令在项目根目录或试运行包解压目录执行，使用 Node.js 24 或更高版本。源码版先按 [README](../README.md) 安装依赖并运行 `npm run build:web`。试运行包已包含编译产物。

## 先用样例验证链路

1. 在终端运行 `node build/workspace/start.js --template`，浏览器打开 `http://127.0.0.1:4397/`。联调只需监控页面，无需使用专属对话链接。
2. 在另一个终端运行 `node build/integrations/smoke.js`。脚本只发送样例事件，不会登录或操作 Teams、Kibana、Outlook。
3. 在「设置 → 诊断日志」搜索脚本输出的 `traceId`。同一任务应有采集、查询和结束三个步骤，以及一条查询耗时警告。
4. 结束联调后按 Ctrl+C 停服。接入自己的来源时，默认运行 `node build/workspace/start.js`。若只需要监控，可改用 `node build/local/server.js`。两者默认使用同一个端口，任选其一。

![使用样例数据的本机监控](pilot-live.png)

## 选择注册表

「设置 → 接入状态」显示示例模板开关和实际加载的注册来源。服务启动时依次合并以下内容。

| 来源                   | 启用方式                                                                                                                     |
| ---------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| 公开样例 `template`    | 默认关闭。工作台和桌面端支持 `--template`。工作台、只读监控和检查器均识别环境变量 `CARTON_TEMPLATE`，值为 `1` 开启，`0` 关闭 |
| 团队清单 `team`        | 完整工作台读取 `team/index.ts` 中的 `team.registry`，用于声明随源码提供的展示操作                                            |
| 个人注册表             | 优先采用 `CARTON_REGISTRY` 指定的文件。未指定时，若 `~/.carton-bot/registry.json` 存在则自动读取                             |
| 工作台扩展 `extension` | 工作台根据对话入口和执行器定义生成。只读监控和独立文件检查不加载这一层                                                       |

未启用模板且没有个人文件时，只读监控的目录为空，工作台仍提供本机对话和巡检。请保留[公开样例](../integrations/registry.json)的原始内容，打包脚本会校验其哈希。个人文件只需声明新增来源和工具。若旧文件曾复制完整样例，关闭模板仍会加载这些副本。启用模板前请先备份并移除重复项。执行器生成的工具也无需重复登记。

**同一个工具可以接收多个来源的事件。** 例如团队清单登记 `forge.observe`，个人注册表登记 `forge.watch`，执行器提供 `forge.get`。三层的工具 ID、名称、岗位和分组完全相同时，工作网络只显示一个 Forge 节点，操作按首次声明顺序排列。只有获授权的执行器定义能进入对话能力目录。

同一层仍须使用唯一工具 ID。示例工具不能被扩展，`carton_chat`、`carton_health`、`carton_logs` 为工作台保留。跨层重复来源 ID、重复完整操作名、同岗位下不同 ID 的同名工具、同 ID 但元数据不一致都会导致预检失败。

在源码目录执行 `npm run check:workspace` 预检实际组合。用 `npm run check:workspace -- path/to/registry.json` 可以替换个人文件进行预检。`npm run check:tools -- path/to/registry.json` 仅校验指定文件，适合检查独立声明。

## 接入自己的构建脚本

在用户主目录的 `.carton-bot` 文件夹创建 UTF-8 编码的 `registry.json`。已有文件时请分别追加到 `sources` 和 `tools`，保留原有条目。以下完整示例使用[构建工具模板](../integrations/tool.example.json)。

```json
{
  "v": 1,
  "sources": [{ "id": "build_feed", "name": "构建采集器", "intervalSeconds": 5 }],
  "tools": [
    {
      "id": "ci_build",
      "name": "项目构建",
      "role": "engineering",
      "group": "持续集成/流水线",
      "actions": [
        ["start", "启动构建", 4],
        ["verify", "核验构建状态", 5]
      ]
    }
  ]
}
```

1. 运行 `node build/local/check.js` 校验当前个人文件及已启用的模板。若要检查两者的冲突，先在检查器所在终端设置 `CARTON_TEMPLATE=1`。指定路径时只检查该文件，例如 `node build/local/check.js integrations/registry.json`。
2. 启动或重启服务，刷新页面，在「工具管理 → 已注册」搜索「项目构建」。若组合预检报错，请按上述规则核对各层声明。
3. 在「设置 → 接入状态」核对来源。声明的轮询间隔用于判断超时，调度仍由你的采集器负责。

| 配置项            | 说明                                                                                                                                                           |
| ----------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`              | 来源、工具、操作均以小写字母开头，后续允许小写字母、数字、下划线、连字符，最多 48 位。来源保留 `system`，工具保留 `bot`、`stage0` 至 `stage6` 和 `local_` 前缀 |
| `intervalSeconds` | 来源可选的正整数轮询间隔，单位为秒。仅在定时发送 `poll` 时填写                                                                                                 |
| `role`            | 从下表选择既有岗位 ID。界面可更改分组显示名称和形象                                                                                                            |
| `group`           | 可选的工具包路径，例如 `持续集成/流水线`                                                                                                                       |
| `actions`         | 每项依次填写操作 ID、展示名、运行阶段编号。完整操作名用点号连接工具 ID 和操作 ID，如 `ci_build.start`                                                          |
| 阶段              | 0 消息采集，1 上下文，2 智能分析，3 策略确认，4 工具执行，5 结果核验，6 反馈归档                                                                               |

| 分组     | ID      | 分组     | ID          |
| -------- | ------- | -------- | ----------- |
| 消息收发 | inbox   | 智能分析 | insight     |
| 资料检索 | library | 研发协作 | engineering |
| 日志监控 | observe | 容器平台 | platform    |
| 批量作业 | batch   | 发布流程 | release     |
| 测试验证 | quality | 数据服务 | data        |

## 验证上报

把下面代码保存到根目录的 `example.cts`，在服务运行时用另一个终端执行 `node example.cts`。示例使用[上报客户端](../integrations/client.ts)和[采集器包装模板](../integrations/collector.example.ts)的编译产物，只上报进度。成功时在「任务历史」搜索打印出的 `traceId`，可看到启动和核验两个步骤。

```ts
const { randomUUID } = require('node:crypto')
const { connectCollector, observeAction } = require('./build/integrations/collector.example.js')

async function example() {
  const reportIssue = (code: string) => console.warn(code)
  const poll = connectCollector('build_feed', reportIssue)
  const step = observeAction('build_feed', reportIssue)
  const traceId = randomUUID()
  console.log(traceId)
  await poll({ count: 1, durationMs: 112 })
  await step({ traceId, seq: 1, op: 'ci_build.start', status: 'running', code: 'BUILD_STARTED' })
  await step({
    traceId,
    seq: 2,
    op: 'ci_build.verify',
    status: 'completed',
    code: 'CHECK_OK',
    durationMs: 180
  })
}

example().catch(console.error)
```

这段代码只运行一轮。约 15 秒后「构建采集器」会显示「已超时」，已完成的任务仍可查看。

- 实际接入时每轮采集结束后发送一次 `poll`，没有新增也发送零计数。采集失败可传 `failureCode: 'COLLECTOR_TIMEOUT'`。每轮结束再安排下一轮，避免争用同一个浏览器会话。
- 识别到新请求时生成随机 `traceId`。所有来源按发生顺序发送 `step`，沿用同一 `traceId` 和严格递增的 `seq`。警告可单独发送 `log`。业务正文、参数和凭据留在原系统。
- 客户端默认读取 `~/.carton-bot/ingest.token` 并连接本机 4397 端口。传输错误时使用相同事件 ID 重试一次，每次超时 2.5 秒。上报失败只重试事件，避免重复执行业务操作。高频接入可使用有容量上限的独立发送队列，队列满时优先合并重复的正常心跳。

[事件与日志规范](events.md) · [容量和运行边界](limits.md) · [桌面托管](desktop-agents.md)
