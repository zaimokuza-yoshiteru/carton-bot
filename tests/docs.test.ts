import assert from 'node:assert/strict'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { dirname, isAbsolute, join, relative, resolve } from 'node:path'
import { test } from 'node:test'
import { root } from '../scripts/release'

test('公开说明和截图的相对链接可从源码目录解析，不指向个人笔记', () => {
  const files = ['README.md', 'AGENTS.md', 'executor/README.md']
  for (const name of readdirSync(join(root, 'docs'))) {
    if (name.endsWith('.md') && !name.endsWith('.local.md')) files.push('docs/' + name)
  }
  for (const file of files) {
    const source = readFileSync(join(root, file), 'utf8')
    for (const [, link] of source.matchAll(/\]\(([^)]+)\)/g)) {
      if (/^(https?:\/\/|#)/.test(link)) continue
      const target = decodeURIComponent(link.split('#')[0])
      const location = relative(root, resolve(root, dirname(file), target))
      const label = file + ' → ' + link
      assert(!isAbsolute(target) && !isAbsolute(location) && !location.startsWith('..'), label)
      assert.doesNotMatch(location, /(^|[\\/])\.local[\\/]|\.local\.md$|AGENTS\.override\.md$/i, label)
      assert(existsSync(join(root, location)), label)
    }
  }
})
