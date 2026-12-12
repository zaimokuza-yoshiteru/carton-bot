import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildWorkspace, catalog, defaultGroups, installWorkspace, names, roles, toolsFor, type Group } from '../src/core/catalog'
import { plan } from '../src/core/scenarios'

const custom:Group = {
  id:'custom_app',title:'应用运维',slot:4,
  kits:[{id:'apps',name:'示例平台 / 灰度管理',tools:[{id:'local_check',name:'灰度验收',description:'查看灰度状态'}]}]
}

test('默认配置保持一百个工具，名称、形象与工具包可独立修改',()=>{
  const groups=defaultGroups()
  const original=buildWorkspace(groups)
  assert.equal(original.entries.length,100)
  const inbox=groups.find(group=>group.id==='inbox')!
  inbox.slot=5
  inbox.title='收件中心'
  inbox.kits[0].tools[0].name='团队消息'
  const changed=buildWorkspace(JSON.parse(JSON.stringify([...groups,custom])))
  installWorkspace(changed)
  try {
    assert.equal(roles.inbox.slot,5)
    assert.equal(roles.inbox.title,'收件中心')
    assert.equal(names.get('teams'),'团队消息')
    assert.equal(plan('deploy',1).steps[0].op,'teams.mentions')
    assert.equal(catalog.get('teams.mentions')?.capability.kind,'collector')
    assert.deepEqual(toolsFor(custom.id)[0].group,['示例平台','灰度管理'])
    assert.equal(toolsFor(custom.id)[0].planned,true)
    assert.equal(original.profiles.inbox.slot,0)
  } finally { installWorkspace(original) }
})

test('配置不能移除有执行绑定的工具，也不能给预留项注入操作',()=>{
  const groups=defaultGroups()
  groups[0].kits[0].tools.shift()
  assert.throws(()=>buildWorkspace(groups),/已绑定操作的工具不能删除/)
  const local=structuredClone(custom)
  Object.assign(local.kits[0].tools[0],{planned:false,capabilities:[{id:'action'}]})
  const restored=buildWorkspace([...defaultGroups(),local])
  assert.equal(restored.entries.at(-1)?.planned,true)
  assert.deepEqual(restored.entries.at(-1)?.capabilities,[])
  assert(!JSON.stringify(restored.groups).includes('capabilities'))
})

test('拒绝重复名称、重复标识、空分组名与无效形象',()=>{
  const groups=defaultGroups()
  for(const damaged of [{title:''},{title:groups[0].title},{id:groups[0].id},{slot:99}]) {
    assert.throws(()=>buildWorkspace([...groups,{...custom,...damaged}]))
  }
  assert.throws(()=>buildWorkspace([...groups,{...custom,kits:[...custom.kits,...custom.kits]}]))
  const duplicate=structuredClone(custom)
  duplicate.kits[0].tools.push({id:'local_other',name:'灰度验收',description:''})
  assert.throws(()=>buildWorkspace([...groups,duplicate]),/组内工具/)
})
