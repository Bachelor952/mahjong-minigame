/**
 * 亮牌按钮端到端复现：真实 GameScene.updateButtons 链路（main 桩 + 适配器桩 + 真引擎状态）
 * 亮牌规则（2026-11-05 修订）：摸到能听的牌即可亮——保留摸到的这张（固定不能打出），
 * 打出另一张仍保持听牌即完成报听；之后摸到要胡的牌点「自摸胡」。
 */
global.wx = { vibrateShort: function () {}, showToast: function () {}, showModal: function () {} }
var engine = require('../js/mahjong/engine.js')
var core = require('../js/mahjong/core.js')
var GameScene = require('../js/scenes/game.js')

function T() {
  var r = []
  for (var i = 0; i < arguments.length; i++) r.push(core.anyTileOfIndex(arguments[i]))
  return r
}

function names(idxs) {
  return Array.prototype.slice.call(arguments).map(function (i) { return core.tileName(core.anyTileOfIndex(i)) }).join(' ')
}

function mkScene(handIdxs, drawnIdx, opts) {
  opts = opts || {}
  var room = engine.createRoom({ openid: 'me', nickname: '我', avatar: '', isBot: false }, { now: 0 })
  for (var i = 1; i < 4; i++) engine.joinRoom(room, { openid: 'p' + i, nickname: 'P' + i, avatar: '', isBot: true })
  engine.startGame(room, { now: 0, rand: Math.random })
  var st = room.state
  var hand = T.apply(null, handIdxs)
  if (drawnIdx != null) hand.push(core.anyTileOfIndex(drawnIdx)) // 摸牌即入手
  st.hands[0] = hand
  st.melds[0] = opts.melds || []
  st.turn = 0
  st.phase = 'discard'
  st.drawnTile = drawnIdx != null ? core.anyTileOfIndex(drawnIdx) : null
  if (opts.declared) st.declared[0] = { tile: core.anyTileOfIndex(opts.declared), idx: opts.declared }
  if (opts.liang) st.liang = core.anyTileOfIndex(opts.liang)
  var adapter = { mode: 'local', mySeat: 0, onUpdate: function () {}, action: function () { return Promise.resolve() } }
  var scene = new GameScene({ screenW: 375, screenH: 667 }, adapter)
  scene.onRoom(room)
  return scene
}

function labels(scene) { return scene.buttons.map(function (b) { return b.label }).join(' | ') }

var fails = []
function expectBtn(name, scene, want) {
  var got = labels(scene)
  var ok = want.every(function (w) { return got.indexOf(w) >= 0 })
  if (!ok) fails.push(name + ': 按钮=[' + got + '] 期望含[' + want.join(',') + '] tingText=[' + scene.tingText + ']')
  console.log('[' + name + '] 按钮=[' + got + ']')
  console.log('    提示: ' + (scene.tingText || '(无)'))
}

// A: 双一九混搭 + 两顺 + 将；刚摸 一条(用于 一筒一条九条 这一混搭)
expectBtn('A 双一九+摸到混搭张', mkScene([0, 8, 17, 9, 26, 1, 2, 3, 10, 11, 12, 13, 13], 18), ['亮牌'])

// B: 单一九混搭（摸 九筒 凑 一万九万九筒）+ 三顺 + 将
expectBtn('B 一九混搭+摸到混搭张', mkScene([0, 8, 1, 2, 3, 9, 10, 11, 18, 19, 20, 4, 4], 17), ['亮牌'])

// C: 已亮牌听牌状态下摸到胡牌张 → 应出现 自摸胡（不是亮牌）
expectBtn('C 已锁定摸到胡张', mkScene([0, 8, 1, 2, 3, 9, 10, 11, 18, 19, 20, 4, 4], 17,
  { declared: 17 }), ['自摸胡'])

// D: 亮牌待弃牌状态 → 无按钮，提示选牌打出
{
  var s = mkScene([0, 8, 17, 1, 2, 3, 9, 10, 11, 18, 19, 20, 13, 13], 17, { liang: 17 })
  console.log('[D 亮牌待弃牌] 按钮=[' + labels(s) + ']')
  console.log('    提示: ' + (s.tingText || '(无)'))
  if (s.buttons.length !== 0) fails.push('D: 亮牌待弃牌阶段不应有按钮, 实际 [' + labels(s) + ']')
}

// E: 各张全孤立（无对无顺无刻，仅能凑一套纯风）：留摸张打任何一张都听不了 → 无亮牌
expectBtn('E 孤张无法听牌', mkScene([0, 3, 6, 9, 12, 15, 18, 21, 24, 27, 28, 29, 30], 31), [])

// F: 跨花色两1一九（摸 一筒 凑 一万九万一筒）→ 允许，有亮牌
expectBtn('F 一万+九万+一筒成套', mkScene([0, 8, 1, 2, 3, 10, 11, 12, 18, 19, 20, 5, 5], 9), ['亮牌'])

// G: 截图回归（2026-11-05）：未成胡，但「留摸张（五条）、打二条」后听东北（纯风）→ 应出亮牌
//    副露 = 中杠 + 二筒碰；旧规则（须整手能胡）在此不出按钮，是用户报告的 bug
expectBtn('G 将听即可亮牌', mkScene([19, 20, 21, 7, 7, 28, 29], 22,
  { melds: [{ type: 'gang', tile: 124, from: 1 }, { type: 'peng', tile: 40, from: 2 }] }), ['亮牌'])

// H: 已成听牌形（打掉摸张即听东北）但摸到的是废张（白）：留摸张打别张听不了 → 无亮牌，
//    提示应说明「亮牌需留下摸到的这张」
{
  var h = mkScene([19, 20, 21, 7, 7, 28, 29], 33,
    { melds: [{ type: 'gang', tile: 124, from: 1 }, { type: 'peng', tile: 40, from: 2 }] })
  expectBtn('H 废张不能亮牌', h, [])
  if (h.tingText.indexOf('亮牌需留下摸到的这张') < 0) {
    fails.push('H: 提示应说明无法亮牌的原因: [' + h.tingText + ']')
  }
}

if (fails.length) {
  console.log('\nFAIL ' + fails.length)
  fails.forEach(function (f) { console.log('  ' + f) })
  process.exit(1)
}
console.log('\nE2E 全部符合预期 ✓')
process.exit(0)
