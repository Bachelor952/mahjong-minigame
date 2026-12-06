#!/usr/bin/env node
/**
 * 本地/CI 统一测试入口：node tools/ci.js
 *
 * 依次跑：语法检查 → 引擎副本一致性 → 9 个无头测试工具。
 * 每个工具独立子进程 + 超时（有的工具在 Windows 上跑完不主动退出，必须杀掉），
 * 任一失败则整体退出 1。
 *
 * 可选：node tools/ci.js --only sim,win-diff
 */

const fs = require('fs')
const path = require('path')
const { spawnSync } = require('child_process')

const ROOT = path.join(__dirname, '..')

const CHECKS = [
  { file: 'tools/boot-check.js', ms: 60000, note: '完整启动模拟' },
  { file: 'tools/modules-check.js', ms: 60000, note: '模块加载/场景导出' },
  { file: 'tools/render-check.js', ms: 60000, note: '渲染冒烟' },
  { file: 'tools/landscape-check.js', ms: 60000, note: '横屏布局几何回归' },
  { file: 'tools/audio-check.js', ms: 60000, note: '音效模块行为' },
  { file: 'tools/liang-e2e.js', ms: 60000, note: '亮牌全链路' },
  { file: 'tools/flow-check.js', ms: 120000, note: '房间流程（坐庄/暂停/10局/房主转移）' },
  { file: 'tools/win-diff.js', ms: 240000, note: '胡牌判定 vs 暴力枚举差分' },
  { file: 'tools/sim.js', ms: 240000, args: ['150'], note: '无头对局模拟 + 不变量校验' },
]

function rel(p) { return path.relative(ROOT, p).replace(/\\/g, '/') }

function walk(dir, out) {
  for (const name of fs.readdirSync(dir)) {
    if (name === 'node_modules' || name === '.git' || name === 'cloudfunctionTemplate') continue
    const p = path.join(dir, name)
    const st = fs.statSync(p)
    if (st.isDirectory()) walk(p, out)
    else if (name.endsWith('.js')) out.push(p)
  }
  return out
}

const results = []
function record(name, ok, detail, ms) {
  results.push({ name: name, ok: ok, detail: detail || '', ms: ms || 0 })
  const tag = ok ? '\x1b[32m✓\x1b[0m' : '\x1b[31m✗\x1b[0m'
  console.log(tag + ' ' + name + (ok ? '' : '  ← ' + detail))
}

// ---- 1. 语法检查 ----
const jsFiles = walk(ROOT, [])
let syntaxBad = null
const t0 = Date.now()
for (const f of jsFiles) {
  const r = spawnSync(process.execPath, ['--check', f], { encoding: 'utf8', windowsHide: true })
  if (r.status !== 0) { syntaxBad = rel(f) + ': ' + String(r.stderr || '').split('\n').slice(0, 3).join(' '); break }
}
record('语法检查（' + jsFiles.length + ' 个 .js）', !syntaxBad, syntaxBad, Date.now() - t0)

// ---- 2. 副本一致性 ----
{
  const t = Date.now()
  const r = spawnSync(process.execPath, [path.join(ROOT, 'tools', 'sync.js'), '--check'], { encoding: 'utf8', cwd: ROOT, windowsHide: true })
  const out = String(r.stdout || '') + String(r.stderr || '')
  record('引擎副本一致（js/mahjong ↔ cloudfunctions/mj）', r.status === 0, out.split('\n').filter(Boolean).join(' / '), Date.now() - t)
}

// ---- 3. 各测试工具 ----
const only = (() => {
  const i = process.argv.indexOf('--only')
  return i > 0 ? process.argv[i + 1].split(',') : null
})()

for (const c of CHECKS) {
  if (only && !only.some(k => c.file.indexOf(k) >= 0)) continue
  const t = Date.now()
  const r = spawnSync(process.execPath, [path.join(ROOT, c.file)].concat(c.args || []), { encoding: 'utf8', cwd: ROOT, timeout: c.ms, windowsHide: true })
  const killed = r.error && (r.error.code === 'ETIMEDOUT' || /ETIMEDOUT/.test(String(r.error)))
  let ok = r.status === 0 && !killed
  let detail = ''
  if (!ok) {
    const tail = String(r.stderr || r.stdout || (r.error && r.error.message) || '').trim().split('\n').slice(-4).join(' | ')
    detail = (killed ? '超时 ' + c.ms + 'ms' : '退出码 ' + r.status) + (tail ? ' — ' + tail : '')
  } else {
    detail = String(r.stdout || '').trim().split('\n').filter(Boolean).slice(-1)[0] || c.note
  }
  record(c.file.replace('tools/', '').replace('.js', '') + ' — ' + c.note, ok, detail || c.note, Date.now() - t)
}

// ---- 汇总 ----
const failed = results.filter(r => r && !r.ok)
const secs = ((results.reduce((a, r) => a + (r.ms || 0), 0)) / 1000).toFixed(1)
console.log('\n' + (failed.length ? '\x1b[31m' : '\x1b[32m') + (failed.length ? failed.length + ' 项失败' : '全部通过') + '\x1b[0m（' + results.length + ' 项，' + secs + 's）')
process.exit(failed.length ? 1 : 0)
