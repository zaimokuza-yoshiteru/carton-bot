import { copyFileSync } from 'node:fs'
import { join } from 'node:path'

const dist = join(__dirname, '../../dist')
copyFileSync(join(dist, 'index.html'), join(dist, 'demo.html'))
