# 按群组控制消息采集

如果只希望运维群的消息触发「Teams 恢复确认」，在工作台选中运维群，并让采集器在读取消息前查询这条流程的允许列表。工作台负责保存选择和复核事件。实际读取哪些消息由采集器控制。

## 在工作台选择群组

1. 运行 `npm run demo`，用终端显示的本次对话入口打开「设置 → 采集规则」。找到「Teams 恢复确认」，核对来源 `demo_teams` 和事件码 `MESSAGE_SEEN`。
2. 点击「编辑群组」，只选「运维群」并保存。首次使用时没有选中任何群。清空选择并保存即可让这条规则不再接收任何群的事件。
3. 点击「查看流程」进入「自动化」，确认触发方式为「事件触发」。从这里也可点击「管理采集规则」返回。改变群组不会重新启用已停用的流程。

| 当前选择             | 采集端获取的允许列表 | 对新事件的处理             |
| -------------------- | -------------------- | -------------------------- |
| 事件触发，未选群     | `[]`                 | 跳过全部群组               |
| 事件触发，只选运维群 | `["ops"]`            | 读取运维群，拒绝设计群事件 |
| 事件触发，两个群都选 | `["ops", "design"]`  | 两个群都可触发此流程       |
| 停用事件触发         | `[]`                 | 保留个人选择，停止接收     |

独立演练使用虚构的会话和只读工具（`examples/inquiries.ts`），不登录 Teams。点击「运行示例」仍能手动验证五步流程。群组限制只应用于新提交的事件，手动运行、定时任务和已接收的任务不受影响。

![虚构演练中只允许运维群触发 Teams 恢复确认](collection.png)

## 注册一个只读流程

以下示例在普通工作台使用内置的 `workspace_check`。把规则加入团队入口 `team/index.ts`的 `automations` 数组，保留原有工具和权限。独立演练会跳过团队入口。

```ts
import type { WorkspacePlugin } from '../workspace/team'

export const team: WorkspacePlugin = {
  levels: ['read'],
  automations: [
    {
      id: 'chat_check',
      type: 'flow',
      name: 'workspace_check',
      title: { zh: '群内巡检请求', en: 'Group check request' },
      description: { zh: '检查本机接入和最近异常。', en: 'Check sources and recent errors.' },
      event: { source: 'chat_feed', code: 'CHECK_REQUESTED' },
      eventOnly: true,
      defaultSchedule: { kind: 'event' },
      collection: {
        groups: [
          { id: 'ops', title: { zh: '运维群', en: 'Operations' } },
          { id: 'design', title: { zh: '设计群', en: 'Design' } }
        ]
      }
    }
  ]
}
```

运行 `npm run check:workspace` 预检，再执行 `npm run build` 和 `npm run pilot`。通过授权入口为「群内巡检请求」选择群组。`eventOnly: true` 将这条规则限制为事件触发或停用。已有个人触发设置仍按[自动化约定](automation.md#设置触发方式)生效。

- 每条规则通过唯一的 `source` 和 `code` 组合接收事件。同一来源要驱动另一条流程时，为它分配另一个事件码，例如 `SUMMARY_REQUESTED`，独立配置群组。
- `collection` 需要同时声明 `event`。每条规则可登记 1 至 64 个不同的群别名。`id` 以小写字母开头，其余允许小写字母、数字、下划线和连字符，总长至多 48 位。`title.zh` 和 `title.en` 都是必填的单行展示名称，各至多 80 字符，不能包含链接或凭据。
- 使用稳定的代称。将别名与实际群标识的映射、访问凭据、正文和回复位置留在本机适配器。收到消息时，采集器要根据服务返回的群身份核对来源，不能使用正文自报的群名。

## 读取消息前先筛选

采集程序每轮先调用 [`groups(code)`](../integrations/trigger.ts)。只为返回的群查询本轮新消息，并在提交时带上同一个别名。下面用一条模拟请求代替每个群的读取结果。第一次只勾选运维群，调用 `poll()` 时应只收到一条回执。连续调用两次，第二次回执的 `traceId` 相同，`duplicate` 为 `true`。

```ts
import { createTrigger } from '../integrations/trigger'

const trigger = createTrigger('chat_feed')
const code = 'CHECK_REQUESTED'
const sample = new Map([
  ['ops', 'sample_17'],
  ['design', 'sample_23']
])

export async function poll() {
  for (const group of await trigger.groups(code)) {
    const eventId = sample.get(group)
    if (!eventId) continue
    const receipt = await trigger.send(code, eventId, group)
    console.log(receipt.traceId, receipt.duplicate)
  }
}
```

实际接入时，把 `sample.get(group)` 换成按群和游标读取一页请求的函数。为每条原始消息持久分配一个随机事件 ID。同一来源和事件码下，所有群共用防重范围，重试保留原 ID。保存回执后再推进对应群的游标。建议首次启用从当前时刻开始。

如果来源只能推送整批消息，尽量在来源侧限制订阅。收到后先匹配群标识，跳过未选消息的解析、存储和投递。工作台无法撤回采集程序已经读取的内容。没有声明 `collection` 的旧流程继续使用两参数 `send(code, eventId)`。

## 变更与排查

- 查询失败时停止本轮读取，不要回退到所有群或缓存的旧列表。返回空列表时，核对授权、当前计划和群组选择。
- 如果在另一个窗口调整过选项，保存时可能提示规则已经改变。点击「重新读取」，核对最新选择后再编辑。
- [触发接口](automation.md#按群组筛选)在接收时再次检查，重投同一事件也会复核。出现 `GROUP_NOT_ALLOWED` 或 `TRIGGER_DISABLED` 时停止该群投递，重新查询。不要删除群别名或更换事件 ID 后重试。
- 个人选择保存在本机。删除群别名后再添加，需要重新勾选。调整展示名称、顺序或默认时间不会扩大范围。不要将旧别名改绑到另一个群。
- 临时暂停时请清空勾选或停用事件触发。删除整个 `collection` 声明会让规则恢复普通事件协议，允许已启用的流程接收不带群组的请求。
- 变更执行目标、版本、来源或事件码后，重启服务会清空这条规则的允许列表。启动时规则、目标或执行权限不可用也会清空对应选择，恢复后需要重新勾选。
- 所有获准读取触发令牌的采集程序都应可信。别名用于筛选，不能证明发送者的身份。群组选择不会授予工具权限或替代操作审批。监控只上报[固定事件字段](events.md#触发与诊断)，不写入群组或正文。
