# 桌面端托管执行器

默认启动桌面端时，Carton Bot 在本机运行工作台和内置执行器。需要随桌面端启动独立的常驻采集器时，先按[接入指南](integration.md)注册它的来源和操作，再配置托管。只在信任脚本及其依赖时开启，子进程拥有当前登录用户的权限。

## 配置和启动

在当前用户主目录的 `.carton-bot/agents.json` 中填写配置。下例用于 Windows，请换成实际路径，用 `node -p "process.execPath"` 可查到本机 Node 路径。

```json
{
  "v": 1,
  "agents": [
    {
      "id": "build_feed",
      "command": "C:\\Program Files\\nodejs\\node.exe",
      "args": ["C:\\carton-tools\\build-feed.js"],
      "cwd": "C:\\carton-tools"
    }
  ]
}
```

- `id` 用于筛选诊断日志，建议与来源 ID 一致。每项唯一，以小写字母开头，仅含小写字母、数字、下划线和连字符，最长 48 位，保留 `system`。
- `command` 是可执行文件绝对路径。每个参数单列在 `args` 数组中，不解析 shell 表达式。省略 `cwd` 时工作目录为可执行文件所在目录。不要在参数中写密码、令牌或对话地址。
- 最多托管 16 个进程。配置必须是普通文件，大小不超过 64 KiB。macOS 和 Linux 下文件归本人所有，设置 `chmod 600 ~/.carton-bot/agents.json`。Windows 请用文件属性检查访问权限，确保仅受信任的账户可以修改配置和程序。

从源码构建后运行 `npm run desktop -- --agents`。Windows 免安装版在 PowerShell 中运行 `& ".\Carton Bot.exe" --agents`。配置变更需退出应用后重新启动。省略 `--agents`、使用 `--simulator` 或使用 Node 网页服务时，均不会启动这些进程。

## 运行和排障

子进程收到本机监控地址 `CARTON_URL` 和必要的系统环境变量，不继承模型密钥。可用[上报客户端](../integrations/client.ts)读取个人目录的上报令牌。外部执行器负责自己的权限和确认逻辑，托管仅管理进程生命周期。

在「设置」按执行器 ID 筛选诊断日志。启动成功记为 `AGENT_STARTED`，意外退出后记为 `AGENT_RESTARTING`，依次等待 5、10、20、40、80 秒。连续 6 次快速退出记为 `AGENT_DISABLED`，检查路径和程序后重启应用。正常运行超过 60 秒会重置失败计数。托管不保存标准输出或错误正文。

退出桌面端时，macOS 和 Linux 会给进程组发送 SIGTERM，最多等 2 秒再强制结束。Windows 通过 `taskkill /T /F` 结束仍在运行的进程树。执行器应自行关闭浏览器、保存进度并避免派生脱离托管的后台进程。桌面端崩溃或 Windows 父进程提前退出时，不保证能回收孤立进程。
