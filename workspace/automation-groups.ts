import { z } from 'zod'
import { isSafeDiagnosticLine } from '../executor/errors'
import { digest } from '../executor/store'
import { InputError } from '../local/monitor'
import type { AutomationCommand, AutomationRule, CollectionGroup } from '../src/core/automation'
import type { AutomationStore } from './automation-store'

// Two lists of 64 maximum-length aliases fit in the host's 8 KiB command limit.
const limit = 64
export const groupId = z.string().regex(/^[a-z][a-z0-9_-]{0,47}$/)
export const groupList = z
  .array(groupId)
  .max(limit)
  .refine((ids) => new Set(ids).size === ids.length)
const line = z.string().max(80).refine(isSafeDiagnosticLine).trim()
const group = z.strictObject({ id: groupId, title: z.strictObject({ zh: line, en: line }) })
export const collection = z.strictObject({
  groups: z
    .array(group)
    .min(1)
    .max(limit)
    .refine((items) => new Set(items.map((item) => item.id)).size === items.length)
})

type Rule = Pick<AutomationRule, 'collection'> & { signature: string }

function inCatalog(groups: readonly CollectionGroup[], aliases: string[]) {
  return groups.map((group) => group.id).filter((key) => aliases.includes(key))
}

export function restoreGroups(db: AutomationStore, rules: ReadonlyMap<string, Rule>) {
  for (const { id, checksum, aliases } of db.groupSelections()) {
    const rule = rules.get(id)
    let saved: string[] | undefined
    try {
      saved = groupList.safeParse(JSON.parse(aliases)).data
    } catch {
      // Treat a malformed selection as empty without disabling unrelated rules.
    }
    // The checksum binds these aliases to this rule, event and execution target.
    if (!rule?.collection || !saved || digest([rule.signature, saved]) !== checksum) {
      db.removeGroups(id)
      continue
    }
    const selected = inCatalog(rule.collection.groups, saved)
    // Persist removals so adding a former alias later cannot re-enable it.
    if (selected.length !== saved.length) db.saveGroups(id, digest([rule.signature, selected]), selected)
    rule.collection.selected = selected
  }
}

// These checks and the write run synchronously on the profile's exclusive scheduler.
export function setGroups(
  db: AutomationStore,
  rule: Rule,
  { id, groups, expected }: Extract<AutomationCommand, { type: 'setGroups' }>
) {
  if (!rule.collection) throw new InputError('INVALID_AUTOMATION')
  const current = rule.collection.selected
  if (expected.length !== current.length || !expected.every((key) => current.includes(key)))
    throw new InputError('GROUPS_CHANGED', 409)
  const selected = inCatalog(rule.collection.groups, groups)
  if (selected.length !== groups.length) throw new InputError('INVALID_AUTOMATION')
  db.saveGroups(id, digest([rule.signature, selected]), selected)
  rule.collection.selected = selected
}
