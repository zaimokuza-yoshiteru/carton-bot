// Run with `node scripts/icons.ts` on macOS after replacing the source artwork.
// Check in the portable assets so ordinary builds need no image tooling.
const { execFileSync } = require('node:child_process') as typeof import('node:child_process')
const { mkdtempSync, readFileSync, writeFileSync, copyFileSync, mkdirSync, rmSync } =
  require('node:fs') as typeof import('node:fs')
const { tmpdir } = require('node:os') as typeof import('node:os')
const { join } = require('node:path') as typeof import('node:path')

if (process.platform !== 'darwin') throw Error('重新生成图标需要 macOS 的 sips 和 iconutil')
const source = 'src/avatars/assistant.png'
const output = 'desktop/icons'
const temp = mkdtempSync(join(tmpdir(), 'carton-icons-'))
const iconset = join(temp, 'carton.iconset')
const png = (size: number) => join(temp, `${size}.png`)

function ico(sizes: number[]) {
  // ICONDIR plus one 16-byte ICONDIRENTRY per PNG. Zero denotes 256 pixels.
  const directory = Buffer.alloc(6 + 16 * sizes.length)
  directory.writeUInt16LE(1, 2)
  directory.writeUInt16LE(sizes.length, 4)
  let offset = directory.length
  const images = sizes.map((size, index) => {
    const data = readFileSync(png(size))
    const entry = 6 + index * 16
    directory[entry] = directory[entry + 1] = size % 256
    directory.writeUInt16LE(1, entry + 4)
    directory.writeUInt16LE(32, entry + 6)
    directory.writeUInt32LE(data.length, entry + 8)
    directory.writeUInt32LE(offset, entry + 12)
    offset += data.length
    return data
  })
  return Buffer.concat([directory, ...images])
}

try {
  mkdirSync(output, { recursive: true })
  mkdirSync(iconset)
  const windows = [16, 20, 24, 32, 40, 48, 64, 128, 256]
  for (const size of [...windows, 512, 1024]) {
    execFileSync('sips', ['-Z', String(size), source, '--out', png(size)])
  }
  for (const size of [16, 32, 128, 256, 512]) {
    copyFileSync(png(size), join(iconset, `icon_${size}x${size}.png`))
    copyFileSync(png(size * 2), join(iconset, `icon_${size}x${size}@2x.png`))
  }
  execFileSync('iconutil', ['-c', 'icns', iconset, '-o', join(output, 'carton.icns')])
  writeFileSync(join(output, 'carton.ico'), ico(windows))
  copyFileSync(png(64), join(output, 'favicon.png'))
} finally {
  rmSync(temp, { recursive: true, force: true })
}
