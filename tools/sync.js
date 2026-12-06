#!/usr/bin/env node
/**
 * 引擎副本同步工具
 *
 * js/mahjong/{core,engine,bot}.js 与 cloudfunctions/mj/{core,engine,bot}.js 是同步副本
 * （云函数打包不能依赖目录外文件）。改完逻辑必须同步两边，否则线上跑的还是旧规则。
 *
 *   node tools/sync.js --check   # 校验是否一致（CI 用，不一致退出 1）
 *   node tools/sync.js --apply   # 以 js/ 为准复制到 cloudfunctions/mj/
 */

const fs = require('fs')
const path = require('path')

const ROOT = path.join(__dirname, '..')
const SRC = path.join(ROOT, 'js', 'mahjong')
const DST = path.join(ROOT, 'cloudfunctions', 'mj')
const FILES = ['core.js', 'engine.js', 'bot.js']

function read(p) {
  try { return fs.readFileSync(p, 'utf8') } catch (e) { return null }
}

// 云函数那份如果已有来源标注行，复制时保留
const BANNER = '// 本文件由 js/mahjong/%s 同步而来（node tools/sync.js --apply），请勿单独修改\n'

let bad = []
const changed = []

for (const f of FILES) {
  const from = path.join(SRC, f)
  const to = path.join(DST, f)
  const a = read(from)
  const b = read(to)
  if (a === null) { console.error('缺少源文件 ' + f); process.exit(1) }
  // 云函数那份可能多了 BANNER 行，比较时剥掉
  const bBody = b === null ? null : b.replace(/^\/\/ 本文件由 js\/mahjong\/\S+ 同步而来[^\n]*\n/, '')
  const same = b !== null && (b === a || bBody === a)
  if (!same) {
    bad.push(f)
    if (process.argv.indexOf('--apply') >= 0) {
      const head = b === null ? '' : (b.match(/^\/\/ 本文件由 js\/mahjong\/\S+ 同步而来[^\n]*\n/) || [''])[0]
      fs.writeFileSync(to, head + a)
      changed.push(f)
    }
  }
}

if (process.argv.indexOf('--apply') >= 0) {
  if (changed.length) console.log('已同步：' + changed.join(', ') + ' → cloudfunctions/mj/（记得重新部署云函数）')
  else console.log('无需同步，两边已一致')
  process.exit(0)
}

if (bad.length) {
  console.error('✗ 副本不一致：' + bad.join(', '))
  console.error('  修复：node tools/sync.js --apply')
  process.exit(1)
}
console.log('✓ 引擎副本一致（js/mahjong ↔ cloudfunctions/mj）')
