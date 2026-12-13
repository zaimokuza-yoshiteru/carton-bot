import { useRef, useState, type CSSProperties } from 'react'
import { Check, ChevronDown, Download, FolderOpen, Upload, Plus, RotateCcw, Trash2, X } from 'lucide-react'
import { CrewSprite } from './Crew'
import {
  buildWorkspace,
  defaultGroups,
  defaults,
  fixedTools,
  presets,
  type Group,
  type Kit,
  type Role
} from './core/catalog'
import { Modal } from './panels'
import { templateEnabled } from './monitor'

const motifs = ['信使', '星光', '探书', '耳机', '雷达', '云朵', '时钟', '纸飞机', '清单', '磁盘']
const newKit = (): Kit => ({ id: crypto.randomUUID(), name: '', tools: [] })

type Props = {
  groups: Group[]
  initial?: Role
  commit: (result: ReturnType<typeof buildWorkspace>) => void
  close: () => void
}

export default function GroupStudio({ groups, initial, commit, close }: Props) {
  const [draft, setDraft] = useState(() => structuredClone(groups))
  const [target, setTarget] = useState(
    initial ?? groups.find((group) => group.kits.length)?.id ?? groups[0].id
  )
  const [message, setMessage] = useState('')
  const [question, setQuestion] = useState<{ text: string; action: () => void }>()
  const [expanded, setExpanded] = useState(0)
  const input = useRef<HTMLInputElement>(null)
  const pane = useRef<HTMLDivElement>(null)
  const item = draft.find((group) => group.id === target)!
  const dirty = JSON.stringify(groups) !== JSON.stringify(draft)
  const builtin = Object.hasOwn(defaults, item.id)
  function edit(change: (group: Group) => void) {
    const next = structuredClone(item)
    change(next)
    setDraft(draft.map((group) => (group.id === target ? next : group)))
    setMessage('')
    setQuestion(undefined)
  }
  function select(id: Role) {
    setMessage('')
    setQuestion(undefined)
    setExpanded(0)
    setTarget(id)
    if (pane.current) pane.current.scrollTop = 0
  }
  function addGroup() {
    const group: Group = {
      id: `custom_${crypto.randomUUID()}`,
      title: '',
      slot: draft.length % presets.length,
      kits: [newKit()]
    }
    setDraft([...draft, group])
    select(group.id)
    requestAnimationFrame(() => {
      pane.current?.querySelector('input')?.focus()
      document.querySelector('.group-list [aria-pressed=true]')?.scrollIntoView({ block: 'nearest' })
    })
  }
  function addKit() {
    edit((group) => group.kits.push(newKit()))
    setExpanded(item.kits.length)
    requestAnimationFrame(() =>
      pane.current?.querySelector<HTMLInputElement>('.kit:last-child .kit-name')?.focus()
    )
  }
  function exportGroups() {
    try {
      const snapshot = buildWorkspace(draft)
      const file = new Blob([JSON.stringify({ version: 1, groups: snapshot.groups }, null, 2)], {
        type: 'application/json'
      })
      const link = document.createElement('a')
      link.href = URL.createObjectURL(file)
      link.download = 'carton-groups.json'
      link.click()
      setTimeout(() => URL.revokeObjectURL(link.href), 1500)
      setMessage('')
    } catch (error) {
      setMessage(error instanceof Error ? error.message : '请先完成配置')
    }
  }
  async function importGroups(file?: File) {
    if (!file) return
    try {
      const data = JSON.parse(await file.text())
      if (data.version !== 1 || !Array.isArray(data.groups)) throw Error('请使用 Carton Bot 导出的分组文件')
      const result = buildWorkspace(data.groups)
      setQuestion({
        text: '将 ' + result.groups.length + ' 个分组载入草稿？保存配置后生效。',
        action: () => {
          setDraft(result.groups)
          select(result.groups[0].id)
        }
      })
    } catch (error) {
      setMessage(
        error instanceof Error && !(error instanceof SyntaxError || error instanceof TypeError)
          ? error.message
          : '分组文件内容不完整或格式不正确'
      )
    }
  }
  function finish() {
    try {
      for (const group of draft) {
        if (
          !group.title.trim() ||
          group.kits.some((kit) => !kit.name.trim() || kit.tools.some((tool) => !tool.name.trim()))
        ) {
          select(group.id)
          setExpanded(
            Math.max(
              0,
              group.kits.findIndex((kit) => !kit.name.trim() || kit.tools.some((tool) => !tool.name.trim()))
            )
          )
          setMessage('请填写空白名称，或移除未使用的行')
          requestAnimationFrame(() => pane.current?.querySelector<HTMLInputElement>('input:invalid')?.focus())
          return
        }
      }
      commit(buildWorkspace(draft))
    } catch (error) {
      setMessage(error instanceof Error ? error.message : '请检查分组配置')
    }
  }
  function resetGroup() {
    if (builtin) {
      const original = defaultGroups().find((group) => group.id === item.id)!
      edit((group) => Object.assign(group, original))
      setExpanded(0)
    } else {
      setDraft(draft.filter((group) => group.id !== target))
      select(draft[0].id)
    }
  }
  const leave = () =>
    question
      ? setQuestion(undefined)
      : dirty
        ? setQuestion({ text: '放弃本次未保存的更改？', action: close })
        : close()
  return (
    <Modal title="分组配置" wide close={leave}>
      <div className="config-files" inert={!!question}>
        <input
          type="file"
          hidden
          ref={input}
          aria-label="分组文件"
          accept=".json,application/json"
          onChange={(event) => {
            importGroups(event.target.files?.[0])
            event.target.value = ''
          }}
        />
        <button title="从 JSON 载入配置草稿" onClick={() => input.current?.click()}>
          <Upload />
          导入
        </button>
        <button title="将当前分组导出为 JSON" onClick={exportGroups}>
          <Download />
          导出
        </button>
      </div>
      <div
        className="studio"
        inert={!!question}
        style={{ '--role': presets[item.slot].tone } as CSSProperties}
      >
        <div className="group-rail">
          {templateEnabled && (
            <button className="add-group" onClick={addGroup}>
              <Plus />
              新建分组
            </button>
          )}
          <div className="group-list">
            {draft.map((group) => (
              <button key={group.id} aria-pressed={target === group.id} onClick={() => select(group.id)}>
                <CrewSprite size={34} slot={group.slot} />
                <span>{group.title || '未命名分组'}</span>
                <small>{group.kits.reduce((sum, kit) => sum + kit.tools.length, 0)}</small>
              </button>
            ))}
          </div>
        </div>
        <div className="group-pane" ref={pane} key={target}>
          <div className="profile-head">
            <div className="portrait">
              <CrewSprite slot={item.slot} size={86} />
            </div>
            <label>
              分组名称
              <input
                aria-label="分组名称"
                required
                maxLength={24}
                placeholder="例如，应用运维"
                value={item.title}
                onChange={(event) => edit((group) => (group.title = event.target.value))}
              />
            </label>
            <button
              className="studio-reset"
              onClick={() =>
                setQuestion({
                  text: builtin ? '恢复该分组的初始工具和形象？' : '移除这个分组和所有下属工具？',
                  action: resetGroup
                })
              }
            >
              {builtin ? <RotateCcw /> : <Trash2 />}
              {builtin ? '恢复默认' : '移除分组'}
            </button>
          </div>
          <div className="portrait-heading">
            分组形象<small>形象和路线颜色同步更新</small>
          </div>
          <div className="portrait-list">
            {presets.map((preset, slot) => (
              <button
                key={slot}
                title={motifs[slot]}
                aria-label={motifs[slot]}
                aria-pressed={item.slot === slot}
                style={{ '--swatch': preset.tone } as CSSProperties}
                onClick={() => edit((group) => (group.slot = slot))}
              >
                <CrewSprite slot={slot} size={44} />
                {item.slot === slot && <Check />}
              </button>
            ))}
          </div>
          <div className="row kit-heading">
            <h3>
              工具包<span>{item.kits.length}</span>
            </h3>
            <button onClick={addKit}>
              <Plus />
              添加工具包
            </button>
          </div>
          <div className="kits">
            {item.kits.map((kit, index) => {
              const pinned = kit.tools.some((tool) => fixedTools.has(tool.id))
              const changeKit = (change: (current: Kit) => void) => edit((group) => change(group.kits[index]))
              return (
                <section className="kit" key={kit.id}>
                  <div className="kit-top">
                    <button
                      className="square"
                      aria-expanded={expanded === index}
                      aria-label={'展开或收起工具包 ' + (index + 1)}
                      onClick={() => setExpanded(expanded === index ? -1 : index)}
                    >
                      <ChevronDown />
                    </button>
                    <FolderOpen />
                    <input
                      className="kit-name"
                      aria-label={'工具包名称 ' + (index + 1)}
                      value={kit.name}
                      placeholder="填写工具包名称"
                      maxLength={56}
                      required
                      onFocus={() => setExpanded(index)}
                      onChange={(event) => changeKit((current) => (current.name = event.target.value))}
                    />
                    <small>{kit.tools.length} 项</small>
                    <button
                      className="square"
                      disabled={pinned}
                      title={pinned ? '请先移走已绑定操作的工具' : '移除工具包'}
                      aria-label={'移除工具包 ' + (index + 1)}
                      onClick={() => {
                        const action = () => {
                          edit((group) => group.kits.splice(index, 1))
                          setExpanded(0)
                        }
                        if (kit.tools.length)
                          setQuestion({
                            text: '移除该工具包及其中 ' + kit.tools.length + ' 个工具？',
                            action
                          })
                        else action()
                      }}
                    >
                      <Trash2 />
                    </button>
                  </div>
                  {expanded === index && (
                    <div className="kit-tools">
                      {kit.tools.map((tool, position) => {
                        const immutable = fixedTools.has(tool.id)
                        return (
                          <div className="kit-entry" key={tool.id}>
                            <input
                              aria-label={'工具名称 ' + (position + 1)}
                              placeholder="工具名称"
                              value={tool.name}
                              maxLength={36}
                              required
                              onChange={(event) =>
                                changeKit((current) => (current.tools[position].name = event.target.value))
                              }
                            />
                            <input
                              aria-label={'工具说明 ' + (position + 1)}
                              placeholder="用途说明（选填）"
                              value={tool.description}
                              maxLength={200}
                              onChange={(event) =>
                                changeKit(
                                  (current) => (current.tools[position].description = event.target.value)
                                )
                              }
                            />
                            <select
                              title="移动到其他工具包"
                              aria-label={'所属工具包 ' + (position + 1)}
                              value={kit.id}
                              onChange={(event) =>
                                edit((group) => {
                                  const destination = group.kits.find(
                                    (other) => other.id === event.target.value
                                  )!
                                  destination.tools.push(...group.kits[index].tools.splice(position, 1))
                                })
                              }
                            >
                              {item.kits.map((other) => (
                                <option key={other.id} value={other.id}>
                                  {other.name || '新工具包'}
                                </option>
                              ))}
                            </select>
                            <button
                              className="square"
                              aria-label={'移除工具 ' + (position + 1)}
                              disabled={immutable}
                              title={immutable ? '此工具已绑定操作，允许改名和移动' : '移除工具'}
                              onClick={() => changeKit((current) => current.tools.splice(position, 1))}
                            >
                              <X />
                            </button>
                          </div>
                        )
                      })}
                      {templateEnabled && (
                        <button
                          className="add-tool"
                          onClick={() => {
                            changeKit((current) =>
                              current.tools.push({
                                id: 'local_' + crypto.randomUUID(),
                                name: '',
                                description: ''
                              })
                            )
                            requestAnimationFrame(() =>
                              pane.current
                                ?.querySelector<HTMLInputElement>('.kit-entry:last-of-type input')
                                ?.focus()
                            )
                          }}
                        >
                          <Plus />
                          添加工具
                        </button>
                      )}
                    </div>
                  )}
                </section>
              )
            })}
          </div>
        </div>
      </div>
      <div className="studio-footer">
        {question ? (
          <>
            <strong>{question.text}</strong>
            <button onClick={() => setQuestion(undefined)}>取消</button>
            <button
              className="danger"
              onClick={() => {
                setQuestion(undefined)
                question.action()
              }}
            >
              确定
            </button>
          </>
        ) : (
          <>
            {message ? (
              <strong role="alert">{message}</strong>
            ) : (
              <small>
                配置保存在此浏览器。
                {templateEnabled ? '新增工具默认标记为预留。' : '请在注册表或执行器中新增工具，重启后生效。'}
              </small>
            )}
            <button onClick={leave}>取消</button>
            <button className="primary" onClick={finish} disabled={!dirty}>
              <Check />
              保存配置
            </button>
          </>
        )}
      </div>
    </Modal>
  )
}
