/**
 * 横屏布局几何检查：node tools/landscape-check.js
 * 多种对局状态下计算手牌/按钮/副露/弃牌/牌墙/名牌矩形，校验不出屏与关键互不遮挡。
 * 与 game.js 内联锚点公式对应，改布局时同步维护。
 */
global.wx = { vibrateShort: function () {}, showToast: function () {}, showModal: function () {} }
var engine = require('../js/mahjong/engine.js')
var core = require('../js/mahjong/core.js')
var GameScene = require('../js/scenes/game.js')

var SIZES = [[800, 375], [667, 375], [920, 400]]
var fails = []

function rect(x, y, w, h) { return { x: x, y: y, w: w, h: h } }
function overlap(a, b) {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h
}

function mkScene(W, H, meldN, myDiscards, sideDiscards, oppDiscards) {
  var room = engine.createRoom({ openid: 'me', nickname: '我', avatar: '', isBot: false }, { now: 0 })
  for (var i = 1; i < 4; i++) engine.joinRoom(room, { openid: 'p' + i, nickname: 'P' + i, avatar: '', isBot: true })
  engine.startGame(room, { now: 0, rand: Math.random })
  var st = room.state
  st.melds[0] = []
  for (var m = 0; m < meldN; m++) st.melds[0].push({ type: m === 0 ? 'gang' : 'peng', tile: 124, from: 1 })
  st.hands[0] = []
  for (var h = 0; h < (14 - 3 * meldN); h++) st.hands[0].push((h % 34) * 4)
  st.drawnTile = st.hands[0][st.hands[0].length - 1]
  for (var s = 0; s < 4; s++) {
    st.discards[s] = []
    var n = s === 0 ? myDiscards : (s === 2 ? oppDiscards : sideDiscards)
    for (var d = 0; d < n; d++) st.discards[s].push((d % 34) * 4)
  }
  st.turn = 0
  st.phase = 'discard'
  var adapter = { mode: 'local', mySeat: 0, code: null, onUpdate: function () {}, action: function () { return Promise.resolve() } }
  var scene = new GameScene({ screenW: W, screenH: H }, adapter)
  scene.onRoom(room)
  return scene
}

function meldRowWidth(melds, L) {
  var w = 0
  for (var m = 0; m < melds.length; m++) w += (melds[m].type === 'peng' ? 3 : 4) * (L.meldW + 2) - 2 + 6
  return w
}

SIZES.forEach(function (size) {
  var W = size[0], H = size[1]
  var tag = W + 'x' + H
  for (var meldN = 0; meldN <= 4; meldN++) {
    var scene = mkScene(W, H, meldN, 17, 17, 21)
    var L = scene.layout()
    var st = scene.room.state
    var myMeldW = meldRowWidth(st.melds[0], L)
    var sidePad = L.backH + 28

    // A. 手牌不出屏、不压左右家牌背列（列宽 backH，位于 4 / W-4-backH）
    var disp = scene.currentDisplay()
    var slots = scene.handSlots(disp, L)
    slots.forEach(function (z, k) {
      if (z.x < sidePad - 4) fails.push(tag + ' A: 手牌压左家牌背列 x=' + z.x.toFixed(1))
      // 末张命中区可比牌面宽 12px，按牌面宽度（tileW）判断
      if (z.x + Math.min(z.w, L.tileW) > L.W - sidePad + 4) fails.push(tag + ' A: 手牌压右家牌背列')
    })

    // B/C. 按钮靠右不出屏，与我的副露同排不重叠
    var btnX0 = L.W - 8 - (3 * 66 + 2 * 8)
    var btnR = rect(btnX0, scene.btnY(), 3 * 66 + 2 * 8, 38)
    if (btnR.x + btnR.w > L.W) fails.push(tag + ' B: 按钮出屏')
    if (meldN > 0) {
      var meldR = rect(L.backH + 40, scene.meldY(), myMeldW, L.meldH)
      if (overlap(meldR, btnR)) fails.push(tag + ' B: 我的副露与按钮重叠')
      if (meldR.x + meldR.w > L.W) fails.push(tag + ' C: 副露出屏')
      // D. 左右家弃牌列底不超过我的副露行顶
      var areaL = scene.discardArea(L, 3)
      var bottomL = areaL.y + Math.ceil(17 / areaL.cols) * L.disH
      if (bottomL > scene.meldY() + 1) fails.push(tag + ' D: 左家弃牌底(' + bottomL + ') 压我的副露行(顶=' + scene.meldY() + ')')
      var areaR = scene.discardArea(L, 1)
      var bottomR = areaR.y + Math.ceil(17 / areaR.cols) * L.disH
      if (bottomR > scene.meldY() + 1) fails.push(tag + ' D: 右家弃牌底(' + bottomR + ') 压我的副露行')
      // E. 右家弃牌列与我的弃牌区左右分离
      var area0 = scene.discardArea(L, 0)
      if (areaR.x < area0.x + 8 * L.disW + 2) fails.push(tag + ' E: 右家弃牌列(' + areaR.x + ') 压我的弃牌区(右=' + (area0.x + 8 * L.disW) + ')')
      // F. 我的牌墙摞(3×4)与我的弃牌区左右分离
      var wallR = rect(L.backH + 166, scene.btnY() - 64, 3 * 11, 49)
      if (wallR.x + wallR.w > area0.x - 2) fails.push(tag + ' F: 我的牌墙摞(右=' + (wallR.x + wallR.w) + ') 压我的弃牌区(左=' + area0.x + ')')
      // N. 左右家下角牌墙摞与手牌不叠（手牌已留 sidePad）
      var wallL = rect(4, H - 70, 4 * 11, 49)
      var wallRr = rect(L.W - 4 - 44, H - 70, 4 * 11, 49)
      if (overlap(wallL, rect(slots[0].x, L.handY, slots[slots.length - 1].x + L.tileW - slots[0].x, L.tileH))) {
        fails.push(tag + ' N: 左家牌墙摞压手牌')
      }
      if (overlap(wallRr, rect(slots[0].x, L.handY, slots[slots.length - 1].x + L.tileW - slots[0].x, L.tileH))) {
        fails.push(tag + ' N: 右家牌墙摞压手牌')
      }
    }

    // I/J. 顶栏：对面牌墙摞(4×4)不压对面名牌；右下角摞不压按钮行
    var wall2 = rect(L.W / 2 + 130, 8, 4 * 11, 49)
    var plate2 = rect(L.W / 2 - 85, L.topBarH + 2, 170, 24)
    if (overlap(wall2, plate2)) fails.push(tag + ' I: 对面牌墙摞压对面名牌')
    var wall1 = rect(L.W - 4 - 44, H - 70, 4 * 11, 49)
    if (overlap(wall1, btnR)) fails.push(tag + ' J: 右家牌墙摞压按钮行')

    // K. 对面弃牌区起始行不压对面副露行
    var area2 = scene.discardArea(L, 2)
    var oppMeldBottom = L.topBarH + 30 + L.backH + 6 + L.meldH
    if (area2.y < oppMeldBottom + 2) fails.push(tag + ' K: 对面弃牌区(顶=' + area2.y + ') 压对面副露行(底=' + oppMeldBottom + ')')

    // M. 放大镜不出屏
    scene.selectedId = slots.length ? slots[0].id : -1
    var mr = scene.magnifierRect()
    if (mr && (mr.x < 0 || mr.x + mr.w > L.W || mr.y < 0)) fails.push(tag + ' M: 放大镜出屏 ' + JSON.stringify(mr))
  }
})

if (fails.length) {
  console.log('FAIL ' + fails.length)
  fails.forEach(function (f) { console.log('  ' + f) })
  process.exit(1)
}
console.log('横屏布局几何检查通过 ✓（' + SIZES.length + ' 种尺寸 × 5 种副露状态）')
// 引入 game.js 会拉起 main 的 rAF/setTimeout 回退链，mock 环境下不会自然排空，主动退出
process.exit(0)
