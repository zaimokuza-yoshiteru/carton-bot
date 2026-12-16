import { useEffect, useState } from 'react'
import { ArrowUpRight, Check, ListFilter, Pencil, RefreshCw, Search, Users } from 'lucide-react'
import type { AutomationRule, CollectionGroup } from '../core/automation'
import { locale, messages } from '../i18n'
import zh from '../locales/zh/collection'
import en from '../locales/en/collection'
import { Modal } from '../panels'
import { ActivityPage } from '../shell/ActivityPage'
import { useAutomation } from './useAutomation'

const t = messages(zh, en)
type Rule = AutomationRule & Required<Pick<AutomationRule, 'collection' | 'event'>>
function scoped(rule: AutomationRule): rule is Rule {
  return !!rule.event && !!rule.collection
}
function state(rule: Rule) {
  if (rule.schedule.kind !== 'event') return 'inactive'
  return rule.collection.selected.length ? 'enabled' : 'idle'
}
function matches(group: CollectionGroup, term: string) {
  return group.id.includes(term) || group.title[locale()].toLowerCase().includes(term)
}
function same(left: string[], right: string[]) {
  return left.length === right.length && left.every((id) => right.includes(id))
}

export function CollectionSummary({ rule, manage }: { rule: AutomationRule; manage: () => void }) {
  if (!scoped(rule)) return null
  const { groups, selected } = rule.collection
  return (
    <div className="collection-summary activity-line">
      <span>
        <Users size={16} />
        {state(rule) === 'enabled'
          ? t('summary', { count: selected.length, total: groups.length })
          : t(state(rule))}
      </span>
      <button className="soft" onClick={manage}>
        {t('manage')}
        <ArrowUpRight />
      </button>
    </div>
  )
}

type EditProps = {
  rule: Rule
  error?: string
  busy: boolean
  save: (values: string[]) => void
  reload: () => void
  close: () => void
}
function EditGroups({ rule, error, busy, save, reload, close }: EditProps) {
  const { groups, selected } = rule.collection
  const [choice, set] = useState(selected)
  const [query, search] = useState('')
  const term = query.trim().toLowerCase()
  const visible = groups.filter((g) => matches(g, term))
  const changed = !same(choice, selected)
  return (
    <Modal title={t('edit')} close={close}>
      <div className="collection-editor">
        <div>
          <strong title={rule.title[locale()]}>{rule.title[locale()]}</strong>
          <p>{t('editHint')}</p>
        </div>
        {groups.length > 6 && (
          <label className="search">
            <Search />
            <input
              type="search"
              aria-label={t('search')}
              placeholder={t('search')}
              value={query}
              onChange={(e) => search(e.target.value)}
            />
          </label>
        )}
        <div className="row collection-count">
          <span aria-live="polite">{t('selected', { count: choice.length, total: groups.length })}</span>
          {!term && (
            <div>
              <button
                onClick={() => set(groups.map((g) => g.id))}
                disabled={busy || groups.length === choice.length}
              >
                {t('all')}
              </button>
              <button onClick={() => set([])} disabled={busy || !choice.length}>
                {t('clear')}
              </button>
            </div>
          )}
        </div>
        <div className="collection-options">
          {visible.map(({ id, title }) => (
            <label key={id}>
              <input
                type="checkbox"
                disabled={busy}
                checked={choice.includes(id)}
                onChange={(e) =>
                  set(e.target.checked ? [...choice, id] : choice.filter((value) => value !== id))
                }
              />
              <span>{title[locale()]}</span>
              <code>{id}</code>
            </label>
          ))}
          {!visible.length && <p role="status">{t('none')}</p>}
        </div>
        {error ? <p role="alert">{error}</p> : state(rule) === 'inactive' && <p>{t('pausedHint')}</p>}
        <div className="activity-buttons">
          <button className="soft" disabled={busy} onClick={close}>
            {t('cancel')}
          </button>
          {error ? (
            <button className="primary" onClick={reload}>
              {t('reload')}
            </button>
          ) : (
            <button className="primary" disabled={!changed || busy} onClick={() => save(choice)}>
              {t(busy ? 'saving' : 'save')}
            </button>
          )}
        </div>
      </div>
    </Modal>
  )
}

export function CollectionRules({
  selected,
  viewFlow
}: {
  selected: string
  viewFlow: (id: string) => void
}) {
  const { snapshot, offline, writing, change, refresh, issue, clearIssue } = useAutomation()
  const [editing, edit] = useState<Rule>()
  const [query, search] = useState('')
  const [saved, mark] = useState('')
  useEffect(() => {
    if (!saved) return
    const timer = window.setTimeout(() => mark(''), 3000)
    return () => window.clearTimeout(timer)
  }, [saved])
  const rules = (snapshot?.rules ?? []).filter(scoped)
  const term = query.trim().toLowerCase()
  const current = rules.find((rule) => rule.id === editing?.id)
  const stale = editing && (!current || !same(editing.collection.selected, current.collection.selected))
  const visible = rules
    .filter(
      ({ event, title, collection }) =>
        !term ||
        [event.source, event.code, title[locale()]].some((value) => value.toLowerCase().includes(term)) ||
        collection.groups.some((g) => matches(g, term))
    )
    .sort((a, b) => Number(b.id === selected) - Number(a.id === selected))
  function close() {
    if (writing) return
    edit(undefined)
    clearIssue()
  }
  return (
    <ActivityPage
      title={t('title')}
      hint={t('hint')}
      className="collection-page"
      actions={
        <button className="square" aria-label={t('retry')} disabled={writing} onClick={() => void refresh()}>
          <RefreshCw />
        </button>
      }
    >
      {offline && <p role="alert">{t('failed')}</p>}
      {!snapshot && !offline && <p role="status">{t('loading')}</p>}
      {snapshot && !rules.length && (
        <section className="activity-card activity-empty">
          <ListFilter />
          <h2>{t('noFlows')}</h2>
          <p>{t('register')}</p>
        </section>
      )}
      {(rules.length > 1 || rules.some(({ collection }) => collection.groups.length > 8)) && (
        <label className="search">
          <Search />
          <input
            type="search"
            aria-label={t('searchRules')}
            placeholder={t('searchRules')}
            value={query}
            onChange={(e) => search(e.target.value)}
          />
        </label>
      )}
      {!!rules.length && !visible.length && <p role="status">{t('none')}</p>}
      {visible.map((rule) => {
        const { groups, selected: allowed } = rule.collection
        const show = groups.filter((group) => matches(group, term))
        const preview = (term && show.length ? show : groups).toSorted(
          (a, b) => Number(allowed.includes(b.id)) - Number(allowed.includes(a.id))
        )
        const status = state(rule)
        return (
          <section key={rule.id} className="activity-card collection-card" aria-label={rule.title[locale()]}>
            <div className="activity-line">
              <div>
                <h2>{rule.title[locale()]}</h2>
                <code>
                  {rule.event.source} · {rule.event.code}
                </code>
              </div>
              <span className="collection-state" data-active={status === 'enabled'}>
                {t(status)}
              </span>
            </div>
            <div className="collection-scope">
              <strong>
                <Users size={16} />
                {t('summary', { count: allowed.length, total: groups.length })}
              </strong>
              <ul>
                {preview.slice(0, 8).map(({ id, title }) => (
                  <li key={id} data-allowed={allowed.includes(id)} title={id}>
                    {allowed.includes(id) && <Check size={15} />} {title[locale()]}
                    <small>{t(allowed.includes(id) ? 'allow' : 'block')}</small>
                  </li>
                ))}
                {preview.length > 8 && <li>{t('more', { count: preview.length - 8 })}</li>}
              </ul>
              {status === 'inactive' && <p>{t('pausedHint')}</p>}
            </div>
            <div className="activity-line">
              <button className="collection-link" onClick={() => viewFlow(rule.id)}>
                {t('flow')}
                <ArrowUpRight />
              </button>
              <div className="activity-buttons">
                {saved === rule.id && (
                  <span role="status">
                    <Check size={15} />
                    {t('saved')}
                  </span>
                )}
                <button
                  className="primary"
                  disabled={offline}
                  onClick={() => {
                    mark('')
                    edit(rule)
                  }}
                >
                  <Pencil />
                  {t('edit')}
                </button>
              </div>
            </div>
          </section>
        )
      })}
      {!!visible.length && <p className="activity-note">{t('note')}</p>}
      {editing && (
        <EditGroups
          rule={editing}
          busy={writing}
          close={close}
          error={offline ? t('failed') : stale || issue === 'change' ? t('stale') : issue && t('unsaved')}
          reload={async () => {
            if (await refresh()) close()
          }}
          save={async (groups) => {
            if (
              await change({
                type: 'setGroups',
                id: editing.id,
                groups,
                expected: editing.collection.selected
              })
            ) {
              edit(undefined)
              mark(editing.id)
            }
          }}
        />
      )}
    </ActivityPage>
  )
}
