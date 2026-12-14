import { useRef, useState, type CSSProperties } from 'react'
import { Check, ChevronDown, Download, FolderOpen, Upload, Plus, RotateCcw, Trash2, X } from 'lucide-react'
import { CrewSprite } from './Crew'
import {
  buildWorkspace,
  validateGroupChanges,
  defaultGroups,
  defaults,
  fixedTools,
  presets,
  toolsFor,
  translateGroups,
  type Group,
  type Kit,
  type Role
} from './core/catalog'
import { Modal } from './panels'
import { usePromptFocus } from './focus'
import { templateEnabled } from './monitor'
import { locale, messages } from './i18n'
import zh from './locales/zh/network'
import en from './locales/en/network'

const t = messages(zh, en)

const motifs = [
  'motifMessenger',
  'motifStar',
  'motifBook',
  'motifHeadphones',
  'motifRadar',
  'motifCloud',
  'motifClock',
  'motifPlane',
  'motifChecklist',
  'motifDisk'
] as const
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
  const [question, setQuestion] = useState<{ text: () => string; action: () => void }>()
  const prompt = usePromptFocus(!!question)
  const [expanded, setExpanded] = useState(0)
  const input = useRef<HTMLInputElement>(null)
  const pane = useRef<HTMLDivElement>(null)
  const item = draft.find((group) => group.id === target)!
  const linked = (id: Role) => toolsFor(id).filter((tool) => tool.toolId)
  const owners = new Map(
    draft.flatMap((group) =>
      group.kits.flatMap((kit) => kit.tools.map((tool) => [tool.id, { group, tool }] as const))
    )
  )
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
      const snapshot = validateGroupChanges(draft)
      const groups = translateGroups(snapshot.groups, locale(), 'zh')
      const file = new Blob([JSON.stringify({ version: 1, groups }, null, 2)], {
        type: 'application/json'
      })
      const link = document.createElement('a')
      link.href = URL.createObjectURL(file)
      link.download = 'carton-groups.json'
      link.click()
      setTimeout(() => URL.revokeObjectURL(link.href), 1500)
      setMessage('')
    } catch (error) {
      setMessage(error instanceof Error ? error.message : t('completeConfig'))
    }
  }
  async function importGroups(file?: File) {
    if (!file) return
    try {
      const data = JSON.parse(await file.text())
      if (data.version !== 1 || !Array.isArray(data.groups)) throw Error(t('wrongGroupFile'))
      const result = validateGroupChanges(translateGroups(data.groups, 'zh', locale()))
      setQuestion({
        text: () => t('loadGroupDraft', { count: result.groups.length }),
        action: () => {
          setDraft(result.groups)
          select(result.groups[0].id)
        }
      })
    } catch (error) {
      setMessage(
        error instanceof Error && !(error instanceof SyntaxError || error instanceof TypeError)
          ? error.message
          : t('invalidGroupFile')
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
          setMessage(t('emptyNames'))
          requestAnimationFrame(() => pane.current?.querySelector<HTMLInputElement>('input:invalid')?.focus())
          return
        }
      }
      commit(validateGroupChanges(draft))
    } catch (error) {
      setMessage(error instanceof Error ? error.message : t('checkGroups'))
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
        ? setQuestion({ text: () => t('discardChanges'), action: close })
        : close()
  return (
    <Modal title={t('configureGroups')} wide close={leave}>
      <div className="config-files" inert={!!question}>
        <input
          type="file"
          hidden
          ref={input}
          aria-label={t('groupFile')}
          accept=".json,application/json"
          onChange={(event) => {
            importGroups(event.target.files?.[0])
            event.target.value = ''
          }}
        />
        <button title={t('importDraft')} onClick={() => input.current?.click()}>
          <Upload />
          {t('importGroups')}
        </button>
        <button title={t('exportJSON')} onClick={exportGroups}>
          <Download />
          {t('exportGroups')}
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
              {t('addGroup')}
            </button>
          )}
          <div className="group-list">
            {draft.map((group) => (
              <button key={group.id} aria-pressed={target === group.id} onClick={() => select(group.id)}>
                <CrewSprite size={34} slot={group.slot} />
                <span>{group.title || t('untitledGroup')}</span>
                <small>
                  {group.kits.reduce((sum, kit) => sum + kit.tools.length, linked(group.id).length)}
                </small>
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
              {t('groupName')}
              <input
                aria-label={t('groupName')}
                required
                maxLength={24}
                placeholder={t('groupExample')}
                value={item.title}
                onChange={(event) =>
                  edit((group) => {
                    group.title = event.target.value
                    group.customName = true
                  })
                }
              />
            </label>
            <button
              className="studio-reset"
              onClick={() =>
                setQuestion({
                  text: () => t(builtin ? 'restoreGroupPrompt' : 'removeGroupPrompt'),
                  action: resetGroup
                })
              }
            >
              {builtin ? <RotateCcw /> : <Trash2 />}
              {builtin ? t('restoreGroup') : t('removeGroup')}
            </button>
          </div>
          <div className="portrait-heading">
            {t('groupAvatar')}
            <small>{t('avatarHint')}</small>
          </div>
          <div className="portrait-list">
            {presets.map((preset, slot) => (
              <button
                key={slot}
                title={t(motifs[slot])}
                aria-label={t(motifs[slot])}
                aria-pressed={item.slot === slot}
                style={{ '--swatch': preset.tone } as CSSProperties}
                onClick={() => edit((group) => (group.slot = slot))}
              >
                <CrewSprite slot={slot} size={44} />
                {item.slot === slot && <Check />}
              </button>
            ))}
          </div>
          {linked(target).map((view) => {
            const owner = owners.get(view.toolId!)
            if (!owner) return null
            const { group, tool } = owner
            return (
              <button className="linked-tool" key={view.id} onClick={() => select(group.id)}>
                <strong>{tool.name || view.name}</strong>
                <span>{view.capabilities.map((cap) => cap.name).join(' · ')}</span>
                <small>{t('editInGroup', { group: group.title || t('untitledGroup') })}</small>
              </button>
            )
          })}
          <div className="row kit-heading">
            <h3>
              {t('kits')}
              <span>{item.kits.length}</span>
            </h3>
            <button onClick={addKit}>
              <Plus />
              {t('addKit')}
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
                      aria-label={t('toggleKit', { index: index + 1 })}
                      onClick={() => setExpanded(expanded === index ? -1 : index)}
                    >
                      <ChevronDown />
                    </button>
                    <FolderOpen />
                    <input
                      className="kit-name"
                      aria-label={t('kitName', { index: index + 1 })}
                      value={kit.name}
                      placeholder={t('kitPlaceholder')}
                      maxLength={56}
                      required
                      onFocus={() => setExpanded(index)}
                      onChange={(event) =>
                        changeKit((current) => {
                          current.name = event.target.value
                          current.customName = true
                        })
                      }
                    />
                    <small>
                      {t(kit.tools.length === 1 ? 'oneItem' : 'items', { count: kit.tools.length })}
                    </small>
                    <button
                      className="square"
                      disabled={pinned}
                      title={pinned ? t('moveBoundTools') : t('removeKit')}
                      aria-label={t('removeKitIndex', { index: index + 1 })}
                      onClick={() => {
                        const action = () => {
                          edit((group) => group.kits.splice(index, 1))
                          setExpanded(0)
                        }
                        if (kit.tools.length)
                          setQuestion({
                            text: () =>
                              t(kit.tools.length === 1 ? 'removeKitWithTool' : 'removeKitWithTools', {
                                count: kit.tools.length
                              }),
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
                              aria-label={t('toolName', { index: position + 1 })}
                              placeholder={t('toolPlaceholder')}
                              value={tool.name}
                              maxLength={36}
                              required
                              onChange={(event) =>
                                changeKit((current) => {
                                  current.tools[position].name = event.target.value
                                  current.tools[position].customName = true
                                })
                              }
                            />
                            <input
                              aria-label={t('toolDescription', { index: position + 1 })}
                              placeholder={t('toolDescriptionHint')}
                              value={tool.description}
                              maxLength={200}
                              onChange={(event) =>
                                changeKit((current) => {
                                  current.tools[position].description = event.target.value
                                  current.tools[position].customDescription = true
                                })
                              }
                            />
                            <select
                              title={t('moveToKit')}
                              aria-label={t('toolKit', { index: position + 1 })}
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
                                  {other.name || t('newKit')}
                                </option>
                              ))}
                            </select>
                            <button
                              className="square"
                              aria-label={t('removeToolIndex', { index: position + 1 })}
                              disabled={immutable}
                              title={immutable ? t('boundToolHint') : t('removeTool')}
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
                          {t('addTool')}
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
            <strong>{question.text()}</strong>
            <button ref={prompt.cancel} onClick={() => setQuestion(undefined)}>
              {t('cancel')}
            </button>
            <button
              className="danger"
              onClick={() => {
                setQuestion(undefined)
                question.action()
              }}
            >
              {t('confirm')}
            </button>
          </>
        ) : (
          <>
            {message ? (
              <strong role="alert">{message}</strong>
            ) : (
              <small>{t(templateEnabled ? 'newToolsPlanned' : 'newToolsRegistered')}</small>
            )}
            <button ref={prompt.trigger} onClick={leave}>
              {t('cancel')}
            </button>
            <button className="primary" onClick={finish} disabled={!dirty}>
              <Check />
              {t('saveGroups')}
            </button>
          </>
        )}
      </div>
    </Modal>
  )
}
