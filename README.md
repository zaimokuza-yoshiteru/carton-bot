# Carton Bot

Carton Bot 是一个用 TypeScript 编写的本机任务工作台。你可以在对话里发起巡检，沿着工作网络跟踪每一步，再用同一个 `traceId` 查看日志。默认提供只读指令，无需模型或 API 密钥。

启动和刷新后先进入「工作台」。界面默认中文，点击右上角的语言按钮可切换到英文，当前浏览器会记住选择。

![AI 对话页、执行轨迹和可用能力](docs/chat-home.png)

_图为「AI 对话」页。连接模型后，输入框下方显示「模型对话」。_

## 第一次运行

准备 Node.js 24 和现代浏览器。在项目根目录打开终端。

<!-- source build -->

**多人使用时**，请分发审核过的源码提交。每人在自己的电脑上运行独立实例，使用自己的登录和[个人设置](docs/source.md)。

工作台的[操作审批](docs/workspace.md#操作审批)默认关闭。授权写入、发送或不可逆操作后，AI 对话和本机指令都可以直接执行这些操作。需要逐次确认时，在「设置」中开启「操作审批」。

```sh
npm ci --ignore-scripts
npm run build
```

上面的安装方式跳过了 Electron 下载。首次开发桌面端时，先运行 `node node_modules/electron/install.js`，再运行 `npm run desktop`。

<!-- end build -->

```sh
node build/workspace/start.js
```

1. 打开交互式终端打印的**本次对话入口**。链接包含本次启动的授权信息，请勿分享。直接访问 [127.0.0.1:4397](http://127.0.0.1:4397/) 可查看监控。
2. 在顶部选择「AI 对话」，点击「运行工作台巡检」。首次启动时没有采集来源很正常。点「查看日志」检查本轮步骤，或从右侧的执行轨迹返回工作台定位任务。
3. 在「工作台」连续点选任务即可对比轨迹。再次点选可以移除一条，按 Esc 可以清空选择。在[工作网络](docs/workspace.md#阅读工作网络)右上角切换「堆叠」和「全展开」，按工具包浏览或搜索定位。顶部的主题按钮对所有页面生效。
4. 在「设置 → 诊断日志」筛选记录，或切到「接入状态」查看心跳。按 Ctrl+C 停止服务。

**需要示例数据时**，先停止当前服务，运行 `node build/workspace/start.js --template`。在另一个终端执行 `node build/integrations/smoke.js`，然后在对话里点「查看最近失败」。预期能看到示例警告 `SAMPLE_SLOW_LOOKUP`。这组脚本仅向本机上报。

![工作网络全展开，显示示例工具包、执行轨迹和任务轨道](docs/pilot-live.png)

## 选择接入方式

| 目标                               | 从这里开始                                                                    |
| ---------------------------------- | ----------------------------------------------------------------------------- |
| 认识工作网络、回放和分组           | [工作台操作](docs/workspace.md)                                               |
| 收起看板、接收任务结果、查看用量   | [桌宠与桌面提醒](docs/desktop.md) · [上报用量](docs/events.md#按任务上报用量) |
| 让已有脚本显示进度                 | [注册来源和工具](docs/integration.md) · [事件与日志](docs/events.md)          |
| 为同一工具配置多个岗位和中英文名称 | [注册表和 SDK 示例](docs/integration.md#同一工具跨岗位显示)                   |
| 只接收事件                         | 运行 `node build/local/server.js`，与完整工作台共用 4397 端口，二选一         |
| 使用自然语言选择工具               | [模型配置、请求格式与回归用例](docs/model.md)                                 |
| 新增工具和流程                     | [执行器 SDK](executor/README.md) · [桌面进程托管](docs/desktop-agents.md)     |
| 理解数据存储和访问权限             | [运行边界与容量](docs/limits.md)                                              |

默认关闭示例模板。完整工作台会组合团队清单、个人注册表和获授权的执行器定义。个人注册表优先采用 `CARTON_REGISTRY` 指向的文件，未指定时读取 `~/.carton-bot/registry.json`。同一工具的读取和回复可以显示在不同岗位，工作网络按操作定位。工具 ID 保持不变，调用权限由执行器控制。

仅在可信的单用户设备上运行，不要转发端口。对话和任务快照保存在进程内存中。诊断日志和执行器审计位于用户主目录的 `.carton-bot` 下。请勿在对话中输入密码或令牌。

<!-- source guide -->

## 参与开发

[开发与验证](docs/development.md) 说明源码结构、Windows 测试、更新流程和公开提交检查。[AGENTS.md](AGENTS.md) 为编码助手提供项目约定。品牌资源的来源和生成方法见[图标说明](docs/assistant-art.md)。

```sh
npm test
npm run test:ui
npm run format:check
```

`npm test` 会重新构建。浏览器测试使用本机 Google Chrome 和临时数据目录。项目与执行器 SDK 目前均从源码使用，尚未发布到 npm。
