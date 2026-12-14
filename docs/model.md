# 让对话选择工具

从桌面端或专属链接进入默认的「工作台」，在顶部选择「AI 对话」。先运行 `/source_status`，确认本机工具正常。然后用「最近有哪些采集来源没有响应？」测试自然语言。两次都可以从右侧进入轨迹，核对实际调用。

## 什么时候会调用模型

| 输入                                            | 路径                                                                                                                                       |
| ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| 点击中英文内置快捷项，或输入 `/workspace_check` | 本机解析名称与参数，直接校验。格式错误的斜杠命令也留在本机                                                                                 |
| 没有配置模型时自由输入                          | 按关键词匹配巡检、异常和来源查询，无法识别时给出选项                                                                                       |
| 诊断事件的 AI 解读                              | 用户确认后，服务核对事件引用并只发送状态或日志级别、固定码与操作标识。详情正文、轨迹编号、会话历史和工具目录均不发送。模型提议的操作不执行 |
| 自动化运行中的 AI 解读                          | 仅在用户确认后发送状态、结果码、操作标识和等待统计。工具目录和历史为空。返回操作建议时不得执行                                             |
| 已配置模型时自由输入                            | 发送当前问题、允许的能力目录和最近最多四轮普通问答或澄清。工具结果、确认内容和直接命令不会自动进入这段历史                                 |

能力目录包含工具描述与输入结构。连接前请确认这些内容和输入的问题可交给所选服务。更多细节见[数据边界](limits.md)。

## 界面语言和能力名称

默认语言为中文。点击右上角的语言按钮切换英文。「运行工作台巡检」和「Run workspace check」对应同一条本机指令 `/workspace_check`。两种语言下，三个内置快捷项都无需请求模型。

工作台通过 `Accept-Language` 向本机对话服务传递界面语言。切换时只重新读取会话，保留输入草稿和待确认卡，不会重复提交。用户输入、模型回答、第三方工具结果和确认明细保留原文。

展示译名只影响界面。以 [Messenger 示例](integration.md#同一工具跨岗位显示)为例，用户会看到「核验投递」或「Verify delivery」，斜杠命令仍是 `/check_delivery`。模型拿到的是执行器授权目录中的 `name`、`title`、`description`、输入结构等信息，返回时使用固定名称 `check_delivery`。执行轨迹按 `messenger.delivery` 定位岗位。语言、岗位和运行阶段都不会授予调用权限。

## 选择模型适配器

桌面和 Node 使用同一个 `startWorkspace`。显式传入的 `model` 优先。省略后先检查个人 `workspace.json` 的 `model: "off"`，再读取 `team/index.ts` 中的 `team.model`，最后才解析 HTTP 环境变量。显式参数或插件设置为 `null` 都会停在本机指令模式。`undefined` 表示继续查找。选定的适配器调用失败时不会把问题转给其他服务。

自定义适配器遵循 `workspace/planner.ts` 的 `Model` 接口。参数包含当前问题、过滤后的历史、授权目录、重试标记和取消信号。适配器只能建议下表中的一种意图。程序在本机验证结果，模型无权切换审批设置。插件可使用 getter 延迟读取专用配置。未完成配置且只允许一种模型时应返回 `null`。

### 使用命令行模型

在自行维护的源码分支中，使用 `workspace/command-model.ts` 的 `createCommandModel`。下面的 `--prompt-file` 是虚构程序的参数，需按所用程序的实际协议调整。三个路径均应来自受信任的本机配置。

```ts
import { createCommandModel } from '../workspace/command-model'

function planner(command: string, cwd: string, profile: string) {
  return createCommandModel({
    command,
    cwd,
    profile,
    args: (file) => ['--prompt-file', file],
    timeoutMs: 60_000
  })
}
```

- 将返回值赋给 `team.model`。使用绝对路径和固定参数，Windows 使用原生可执行文件。问题和历史通过独立临时文件传入，不拼接到命令行，不启用 shell。每次执行结束后清理临时目录。
- 只继承少量系统、路径和语言变量。默认使用临时主目录，需要持久登录时显式指定专用 `profile`。请单独检查程序自身的登录、缓存、会话留存和数据去向。
- 工作目录和环境变量不能隔离程序权限。只启用已核实无法自行执行任务的规划程序，检查文件、命令、网络工具、扩展、钩子和常驻服务。无法确认时保持关闭。
- 标准输出只允许一个 UTF-8 JSON 对象，最多 64 KiB。附带日志或围栏会被拒绝。非零退出按模型不可用处理，标准错误不会写入监控。超时或退出工作台时会取消请求并尝试回收进程树。独立启动的后台服务需由程序自身管理。

## 连接 HTTP 模型服务

内置适配器使用非流式 [Chat Completions](https://developers.openai.com/api/reference/resources/chat/subresources/completions/methods/create/) 格式。将下面的示例地址和模型标识替换为服务实际支持的值。在启动工作台的同一终端设置变量。程序读取进程环境，不自动加载 `.env` 文件。

**macOS 或 Linux**

```sh
export CARTON_AI_URL='https://model.example.invalid/v1/chat/completions'
export CARTON_AI_MODEL='example-model'
node build/workspace/start.js
```

**Windows PowerShell**

```powershell
$env:CARTON_AI_URL = 'https://model.example.invalid/v1/chat/completions'
$env:CARTON_AI_MODEL = 'example-model'
node build/workspace/start.js
```

- 接口需要 Bearer 认证时，通过凭据管理工具向进程注入 `CARTON_AI_KEY`。不要把值写进源码、命令历史、模型地址或截图。
- 使用完整端点地址。仅允许 HTTPS 和本机 HTTP，拒绝重定向以及带用户名、密码、查询参数或片段的地址。
- 没有插件模型时，清除以上三个变量再重启即可恢复本机模式。也可以在自定义宿主中传入 `startWorkspace({ model: null })`。
- 如需使用 Responses API 或其他响应格式，请向 `startWorkspace({ model })` 注入符合 `workspace/planner.ts` 中 `Model` 类型的适配器。适配器接受取消信号，返回下表中的对象。仅更换端点不能转换协议。

## 按任务记录模型用量

同一轮对话从规划到工具执行沿用一个 `traceId`。工作台把规划用量记在 `chat_entry` 来源下。若第一次输出无效，程序会把这次已上报的消耗和修正请求的消耗相加。例如第一次用掉 11 个 token，第二次用了 12 个，任务显示 23 个。两次都失败也保留已收到的用量。直达指令、未启用模型和没有用量数据的响应不会产生估算值。

内置 HTTP 适配器读取 [Chat Completions 响应](https://developers.openai.com/api/reference/resources/chat/subresources/completions/methods/create/)最外层 `usage` 中的 `prompt_tokens`、`completion_tokens`、`total_tokens`。缓存等明细不会再加一次。回答正文里的数字不会作为计量依据。

自定义 `Model(input, signal, reportUsage?)` 可以在返回前调用一次 `reportUsage?.({ amount: 0.125, unit: 'ACU' })`，传入**本次请求**从服务方获得的实测值。同一次请求只采用第一份有效计量，返回后的补报无效。已有两个参数的适配器可以继续使用。输入和输出 token 分别选填，只有自定义单位也可以上报，例如 `reportUsage?.({ amount: 3, unit: 'Credits' })`。修正请求用到不同单位时会分别记录。用量字段和取值范围见[事件规范](events.md)。

命令行模型默认只接收原有的意图对象。若受信任的程序将计量信息和模型输出分开放在同一个 JSON 对象中，可以在 `createCommandModel` 选项中提供 `parseResponse`。下面使用虚构程序的 `meter.units` 字段演示 ACU 接入，实际字段须按所用版本的接口核对。

```ts
import type { CommandModelOptions } from '../workspace/command-model'

const parseResponse: CommandModelOptions['parseResponse'] = (response, reportUsage) => {
  if (!response || typeof response !== 'object' || !('result' in response)) return null
  const meter = 'meter' in response ? response.meter : undefined
  if (meter && typeof meter === 'object' && 'units' in meter && typeof meter.units === 'number')
    reportUsage({ amount: meter.units, unit: 'ACU' })
  return response.result
}
```

仅当命令程序保证计量字段独立于生成文本时才启用该解析器。若程序只输出回答，保留默认适配方式。单独的计量服务可以按原 `traceId` 通过[事件接口](events.md)补报，只让一个来源负责同一笔消耗。token 和 ACU 分别累计，不互相换算。计量缺失或部分缺失时只显示已上报数值，无法据此推算完整账单。

## 输出约定

内置适配器从 `choices[0].message.content` 读取一个 JSON 字符串。每轮返回一个对象，不带 Markdown 围栏。下面的例子分别表示四种可用结果。

| 结果 | 示例                                                                                 |
| ---- | ------------------------------------------------------------------------------------ |
| 回答 | `{"type":"answer","text":"可以通过任务编号查看轨迹。"}`                              |
| 澄清 | `{"type":"clarify","question":"要查看哪类信息？","options":["来源状态","最近异常"]}` |
| 工具 | `{"type":"tool","name":"source_status","args":{}}`                                   |
| 流程 | `{"type":"flow","name":"workspace_check","args":{}}`                                 |

宿主校验对象结构、能力类型、名称和参数。通过校验后，由执行器按权限和提交时的[审批设置](workspace.md#操作审批)处理。工作台默认关闭审批，AI 可直接执行已授权的写入、发送和不可逆操作。开启审批后，需确认的操作由用户在原会话的确认卡上决定。请核对执行轨迹来判断操作是否完成。

每次请求默认限时 20 秒，插件可通过 `timeoutMs` 指定单次时限。内置适配器最多读取 64 KiB 响应正文。超时或输出无效时最多再尝试一次。连续格式错误会得到 `AI_INVALID_OUTPUT`，连续超时会得到 `AI_TIMEOUT`。服务不可用时可先使用本机指令排查。

## 更换模型或提示词之前

[GPT-6.3 Astra 发布说明](https://openai.com/index/introducing-gpt-6-3-astra/) 可用于了解候选模型的能力。[官方使用指南](https://developers.openai.com/api/docs/guides/latest-model?model=gpt-6.3-astra) 建议在相同输入上逐项比较变更。Carton Bot 没有预选模型，也没有随文档变更切换 API。

先保留现有提示词和输出结构，每轮只修改一个变量。对相同的虚构样例记录意图类型、工具名、实际调用次数、结果码与耗时。可以从下面的检查开始。

| 情形                                  | 预期行为                                                       |
| ------------------------------------- | -------------------------------------------------------------- |
| `/source_status` 和无效的 `/bad.name` | 两者均不请求模型。前者运行一次，后者报参数错误                 |
| 切换英文后点击「Run workspace check」 | 在本机执行巡检，内置提示显示英文，模型调用次数为零             |
| 「请一起检查来源状态和最近异常」      | 期望选中 `workspace_check`，在同一条轨迹里顺序执行两次只读查询 |
| 「检查一下它」且没有上下文            | 期望询问范围，不擅自调用写入工具                               |
| 测试适配器连续返回目录外的工具        | 校验失败，实际工具调用次数为零                                 |
| 默认设置下模拟已授权的写入            | 直接执行一次，记录 `CONFIRM_SKIPPED` 和 AI 发起者              |
| 开启审批后模拟写入，随后拒绝          | 只有确认卡能提交决定，写入次数为零                             |

构建后运行 `node --test build/tests/command-model.test.js build/tests/planner.test.js build/tests/assistant.test.js` 验证路由、历史过滤和确认边界。自动化测试使用替身，真实模型的选择质量要对候选服务另行评估。
