import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root=fileURLToPath(new URL('../',import.meta.url))
const name=process.argv[2]??'CartonBot-pilot'
if(!/^[A-Za-z0-9][A-Za-z0-9_-]{1,79}$/.test(name)) throw Error('请使用字母、数字、下划线或连字符命名')
const output=join(root,'release',name+'.zip')
if(existsSync(output)||existsSync(output+'.sha256')) throw Error('文件已存在，请使用 node scripts/pilot.mjs CartonBot-pilot-next 指定新名称')
const sha256=data=>createHash('sha256').update(data).digest('hex')
const read=path=>readFileSync(join(root,path),'utf8')
const registry='integrations/registry.json'
// Only distribute the reviewed sample. Private overrides belong in CARTON_REGISTRY.
const sampleHash='c607ef987a6dc376a3db8f9314846d57c955eb5f9fe7b8d1260fa1caf2aaf7d0'
if(sha256(read(registry).replaceAll('\r',''))!==sampleHash) throw Error('默认注册表已修改。请检查是否有自定义配置，并恢复公开样例后打包。')
execFileSync(process.execPath,['local/check.mjs',registry],{cwd:root,stdio:'inherit'})
const marker='<!-- source guide -->'
if(!read('README.md').includes(marker)) throw Error('README 缺少试运行说明边界')
const files=[
  'dist/index.html','dist/demo.html',
  'local/check.mjs','local/journal.mjs','local/monitor.mjs','local/server.mjs',
  registry,'integrations/tool.example.json','integrations/client.mjs','integrations/collector.example.mjs','integrations/smoke.mjs',
  'docs/integration.md','docs/events.md','docs/limits.md','docs/workspace.md',
  'docs/pilot-mono.png','docs/pilot-settings.png','docs/pilot-live.png',
  'scripts/load-test.mjs','tests/monitor.test.mjs'
]
mkdirSync(join(root,'release'),{recursive:true})
mkdirSync(join(root,'build'),{recursive:true})
const stage=mkdtempSync(join(root,'build','pilot-'))
const entries=['README.md']
const quickStart=read('README.md').split(marker)[0].replace(/<!-- source build -->[\s\S]*?<!-- end build -->\n/,'')
writeFileSync(join(stage,'README.md'),quickStart.trimEnd()+'\n')
function include(source,destination=source){
  const target=join(stage,destination)
  mkdirSync(dirname(target),{recursive:true})
  copyFileSync(join(root,source),target)
  entries.push(destination)
}
for(const path of files) include(path)
for(const pkg of ['react','react-dom','scheduler','lucide-react']) include('node_modules/'+pkg+'/LICENSE','notices/'+pkg+'.txt')
for(const path of entries.filter(entry=>entry.endsWith('.md'))){
  const doc=readFileSync(join(stage,path),'utf8')
  for(const [,link] of doc.matchAll(/\]\(([^)]+)\)/g)){
    if(!/^https?:/.test(link) && !existsSync(join(stage,dirname(path),link))) throw Error('找不到文档引用 '+link)
  }
}
if(process.platform==='win32'){
  execFileSync('tar.exe',['-a','-cf',output,...entries],{cwd:stage})
}else{
  execFileSync('zip',['-q',output,...entries],{cwd:stage})
}
const hash=sha256(readFileSync(output))
writeFileSync(output+'.sha256',hash+'  '+name+'.zip\n',{flag:'wx'})
console.log(output+' · '+entries.length+' 个文件\nSHA-256 '+hash)
