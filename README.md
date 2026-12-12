# Carton Bot

一个在本机运行的任务可视化工作台。中央的墨球负责调度，周围的纸箱代表不同岗位。沿着路线和任务编号，可以看清多个任务正在使用哪些工具、在哪里等待、哪一步出了问题。

![Carton Bot 深色模式下的并行任务演示](docs/pilot-mono.png)

| 想看什么 | 从哪里开始 |
| --- | --- |
| 多个任务如何在工具之间交接 | 在「工作网络」点任务编号，或打开右侧队列 |
| 当前正在执行哪个阶段 | 切换到「运行架构」，查看下方的七阶段轨道 |
| 自定义岗位形象和工具目录 | [分组、工具包与角色](docs/workspace.md) |
| 从自己的脚本推送状态 | [注册工具与接入采集器](docs/integration.md) |
| 追踪异常和慢步骤 | [事件格式、错误码与日志](docs/events.md) |
| 评估高频轮询 | [运行边界和性能验证](docs/limits.md) |

## 快速开始

推荐 Node.js 24 和现代浏览器。使用离线运行包时，解压后即可打开网页。

<!-- source build -->
从源码构建时，在终端运行以下命令。已下载源码的用户可以跳过前两行。Web 构建无需下载 Electron 运行时。

```sh
git clone https://github.com/zaimokuza-yoshiteru/carton-bot.git
cd carton-bot
npm ci --ignore-scripts
npm run build:web
```
<!-- end build -->

- **先看动画**　用浏览器打开 `dist/demo.html`。试着点一个任务、切换主题，或把鼠标移到背景的小纸箱上。
- **动手模拟**　打开 `dist/index.html`，在「模拟任务」启动并行场景，体验确认、拒绝、失败重试和轨迹回放。模拟操作只使用虚构数据。
- **接收脚本事件**　继续下面的步骤。直接打开 HTML 无法读取监控服务的实时任务。

## 跑通第一条轨迹

在项目根目录执行以下命令。校验器会列出示例注册表中的 3 个来源、7 个工具和 49 个操作。

```sh
node local/check.mjs
node local/server.mjs
```

打开 [本机工作台](http://127.0.0.1:4397/)，确认顶栏显示「本机监控 · 只读」。再打开一个终端，在相同目录运行样例。

```sh
node integrations/smoke.mjs
```

约 5 秒后，可以看到一条从 Teams 经 Kibana 到 Outlook 的完整轨迹。点击右侧的日志编号，查找样例警告 `SAMPLE_SLOW_LOOKUP`。按 Ctrl+C 停止服务。

![只读监控显示多条样例轨迹，包含额外注册的项目构建工具](docs/pilot-live.png)

## 接入自己的工具

[注册表](integrations/registry.json)声明可识别的工具和操作。[采集器模板](integrations/collector.example.mjs)将运行状态发给本机服务。工作台只负责展示，登录、抓取、去重、审批、发信和部署由外部脚本负责。示例名称不表示已经连接对应服务。

| 事件 | 发送时机 | 展示位置 |
| --- | --- | --- |
| `poll` | 一轮采集结束，包括零结果 | 设置中的心跳和计数 |
| `step` | 任务开始、切换工具、等待或结束 | 工作网络、队列与执行轨迹 |
| `log` | 需要单独记录警告或错误 | 诊断日志，可按 `traceId` 关联任务 |

仅在可信的单用户设备上运行。请勿转发服务端口。使用随机标识符和预定义状态码，避免发送正文、账号、令牌及其他敏感数据。任务保存在内存中，服务重启后会清空。轮转日志保存在 `~/.carton-bot/logs/`，可在「设置」中筛选和清理。

![查看采集器健康状态和关联日志](docs/pilot-settings.png)

## 离线运行包

运行包已经包含编译好的页面，解压后可直接打开 `dist/demo.html`。要接入脚本，在解压目录按「跑通第一条轨迹」操作，只需要 Node.js 24。包内包含接入示例、工具模板、文档和监控测试。

```sh
node --test tests/monitor.test.mjs
node scripts/load-test.mjs
```

<!-- source guide -->

## 源码开发

| 命令 | 用途 |
| --- | --- |
| `npm run dev` | 启动浏览器模拟器的开发服务器 |
| `npm run build:web` | 类型检查，生成内嵌脚本和样式的两个 HTML 页面 |
| `npm run pilot` | 使用最近一次构建启动只读服务 |
| `npm test` | 运行模拟器与本机监控测试，需要先构建网页 |
| `npm run test:ui` | 用已安装的 Chrome 进行界面回归测试 |
| `npm run test:load` | 在临时目录模拟高频轮询与本机 HTTP 上报 |
| `npm run package:pilot` | 重新构建和测试，生成 `release/CartonBot-pilot.zip` 及 SHA-256 校验文件 |

打包使用 Windows 的 `tar.exe` 或其他系统的 `zip`。已有同名文件时，执行 `node scripts/pilot.mjs CartonBot-next` 可为当前构建指定新文件名。打包时校验原始示例注册表，个性化配置请使用 `CARTON_REGISTRY`。

`src/` 包含 React 界面、模拟器和工作网络，`local/` 是 Node.js 事件服务，`integrations/` 提供接入样例。可选的 Electron 模拟器位于 `desktop/`。使用 `--ignore-scripts` 安装后，桌面开发需要额外执行 `node node_modules/electron/install.js` 下载运行时，再执行 `npm start`。
