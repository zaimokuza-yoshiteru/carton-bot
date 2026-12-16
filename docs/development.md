# 从源码开发和验证

## 获取和更新源码

首次使用时，克隆 [Carton Bot](https://github.com/zaimokuza-yoshiteru/carton-bot)，进入项目目录，再按 [README](../README.md) 安装依赖。已有工作副本时先运行 `git status --short --branch`，确认当前是 `main`、本地修改已妥善保存，再更新。

```sh
git pull --ff-only origin main
git rev-parse HEAD
npm ci --ignore-scripts
npm test
```

用提交号核对 [GitHub Actions](https://github.com/zaimokuza-yoshiteru/carton-bot/actions) 中的结果。若分支已经分叉，先比较两端的提交，保留自己的工作。依赖安装和浏览器测试需要 Node.js 24、npm 和 Google Chrome。桌面开发还需要项目锁定的 Electron 运行时。

## 按改动选择入口

| 要改的行为     | 先看                                                                                                 | 重点验证                                                                     |
| -------------- | ---------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| 工作网络和轨迹 | [界面状态](../src/main.tsx)、[步骤回放](../src/core/playback.ts)、[多选轨迹](../src/Traces.tsx)      | 同一工具上选择两条任务、取消、进入和退出历史回放。核对展示顺序和实际事件序号 |
| 对话和能力选择 | [规划器](../workspace/planner.ts)、[对话宿主](../workspace/assistant.ts)                             | [模型回归表](model.md)、直接命令、未知能力和取消                             |
| 新增工具       | [内置工具](../workspace/tools.ts)、[执行器 SDK](../executor/README.md)、[注册入口](../team/index.ts) | 声明参数和权限。先用虚构数据检查成功、拒绝、超时和恢复路径                   |
| 上报与诊断     | [事件协议](events.md)、[监控实现](../local/monitor.ts)、[日志实现](../local/journal.ts)              | 去重、容量、字段白名单和日志轮转                                             |
| 桌面生命周期   | [桌面入口](../desktop/main.ts)、[托管说明](desktop-agents.md)                                        | 模拟模式、正常退出、异常重启和子进程清理                                     |

### 哪部分可以替换

- 在 `team/index.ts` 组合自己审核过的插件。普通宿主按需加载这个入口。`workspace/settings.ts` 负责用户配置和插件类型，`workspace/team.ts` 保留已有导入路径。不要在模块被导入时登录、创建计时器或发请求。
- [演练目录](../examples/index.ts)仅装配内置只读工具。[查询演练](../examples/inquiries.ts)共享检查步骤，渠道只决定如何定位输入和组织输出。[发布模板](../examples/automation-release.ts)可以按需替换，注册前不执行。不要在调度器里判断工具名，也不要把审核过的样例标识当成用户授权。宿主会忽略插件自行声明的 `demo` 和 `guide`。
- [自动化服务](../workspace/automation.ts)负责触发、防重和恢复。[执行器](../executor/index.ts)负责决定能否执行。替换流程前保留原事件映射与去重记录，更改行为时递增 `version`。先用相同输入跑两版只读测试并核实未完成任务。采用[代码默认值](automation.md#注册自己的任务)的规则会在重启时跟随变更，个人启用的计划遇到目标变更会暂停待核对。不要让两版同时交付。
- [模拟器](../src/simulator/connectors.ts)的展示配置和静态流程与已注册能力分开。网页只根据宿主目录和状态显示工作网络。[布局](../src/network/layout.ts)与缩放、选择交互分开，[导航](../src/shell/Navigation.tsx)和[任务轨道](../src/shell/Feed.tsx)各自维护。自动化的[读取和提交](../src/automation/useAutomation.ts)、[规则选择](../src/automation/RulePicker.tsx)、[触发表单](../src/automation/TriggerForm.tsx)与[运行详情](../src/automation/RunDetails.tsx)分开验证。

### 一条请求经过哪些模块

在对话里输入 `/workspace_check`。规划器根据能力目录解析流程名，执行器校验参数并按顺序调用 `source_status` 和 `recent_failures`。监控服务接收同一 `traceId` 的步骤，工作台将它们显示为一条轨迹。即使查询找到了告警，这次查询本身仍可能执行成功。

需要给脚本显示进度时，按[接入指南](integration.md)注册并上报事件即可。需要对话实际执行工具时，在宿主里注册工具并赋予所需权限。执行器会生成对应的展示清单，避免在个人注册表里重复声明。

## 验证清单

| 命令                                                | 作用                                                                                     |
| --------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| `npm run demo`                                      | 独立演练，按[四条演练](examples.md)检查成功、受阻、等待和慢查询                          |
| `npm run dev`                                       | 启动界面开发服务器，使用模拟数据                                                         |
| `npm run check`                                     | 检查界面类型并编译服务、桌面端、脚本和测试                                               |
| `npm test`                                          | 完整构建后运行 Node 测试，覆盖协议、模拟器、模型适配器、执行器与桌面托管                 |
| `npm run test:ui`                                   | 在构建后用 Chrome 检查对话、确认、主题、多选、日志、窄窗口、计划升级、独立演练和事件重投 |
| `npm run test:load`                                 | 在构建后用临时目录测试轮询和批量事件，参见[容量说明](limits.md)                          |
| `npm run check:workspace`                           | 预检完整工作台的注册表、工具和设置，见[源码共享](source.md)                              |
| `node build/scripts/desktop-smoke.js`               | 安装 Electron 并构建后验证模拟器与团队模型的桌面入口                                     |
| `npm run check:tools -- integrations/registry.json` | 校验公开注册表示例                                                                       |
| `npm run format:check`                              | 检查格式，必要时用 Prettier 格式化本次改动的文件                                         |

### 检查界面的交互状态

公共规则见 [interactions.css](../src/interactions.css)，输入、下拉和搜索框见 [controls.css](../src/controls.css)，弹窗的焦点管理见 [focus.ts](../src/focus.ts)。

- 先用鼠标选中一项，再移入、按下和移开。选中、危险操作和开关的颜色应保持可辨。按钮用 `background-color` 设置底色，公共规则用 `background-image` 叠加反馈。检查 `disabled` 和 `aria-disabled` 两种状态。后者仍需在事件处理函数里阻止执行。
- 用 Tab 和 Shift+Tab 依次检查按钮、折叠标题、搜索框和滚动区域。每次只显示一处清晰的焦点标记，贴边控件使用内侧轮廓。工作网络的焦点描边随形状显示，缩放时保持线宽。切换中英文、浅深色及系统高对比度后复测。
- 主导航入口统一切换页面，用 `aria-current="page"` 标记当前项。检查 Tab 提示与下划线之间留有空隙，按 Enter 或空格切页后焦点到达新页面的标题或主区域。[列表页与报表](../src/shell/ActivityPage.tsx)共享标题、辅助说明和页面操作区。详情和编辑使用局部弹层。
- 设置包含通用与诊断、采集规则、工具管理、用量。只在授权工作台展示采集规则。用[采集演练](../scripts/collection-smoke.ts)验证取消编辑、群组筛选、并发冲突、停用与流程跳转。工作台没有直接访问消息服务的权限，读取前筛选由接入方负责。
- 从「任务历史」用 Enter 打开详情，切换关联事件，再按 Esc 返回列表。阅读标题可以使用 `tabIndex={-1}` 和 `data-focus-anchor` 接收程序焦点。可操作元素保留 `:focus-visible`。关闭弹层后，键盘应能从刚才的按钮继续操作。内联确认优先聚焦取消按钮。
- 构建后运行 `npm run test:ui`。浏览器回归按实际计算样式和焦点位置断言，入口包括[交互状态](../scripts/interaction-smoke.ts)、[网络](../scripts/network-smoke.ts)、[对话](../scripts/chat-smoke.ts)和[历史详情](../scripts/records-smoke.ts)。

### Windows 持续集成

[Windows 工作流](../.github/workflows/windows.yml) 在 GitHub 托管的 Windows 运行器上使用 Node.js 24，安装锁定依赖，构建项目并运行 Node 与 Chrome 测试。随后安装锁定版本的 Electron，分别在隔离目录打开模拟器和工作台，检查预加载接口、图标解码、主题、设置和插件模型回复。测试使用临时目录和模拟输入，无需配置模型密钥。可在仓库的 Actions 页面选择对应提交查看失败步骤。

自动化测试覆盖的范围以工作流中的命令为准。涉及系统缩放、输入法、任务栏图标或屏幕阅读器的改动，还应记录实际设备上的检查结果。参考 [GitHub 托管运行器](https://docs.github.com/en/actions/reference/runners/github-hosted-runners) 和 [Node.js 工作流](https://docs.github.com/en/actions/tutorials/build-and-test-code/nodejs)。

## 与编码助手协作

把长期约定放在根目录的 [AGENTS.md](../AGENTS.md)。一次性需求写清楚用户能观察到的效果、相关文件、不能破坏的行为以及完成标准。下面是可直接复用的任务示例。

> 在设置页排查新日志到达时列表跳动的问题。检查 `src/Diagnostics.tsx` 和 `scripts/ui-smoke.ts`。保持现有事件格式和清理确认步骤。用 250 条模拟记录滚动到底部，再追加一条警告。验收时旧记录保持原位，点击「回到最新」后能看到新警告。补充回归测试并报告结果。

涉及多个模块时先列出复现路径和修改顺序，改动后用同一个样例复测。代码审查看行为差异、权限变化和遗漏的失败路径。参考 [Codex 最佳实践](https://learn.chatgpt.com/guides/best-practices) 和 [AGENTS.md 说明](https://learn.chatgpt.com/docs/agent-configuration/agents-md)。

## 哪些内容可以提交

| 位置                                                    | 内容                                                                                |
| ------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| `README.md`、`docs/`、`AGENTS.md`、`executor/README.md` | 可复现的通用说明、虚构示例、测试生成的截图和开发约定                                |
| 用户主目录的 `.carton-bot/`                             | 个人注册表、进程配置、令牌、诊断和审计数据。与源码分开维护                          |
| 仓库外的个人笔记目录                                    | 环境配置、排障记录和真实截图。临时草稿也可放在 Git 忽略的 `.local/` 或 `*.local.md` |

提交前运行 `git diff --cached --stat`、`git diff --cached --check` 和 `git diff --cached`，另行打开本次变更的图片检查内容。不要将真实主机名、个人路径、标识、访问链接或模型密钥放进样例和截图。公开文档只能引用随源码提供的文件或公开可访问的资料。

涉及界面文字时，用模拟数据重新生成相关截图。构建后在 macOS 或 Linux 运行 `CARTON_CAPTURE=1 CARTON_CAPTURE_CHAT=1 npm run test:ui`。在 PowerShell 中，先把 `$env:CARTON_CAPTURE` 与 `$env:CARTON_CAPTURE_CHAT` 设为 `'1'`，再执行 `npm run test:ui`。
