# 业务错误与诊断详情

先运行 `npm run demo`，通过本次对话入口打开工作台。进入「任务历史」，搜索 `DEMO_LOOKUP_TIMEOUT`，点击行末的文件图标。也可以从「设置 → 通用与诊断 → 诊断日志」选择一条错误或警告。演练只读取[虚构数据](../examples/archive.ts)。

## 选择接入方式

| 入口                                              | 负责的内容                         | 对任务的影响               |
| ------------------------------------------------- | ---------------------------------- | -------------------------- |
| `reporter.log('error', code, { traceId, op })`    | 写一条关联日志                     | 保留当前状态               |
| `reporter.step(traceId, seq, op, 'failed', code)` | 外部进程报告失败                   | 结束任务，归档并按设置提醒 |
| `throw new ToolError(code)`                       | 执行器工具报告已登记的业务错误     | 由执行器结束任务并记录审计 |
| `team.errors`                                     | 为各页面和通知提供双语标题与建议   | 不发事件，不执行重试       |
| `team.diagnostics.getDetail`                      | 从下游数据源查询该次事件的脱敏摘要 | 仅在查看时读取             |

固定码以大写英文字母开头，最长 48 个字符，后续允许大写字母、数字和下划线。选择稳定且能区分来源的名称。同一个工作台共用一个错误目录。工具已经由执行器托管时，请勿再为同一任务发送终态步骤。

## 给工具注册错误

在团队入口 `team/index.ts` 将以下定义与已有工具合并，再重新构建。用 `/inspect_index` 在本机运行这条只读示例。

```ts
import { z } from 'zod'
import { defineTool, ToolError } from '../executor'
import type { WorkspacePlugin } from '../workspace/team'

const check = defineTool({
  name: 'inspect_index',
  title: '检查索引',
  description: '模拟等待索引就绪。',
  level: 'read',
  input: z.strictObject({}),
  carton: { tool: 'sample', label: '示例', action: 'check', role: 'observe', stage: 1 },
  handler() {
    throw new ToolError('INDEX_NOT_READY')
  }
})

export const team: WorkspacePlugin = {
  tools: [check],
  levels: ['read'],
  errors: {
    INDEX_NOT_READY: {
      title: { zh: '索引未就绪', en: 'Index not ready' },
      suggestion: { zh: '核对索引更新时间。', en: 'Check the index update time.' },
      retryable: true
    }
  },
  diagnostics: {
    async getDetail({ source, op, code, language, signal }) {
      if (source !== 'executor' || op !== 'sample.check' || code !== 'INDEX_NOT_READY') return
      signal.throwIfAborted()
      return {
        summary: language === 'zh' ? '演练中两次检查均未发现索引。' : 'Neither sample check found the index.'
      }
    }
  }
}
```

工具返回字符串表示正常输出。普通异常、未登记的 `ToolError` 仍由执行器使用固定失败码。框架保留码不可重定义。目录标题每种语言最多 80 字符，建议最多 240 字符。`retryable` 只作为阅读提示，审批、权限和恢复检查照常执行。桌面提醒默认使用业务标题，显式设置的 `noticeLabels` 优先。当前登记的静态说明可由本机监控页读取，不应包含个人信息。

## 查询某一次错误

- 真实适配器应按 `source`、`traceId`、原始 `eventId` 精确查询本机可访问的记录，核对 `code` 与可选的 `op`。工作台先检查该事件确实存在于近期日志、实时轨迹或归档步骤中。仅有日志且日志已轮转时，关联查询会失效。
- 使用桌面工作台或带本次启动授权的入口。普通监控页只能查看固定码、公开标签和统计信息，不能调用补充详情接口。没有任务标识的事件不查询下游。服务端为插件提供 `language` 和 `AbortSignal`，3 秒后中止等待，请将信号传给数据源。
- 返回 `{ summary, suggestion? }`，每项最多 500 字符，使用单行纯文本。没有补充信息时返回 `undefined`。工作台会拒绝多余字段、控制字符和常见的令牌、链接或堆栈格式。**下游必须先脱敏**，不要直接返回请求、响应、聊天记录、堆栈或第三方异常正文。
- 补充说明不会持久化进历史或日志，也不会发给系统通知、桌宠或模型。需要跨重启查看时，应由提供方保存映射。选择「AI 解读」并确认后，服务只从匹配事件中读取固定码、状态或级别、操作名。解读使用独立的空工具目录和空问答历史，并按本次解读记录实际用量。
