# Carton Bot

Carton Bot 是一个用 TypeScript 编写的本机任务工作台。你可以从对话、定时计划或外部事件发起任务，在工作网络里跟踪进度，收起看板后用桌宠接收提醒。默认只开放读取，巡检和用量统计无需模型或 API 密钥。

[第一次运行](#第一次运行) · [采集规则与自动化](#采集规则与自动化) · [AI 对话](#运行个人工作台) · [历史与用量](#回看任务与用量) · [桌宠模式](#桌宠模式)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/desktop-workspace-dark.png">
  <img src="docs/desktop-workspace.png" alt="桌面工作台同时跟踪部署、日志查询、PR 审核和批处理，右侧展示从 Teams 消息到 OpenShift 部署的轨迹">
</picture>

_桌面端截图使用虚构数据。三项任务正在运行，PR 审核正在等待人工确认。选中部署任务后，右侧显示从 Teams 通知到 OpenShift 部署的执行轨迹。_

## 第一次运行

准备 Node.js 24 和现代浏览器。在项目根目录打开终端。

<!-- source build -->

**多人使用时**，请分发审核过的源码提交。每人在自己的电脑上运行独立实例，使用自己的登录和[个人设置](docs/source.md)。

工作台的[操作审批](docs/workspace.md#操作审批)默认关闭。授权写入、发送或不可逆操作后，AI 对话和本机指令都可以直接执行这些操作。需要逐次确认时，在「设置」中开启「操作审批」。

```sh
npm ci --ignore-scripts
npm run demo
```

`npm run demo` 会先构建，再打开独立的本机服务。用终端打印的**本次对话入口**进入工作台，点击「体验示例流程」。先跑一条 Teams 恢复确认，再试一次 Outlook 发布受阻。两条都是虚构数据，不需要模型、MCP 服务或账号。按 Ctrl+C 正常停服后清除演练记录。

也可以只运行 `npm run build`。上面的安装方式跳过了 Electron 下载。首次开发桌面端时，先运行 `node node_modules/electron/install.js`，再运行 `npm run desktop -- --demo` 试用，或用 `npm run desktop` 打开个人工作台。

<!-- end build -->

### 采集规则与自动化

[四条演练与接入路线](docs/examples.md)覆盖会话回复、异常拦截、长流程等待和日志排障。已构建的版本运行 `node build/workspace/start.js --demo` 即可。演练用临时目录和随机端口，可以与日常工作台并行。

以「Teams 恢复确认」为例，在「设置 → 采集规则」里只勾选运维群，点「查看流程」进入自动化。图中测试采集器提交了两条事件，设计群的事件被拦截，运维群的事件触发了五步检查，最后模拟回复原会话。

<p>
  <a href="docs/collection.png"><img src="docs/collection.png" width="49%" alt="采集规则仅允许运维群触发 Teams 恢复确认"></a>
  <a href="docs/demo.png"><img src="docs/demo.png" width="49%" alt="自动化记录显示事件触发、五步轨迹、模拟回执和用量"></a>
</p>

点「运行示例」可用固定输入试跑，手动运行不受群组选择限制。接入真实消息时，由[采集器](docs/collection.md)先查询允许列表，再按群读取和投递。工作台在接收事件时复核群组。

### 运行个人工作台

```sh
node build/workspace/start.js
```

1. 打开交互式终端打印的**本次对话入口**。链接包含本次启动的授权信息，请勿分享。直接访问 [127.0.0.1:4397](http://127.0.0.1:4397/) 可查看监控。启动和刷新后默认进入「工作台」，右上角可切换语言与主题。
2. 在顶部选择「AI 对话」，点击「运行工作台巡检」。首次启动时没有采集来源很正常。点「查看日志」检查本轮步骤，或从右侧的执行轨迹返回工作台定位任务。
3. 在「工作台」连续点选任务即可对比轨迹。再次点选可以移除一条，按 Esc 可以清空选择。在[工作网络](docs/workspace.md#阅读工作网络)右上角切换「堆叠」和「全展开」，按工具包浏览或搜索定位。顶部的主题按钮对所有页面生效。
4. 从右上角的「设置」进入采集规则、工具管理或用量。在「通用与诊断 → 诊断日志」筛选记录，或切到「接入状态」查看心跳。按 Ctrl+C 停止服务。

![AI 对话页显示巡检、接入状态、最近失败三个快捷操作，右侧列出执行轨迹与可用能力](docs/chat-home.png)

_截图使用测试适配器展示「模型对话」。未[配置模型](docs/model.md)时，仍可使用快捷操作和本机指令。_

**联调采集器时**，先停止占用 4397 端口的服务，运行 `node build/workspace/start.js --template`。在另一个终端执行 `node build/integrations/smoke.js`，然后在对话里点「查看最近失败」。预期能看到示例警告 `SAMPLE_SLOW_LOOKUP`。这组脚本仅向本机上报。

注意，`--template` 会加载已有插件和个人设置，记录计入本机账本，已启用的计划仍可运行。只想体验流程时使用 `--demo`。真实接入从[只读跟踪现有流水线](docs/automation.md#接入真实发布)开始。

### 回看任务与用量

在「任务历史」点「回放」可逐步查看已结束的任务，回放不会再次调用工具。在「设置 → 用量」按工具或来源查看消耗。下图是同一批 7 条测试记录，5 条成功、1 条失败、1 条被拦截。Token、ACU 和 Credits 分别统计。

<p>
  <a href="docs/history.png"><img src="docs/history.png" width="49%" alt="任务历史显示七条记录、失败原因和回放入口"></a>
  <a href="docs/usage.png"><img src="docs/usage.png" width="49%" alt="当天任务结果、输入输出 Token 和各工具上报的用量"></a>
</p>

### 桌宠模式

点击右上角的**爪印**收起看板，任务会继续运行。拖动墨球可以换位置，点气泡查看任务轨迹，点墨球查看最近动态或返回工作台。爪印入口和桌宠窗口仅在桌面端提供。

<p align="center">
  <img src="docs/desktop-companion.png" width="40%" alt="桌宠气泡显示构建完成、处理数量和本次用量">
  <img src="docs/desktop-recent.png" width="40%" alt="点击墨球打开最近动态，可返回工作台、预览摘要或暂停提醒">
</p>

## 选择接入方式

| 目标                               | 从这里开始                                                                                     |
| ---------------------------------- | ---------------------------------------------------------------------------------------------- |
| 认识工作网络、回放和分组           | [工作台操作](docs/workspace.md)                                                                |
| 按群组控制消息采集，查看生效的流程 | [采集规则与采集器接入](docs/collection.md)                                                     |
| 配置定时巡检、工单触发、进度和回执 | [自动化与发布模板](docs/automation.md) · [代码默认触发方式](docs/automation.md#注册自己的任务) |
| 按日期、来源或工具查看实际消耗     | [用量统计](docs/workspace.md#查看用量) · [统计口径](docs/events.md#日报的统计口径)             |
| 收起看板、接收任务结果、查看用量   | [桌宠与桌面提醒](docs/desktop.md) · [上报用量](docs/events.md#按任务上报用量)                  |
| 启动时导入已有记录，跨重启回放     | [任务历史](docs/history.md) · [示例插件](examples/archive.ts)                                  |
| 定义业务错误码和查询错误详情       | [诊断接入](docs/diagnostics.md)                                                                |
| 让已有脚本显示进度                 | [注册来源和工具](docs/integration.md) · [事件与日志](docs/events.md)                           |
| 为同一工具配置多个岗位和中英文名称 | [注册表和 SDK 示例](docs/integration.md#同一工具跨岗位显示)                                    |
| 只接收事件                         | 运行 `node build/local/server.js`，与完整工作台共用 4397 端口，二选一                          |
| 使用自然语言选择工具               | [模型配置、请求格式与回归用例](docs/model.md)                                                  |
| 新增工具和流程                     | [执行器 SDK](executor/README.md) · [桌面进程托管](docs/desktop-agents.md)                      |
| 理解数据存储和访问权限             | [运行边界与容量](docs/limits.md)                                                               |

默认关闭示例模板。完整工作台会组合团队清单、个人注册表和获授权的执行器定义。个人注册表优先采用 `CARTON_REGISTRY` 指向的文件，未指定时读取 `~/.carton-bot/registry.json`。同一工具的读取和回复可以显示在不同岗位，工作网络按操作定位。工具 ID 保持不变，调用权限由执行器控制。

仅在可信的单用户设备上运行，不要转发端口。对话和实时任务快照保存在内存中。已结束任务的归档、用量、诊断日志和执行器审计位于用户主目录的 `.carton-bot` 下。请勿在对话中输入密码或令牌。

<!-- source guide -->

## 参与开发

[开发与验证](docs/development.md) 说明源码结构、Windows 测试、更新流程和公开提交检查。[AGENTS.md](AGENTS.md) 为编码助手提供项目约定。品牌资源的来源和生成方法见[图标说明](docs/assistant-art.md)。

```sh
npm test
npm run test:ui
npm run format:check
```

`npm test` 会重新构建。浏览器测试使用本机 Google Chrome 和临时数据目录。项目与执行器 SDK 目前均从源码使用，尚未发布到 npm。
