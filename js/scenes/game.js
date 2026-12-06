/**
 * 牌桌场景：渲染牌局、处理摸打碰杠胡交互、倒计时、结算
 */

var config = require('../config.js')
var COLOR = config.COLOR
var widget = require('../ui/widget.js')
var Button = widget.Button
var core = require('../mahjong/core.js')
var engine = require('../mahjong/engine.js')
var drawTile = require('../render/tiles.js').drawTile
var avatars = require('../render/avatars.js')
var audio = require('../audio.js')
// 注意：menu/room/game 三个场景互相引用（CommonJS 循环加载），
// 场景类一律在使用处 require，避免拿到不完整的导出

var BANNER_TEXT = {
  peng: '碰！',
  gang: '杠！',
  angang: '暗杠！',
  bugang: '开杠！',
  liang: '亮牌！',
  hu: '胡！',
  zimo: '自摸！',
  qidui: '七小对！',
  firstcircle: '第一圈同牌！',
  liuju: '流 局',
}

var WIND_CHARS = ['东', '南', '西', '北']

function GameScene(main, adapter) {
  this.main = main
  this.adapter = adapter
  this.room = null
  this.mySeat = adapter.mySeat
  this.selectedId = -1
  this.selectTime = 0
  this.optimistic = null
  this.buttons = []
  this.handZones = []
  this.banner = null
  this.meldFlash = null    // 刚发生的碰/杠：{seat, until}，副露呼吸高亮用
  this.timeOffset = 0
  this.lastLogLen = -1
  this.lastTickSend = 0
  this.pendingAction = null
  this.showResult = false
  this.tingText = ''
  this.tingOptions = null  // 亮牌时机/亮牌待弃牌时的「打法→听牌」对照表
  this.winChooser = null   // 自摸胡分解选择弹层（多种得分不同的合法分解时）
  this.chooserBtns = []
  this.chooserCancel = null
  this.myOrder = null      // 自定义手牌排序（牌 id 数组）；null = 系统默认（按花色大小，同种相邻）
  this._gamesSeen = -1     // 已感知的局数（gamesPlayed），变化即新一局 → 恢复系统默认摆放
  this.press = null        // 按住的牌（用于区分点击与拖拽）
  this.drag = null         // 拖拽中：{id, x, y, index, dragging}
  this.lastDisplay = []    // 最近一帧的展示顺序（拖拽起始时接管排序）
  this.startAt = 0         // 本局开始时刻（发牌动画用）
  var self = this

  adapter.onUpdate(function (room) { self.onRoom(room) })

  this.exitBtn = new Button({
    label: '✕ 退出', fontSize: 13, color: COLOR.btnPass,
    onClick: function () { self.confirmExit() },
  })
  this.exitBtn.setRect(8, 6, 64, 26)
  this._lay = null

  this.tickTimer = setInterval(function () { self.tick() }, 500)
}

GameScene.prototype.destroy = function () {
  if (this.tickTimer) {
    clearInterval(this.tickTimer)
    this.tickTimer = null
  }
}

// ---------------- 数据更新 ----------------

GameScene.prototype.onRoom = function (room) {
  if (!room) return
  var prev = this.room
  this.room = room
  this.mySeat = this.adapter.mySeat
  // 座位变化时通知开放数据域重绘微信头像（只传真人 openid，机器人/空位传空）
  var openids = ['', '', '', '']
  for (var s2 = 0; s2 < 4; s2++) {
    var pp = room.seats && room.seats[s2]
    if (pp && !pp.isBot && pp.openid) openids[s2] = pp.openid
  }
  avatars.updateSeats(openids, this.mySeat)
  this.pendingAction = null
  this.optimistic = null // 有新快照后以服务器状态为准
  // 房间已解散（终局倒计时到点被清理 / 收到墓碑快照）：提示后回菜单
  if (room.dissolved) {
    if (!this._dissolvedHandled) {
      this._dissolvedHandled = true
      this.exitOnDissolved()
    }
    return
  }
  var st = room.state
  if (!st) return
  if (st.now) this.timeOffset = st.now - Date.now()

  // 被房主移出房间（适配器按 openid 重算 mySeat，掉了即被踢）：提示后回菜单
  if (this._wasSeated && this.mySeat < 0 && st.phase !== 'over') {
    this._wasSeated = false
    this.exitOnKicked()
    return
  }
  if (this.mySeat >= 0) this._wasSeated = true

  // 新一局检测：startGame 会整体替换 state（新 log 更短，靠日志回放看不到 'start'），
  // 因此用 gamesPlayed 变化判断：恢复系统默认摆放、重播发牌动画、对齐日志回放位
  if (this._gamesSeen !== room.gamesPlayed) {
    this._gamesSeen = room.gamesPlayed
    this.myOrder = null
    this.drag = null
    this.startAt = Date.now()
    this.lastLogLen = st.log.length
    this._lastCountSec = 0
    if (prev) audio.play('shuffle') // 发牌码牌声（首进场景不播，只播真的开了新一局）
  }

  // 首次快照不回放旧日志
  if (this.lastLogLen < 0) this.lastLogLen = st.log.length
  for (var i = this.lastLogLen; i < st.log.length; i++) this.processLog(st.log[i])
  this.lastLogLen = st.log.length

  // 摸/出牌不记日志，用快照 diff 检测：弃牌区变长=有人出牌（四家都播）；
  // 自己 drawnTile 从无到有=我摸了牌（只播自己的，四家摸牌声太密）
  if (prev && prev.state && this._gamesSeen === room.gamesPlayed) {
    var ps = prev.state
    for (var d = 0; d < 4; d++) {
      if (st.discards[d].length > ps.discards[d].length) { audio.play('clack'); break }
    }
    if (st.turn === this.mySeat && ps.drawnTile == null && st.drawnTile != null) {
      audio.play('draw')
    }
  }

  // 手牌/回合没变时保留选中（tick 快照不断到来，不能每次都清）
  var key = this.handKey(st)
  if (key !== this._handKey) {
    this.selectedId = -1
    this._handKey = key
  }

  // 自定义排序与当前手牌对齐：去掉已不在手的；新摸的插到同种牌旁边（无同类排末尾），
  // 保证用户手动顺序一直保留的同时，每次摸牌都自动归位
  if (this.myOrder && st.hands[this.mySeat]) {
    var raw = st.hands[this.mySeat]
    var exist = {}
    for (var r = 0; r < raw.length; r++) exist[raw[r]] = true
    var kept = []
    for (var m = 0; m < this.myOrder.length; m++) {
      if (exist[this.myOrder[m]]) kept.push(this.myOrder[m])
    }
    for (var r2 = 0; r2 < raw.length; r2++) {
      if (kept.indexOf(raw[r2]) < 0) insertNearKind(kept, raw[r2])
    }
    this.myOrder = kept
  }

  if (st.phase === 'over') {
    if (!prev || !prev.state || prev.state.phase !== 'over') this.showResult = true
  } else {
    this.showResult = false
    this.updateTingHint()
  }
  this.updateButtons()
}

/** 手牌+阶段+回合的指纹，用于判断选中状态是否还有效 */
GameScene.prototype.handKey = function (st) {
  var h = (this.mySeat >= 0 && st.hands[this.mySeat]) ? st.hands[this.mySeat] : []
  return this.mySeat + '|' + st.phase + '|' + st.turn + '|' + h.join(',')
}

GameScene.prototype.processLog = function (e) {
  // 注意：'start' 不在这里处理——新一局时 state 整体替换、log 变短，回放循环看不到它；
  // 新一局的摆放重置统一在 onRoom 的 gamesPlayed 变化检测里做
  if (e.seat === this.mySeat && (e.t === 'hu' || e.t === 'zimo')) {
    try { wx.vibrateShort({ type: 'heavy' }) } catch (err) {}
  }
  // 事件音效+人声：碰/杠/暗杠/补杠/亮牌/胡/流局/第一圈（映射在 audio.js 的 EVENT_SFX）
  audio.playEvent(e.t)
  // 碰/杠类动作：副露高亮 1.6 秒，配合横幅标出「谁刚碰/杠了」
  if (e.t === 'peng' || e.t === 'gang' || e.t === 'angang' || e.t === 'bugang') {
    this.meldFlash = { seat: e.seat, until: Date.now() + 1600 }
  }
  if (BANNER_TEXT[e.t]) {
    this.banner = { text: BANNER_TEXT[e.t], until: Date.now() + 1400 }
  }
}

/** 听牌提示。能亮牌或已亮牌待弃牌时，列出「打某种 → 听哪些」的完整对照 */
GameScene.prototype.updateTingHint = function () {
  this.tingText = ''
  this.tingOptions = null
  var st = this.room && this.room.state
  if (!st || st.phase !== 'discard' || st.turn !== this.mySeat) return
  if (this.mySeat < 0) return
  var hand = st.hands[this.mySeat]
  if (!hand || !hand.length) return
  var meldCount = st.melds[this.mySeat].length

  var canLiang = !st.declared[this.mySeat] && st.liang == null &&
    core.canLiang(hand, st.drawnTile, meldCount)
  if (canLiang || st.liang != null) {
    // 要亮/已亮的那张（= 刚摸的）：固定不能打出，唯一副本时对应打法不列
    var liangKind = st.liang != null ? core.countIndex(st.liang) : core.countIndex(st.drawnTile)
    var counts = core.toCounts(hand)
    var options = []
    var tried = {}
    for (var i = 0; i < hand.length; i++) {
      var id = hand[i]
      var idx = core.countIndex(id)
      if (tried[idx]) continue
      tried[idx] = true
      if (idx === liangKind && counts[idx] < 2) continue
      var rest = hand.slice()
      rest.splice(rest.indexOf(id), 1) // 只去掉一张
      var waits = core.tingTiles(rest, meldCount)
      if (waits.length > 0) options.push({ discard: id, waits: waits })
    }
    // 听牌种类多的排前面，第一行金色最推荐
    options.sort(function (a, b) { return b.waits.length - a.waits.length })
    this.tingOptions = options
    this.tingText = st.liang != null
      ? '已亮牌：发光那张固定不能打，选一张打出完成报听'
      : '可亮牌！发光这张将固定亮明 → 打出一张保持听牌 → 再摸到要胡的牌即自摸'
    return
  }

  if (st.declared && st.declared[this.mySeat]) {
    // 听牌表按 3n+1 张算：先把刚摸的那张摘掉
    var restNow = hand.slice()
    if (st.drawnTile != null) restNow.splice(restNow.indexOf(st.drawnTile), 1)
    if (restNow.length % 3 !== 1) return
    var waits2 = core.tingTiles(restNow, meldCount)
    var names = waits2.slice(0, 5).map(function (i2) { return core.tileName(core.anyTileOfIndex(i2)) })
    if (waits2.length > 5) names.push('…')
    var canHuNow = st.drawnTile != null && core.canWinHand(hand, meldCount)
    this.tingText = canHuNow
      ? '胡牌张到手！点「自摸胡」'
      : '已亮牌锁定 · 听 ' + names.join(' ')
    return
  }
  var tried2 = {}
  var best = null
  for (var k = 0; k < hand.length; k++) {
    var id2 = hand[k]
    var idx2 = core.countIndex(id2)
    if (tried2[idx2]) continue
    tried2[idx2] = true
    var rest2 = hand.slice()
    rest2.splice(rest2.indexOf(id2), 1) // 只去掉一张
    var waits3 = core.tingTiles(rest2, meldCount)
    if (waits3.length > 0 && (!best || waits3.length > best.waits.length)) {
      best = { discard: id2, waits: waits3 }
    }
  }
  if (best) {
    var names2 = best.waits.slice(0, 5).map(function (i2) { return core.tileName(core.anyTileOfIndex(i2)) })
    if (best.waits.length > 5) names2.push('…')
    // 能走到这里，说明唯一能听的打法就是打掉刚摸的这张（留它打别的都听不了），故无法亮牌
    this.tingText = '提示：打' + core.tileName(best.discard) + ' → 听 ' + names2.join(' ') + '（亮牌需留下摸到的这张）'
  }
}

GameScene.prototype.mkBtn = function (label, color, onClick) {
  return new Button({ label: label, color: color, fontSize: 15, onClick: onClick })
}

GameScene.prototype.updateButtons = function () {
  var st = this.room && this.room.state
  var btns = []
  var self = this
  var isOwner = this.adapter.mode === 'local' || (this.room && this.mySeat === this.room.ownerSeat)
  var seatsFull = true
  for (var sf = 0; sf < 4; sf++) {
    if (!this.room.seats[sf]) { seatsFull = false; break }
  }
  if (st && st.phase !== 'over' && !this.room.suspended && this.mySeat >= 0 && this.room.seats[this.mySeat]) {
    var opts = st.phase === 'claim'
      ? engine.myClaimOptions(this.room, this.mySeat)
      : engine.myTurnOptions(this.room, this.mySeat)
    if (st.phase === 'claim' && opts) {
      if (opts.gang) btns.push(this.mkBtn('杠', COLOR.btnWarn, function () { self.doAction('gang') }))
      if (opts.peng) btns.push(this.mkBtn('碰', COLOR.btnWarn, function () { self.doAction('peng') }))
      btns.push(this.mkBtn('过', COLOR.btnPass, function () { self.doAction('pass') }))
    } else if (st.phase === 'discard' && opts && !opts.liangPending) {
      if (opts.zimo) btns.push(this.mkBtn('自摸胡', COLOR.btnHu, function () { self.onZimo(opts) }))
      if (opts.liang != null) btns.push(this.mkBtn('亮牌', COLOR.btnHu, function () { self.doAction('liang', { tile: opts.liang }) }))
      if (opts.angang != null) btns.push(this.mkBtn('暗杠', COLOR.btnWarn, function () { self.doAction('angang', { tile: opts.angang }) }))
      if (opts.bugang != null) btns.push(this.mkBtn('补杠', COLOR.btnWarn, function () { self2Do('bugang', opts.bugang) }))
    }
  }
  // 暂停（有人离开等待补位）：操作按钮全部冻结，房主可补位/恢复，所有人可邀请
  if (st && st.phase !== 'over' && this.room.suspended && this.mySeat >= 0) {
    if (isOwner) {
      if (!seatsFull) {
        btns.push(this.mkBtn('添加 AI', COLOR.btn, function () {
          self.adapter.addBot().catch(function (e) { widget.toast(e.message) })
        }))
      } else {
        btns.push(this.mkBtn('继续游戏', COLOR.btnHu, function () {
          self.adapter.resume().catch(function (e) { widget.toast(e.message) })
        }))
      }
    }
    btns.push(this.mkBtn('邀请好友', COLOR.btnWarn, function () { self.inviteFriends() }))
  }
  if (st && st.phase === 'over') {
    btns.push(this.mkBtn('查看结算', COLOR.btn, function () { self.showResult = true }))
    if (isOwner && !this.room.finished) {
      btns.push(this.mkBtn('下一局', COLOR.btnWarn, function () {
        self.adapter.next().catch(function (e) { widget.toast(e.message) })
      }))
    }
    if (this.adapter.mode === 'cloud') {
      if (!this.room.finished) {
        btns.push(this.mkBtn('返回房间', COLOR.btnPass, function () {
          var RoomScene = require('./room.js')
          self.main.switchScene(RoomScene)
        }))
      }
    } else {
      btns.push(this.mkBtn('返回菜单', COLOR.btnPass, function () { self.exitToMenu() }))
    }
  }
  // 布局：底部一行，靠右对齐（左侧留给我的副露）
  var W = this.main.screenW
  var bw = 66
  var bh = 38
  var gap = 8
  var total = btns.length * bw + (btns.length - 1) * gap
  var x0 = Math.max(8, W - 8 - total)
  for (var i = 0; i < btns.length; i++) {
    btns[i].setRect(x0 + i * (bw + gap), this.btnY(), bw, bh)
  }
  this.buttons = btns

  function self2Do(type, tile) {
    self.doAction(type, { tile: tile })
  }
}

GameScene.prototype.doAction = function (type, payload) {
  var self = this
  if (this.pendingAction) return
  this.pendingAction = type
  this.adapter.action(type, payload).catch(function (e) {
    widget.toast(e.message || '操作失败')
  }).then(function () {
    self.pendingAction = null
  })
}

/** 点自摸胡：存在多种得分不同的合法分解时，先弹出选择层 */
GameScene.prototype.onZimo = function (opts) {
  var shapes = (opts && opts.shapes) || []
  var perSet = {}
  for (var i = 0; i < shapes.length; i++) perSet[shapes[i].per] = true
  if (Object.keys(perSet).length > 1) {
    // 同分只留一个代表，确认后带引擎分解下标发送
    var seen = {}
    var options = []
    for (var k = 0; k < shapes.length; k++) {
      if (seen[shapes[k].per]) continue
      seen[shapes[k].per] = true
      options.push(shapes[k])
    }
    this.winChooser = options
    return
  }
  this.doAction('zimo')
}

GameScene.prototype.shapeLabel = function (sh) {
  if (sh.type === 'sevenpairs') return '七小对 · 每家 ' + sh.per + ' 分'
  var sp = sh.specialTypes && sh.specialTypes.length ? '含' + sh.specialTypes.join('、') : '无特殊套'
  return sp + ' · 每家 ' + sh.per + ' 分'
}

// ---------------- 交互 ----------------

GameScene.prototype.now = function () {
  return Date.now() + this.timeOffset
}

GameScene.prototype.onTouch = function (phase, x, y) {
  if (phase === 'start') return this.onPressStart(x, y)
  if (phase === 'move') return this.onPressMove(x, y)
  if (phase === 'cancel') {
    this.press = null
    this.drag = null
    return
  }
  // end
  var d = this.drag
  this.press = null
  if (d && d.dragging) {
    this.commitDrag(d)
    return
  }
  this.drag = null
  // 结算面板：点击面板外关闭
  if (this.showResult && this.room && this.room.state && this.room.state.phase === 'over') {
    var p = this.resultPanelRect()
    if (x < p.x || x > p.x + p.w || y < p.y || y > p.y + p.h) {
      this.showResult = false
      return
    }
  }
  // 胡牌分解选择弹层：模态，点选项结算、点取消收起
  if (this.winChooser) {
    for (var ci = 0; ci < this.chooserBtns.length; ci++) {
      var cb = this.chooserBtns[ci]
      if (x >= cb.x && x <= cb.x + cb.w && y >= cb.y && y <= cb.y + cb.h) {
        var opt = cb.opt
        this.winChooser = null
        this.doAction('zimo', { option: opt.idx })
        return
      }
    }
    var cc = this.chooserCancel
    if (cc && x >= cc.x && x <= cc.x + cc.w && y >= cc.y && y <= cc.y + cc.h) {
      this.winChooser = null
      return
    }
    return // 模态层吞掉其他点击
  }
  for (var i = 0; i < this.buttons.length; i++) {
    var b = this.buttons[i]
    if (b.contains(x, y)) { b.fire(); return }
  }
  if (this.exitBtn.contains(x, y)) { this.exitBtn.fire(); return }
  // 放大镜热区：点放大镜打出选中的那张牌
  var st0 = this.room && this.room.state
  if (st0 && st0.phase === 'discard' && st0.turn === this.mySeat) {
    var mr = this.magnifierRect()
    if (mr && x >= mr.x && x <= mr.x + mr.w && y >= mr.y && y <= mr.y + mr.h + 22) {
      if (Date.now() - (this.selectTime || 0) < 280) return // 防双击误触
      this.optimistic = { tile: this.selectedId, until: Date.now() + 1500 }
      var tileId = this.selectedId
      this.selectedId = -1
      this.doAction('discard', { tile: tileId })
      return
    }
  }
  // 手牌
  var st = this.room && this.room.state
  if (!st || st.phase !== 'discard' || st.turn !== this.mySeat) return
  for (var k = 0; k < this.handZones.length; k++) {
    var z = this.handZones[k]
    if (x >= z.x && x <= z.x + z.w && y >= z.y - 16 && y <= z.y + z.h) {
      if (this.selectedId === z.id) {
        // 第二次点击出牌；刚选中 280ms 内的连点视为双击误触，忽略
        if (Date.now() - (this.selectTime || 0) < 280) return
        this.optimistic = { tile: z.id, until: Date.now() + 1500 }
        this.selectedId = -1
        this.doAction('discard', { tile: z.id })
      } else {
        this.selectedId = z.id
        this.selectTime = Date.now()
      }
      return
    }
  }
  this.selectedId = -1
}

// ---------------- 手牌拖拽排序 ----------------

GameScene.prototype.onPressStart = function (x, y) {
  var st = this.room && this.room.state
  if (!st || st.phase === 'over' || this.mySeat < 0) return
  for (var i = 0; i < this.handZones.length; i++) {
    var z = this.handZones[i]
    if (x >= z.x && x <= z.x + z.w && y >= z.y - 16 && y <= z.y + z.h) {
      this.press = { id: z.id, x: x, y: y }
      return
    }
  }
}

GameScene.prototype.onPressMove = function (x, y) {
  var p = this.press
  if (!p) return
  if (!this.drag) {
    if (Math.abs(x - p.x) < 10 && Math.abs(y - p.y) < 10) return
    // 开始拖拽：自定义排序从此接管，以当前展示顺序初始化
    this.drag = { id: p.id, x: x, y: y, index: -1, dragging: true }
    if (!this.myOrder) this.myOrder = this.currentDisplay().slice()
  }
  this.drag.x = x
  this.drag.y = y
  this.drag.index = this.dragInsertIndex(x)
}

/** 拖拽牌应插入到（去掉它之后的）第几个空档 */
GameScene.prototype.dragInsertIndex = function (x) {
  var disp = this.currentDisplay()
  var list = []
  for (var i = 0; i < disp.length; i++) {
    if (disp[i] !== this.drag.id) list.push(disp[i])
  }
  var slots = this.handSlots(list, this.layout())
  var idx = 0
  for (var k = 0; k < slots.length; k++) {
    if (x > slots[k].x + slots[k].w / 2) idx = k + 1
  }
  return idx
}

GameScene.prototype.commitDrag = function (d) {
  this.drag = null
  if (!this.myOrder) return
  var from = this.myOrder.indexOf(d.id)
  if (from < 0) return
  this.myOrder.splice(from, 1)
  var to = Math.max(0, Math.min(this.myOrder.length, d.index))
  this.myOrder.splice(to, 0, d.id)
}

/** 当前手牌展示顺序：自定义排序优先，否则按花色大小排序（万→筒→条→字，同种牌必相邻） */
GameScene.prototype.currentDisplay = function () {
  var st = this.room && this.room.state
  if (!st || this.mySeat < 0) return []
  var raw = st.hands[this.mySeat] || []
  if (this.myOrder && this.myOrder.length === raw.length && sameMultiset(this.myOrder, raw)) {
    return this.myOrder.slice()
  }
  return core.sortTiles(raw)
}

function sameMultiset(a, b) {
  if (a.length !== b.length) return false
  var x = a.slice().sort(function (p, q) { return p - q })
  var y = b.slice().sort(function (p, q) { return p - q })
  for (var i = 0; i < x.length; i++) {
    if (x[i] !== y[i]) return false
  }
  return true
}

/** 新摸的牌插到同种牌最后一张的后面（用户手动顺序保持不变，新牌自动归位）；无同类则追加末尾 */
function insertNearKind(order, id) {
  var idx = core.countIndex(id)
  var at = -1
  for (var i = 0; i < order.length; i++) {
    if (core.countIndex(order[i]) === idx) at = i
  }
  if (at < 0) order.push(id)
  else order.splice(at + 1, 0, id)
}

GameScene.prototype.confirmExit = function () {
  var main = this.main
  var adapter = this.adapter
  widget.modal({
    title: '退出',
    content: adapter.mode === 'cloud' ? '退出后对局将暂停，等待添加 AI 或好友补位后才能继续，确定吗？' : '确定要退出单机对局吗？',
  }).then(function (res) {
    if (!res.confirm) return
    var MenuScene = require('./menu.js')
    main.adapter = null
    main.switchScene(MenuScene)
    adapter.destroy()
    adapter.leave().catch(function () {})
  })
}

/** 被房主移出：提示后回菜单（座位已没了，不走 leave） */
GameScene.prototype.exitOnKicked = function () {
  var main = this.main
  var adapter = this.adapter
  main.adapter = null
  this.adapter = null
  this.destroy()
  adapter.destroy()
  widget.modal({ title: '已移出', content: '房主已将你请出房间。如需返回，可在主菜单输入房间号重新加入' }).then(function () {
    var MenuScene = require('./menu.js')
    main.switchScene(MenuScene)
  })
}

GameScene.prototype.exitToMenu = function () {
  var main = this.main
  var MenuScene = require('./menu.js')
  var adapter = this.adapter
  main.adapter = null
  main.switchScene(MenuScene)
  adapter.destroy()
}

/** 暂停补位时的拉人分享（与房间场景一致） */
GameScene.prototype.inviteFriends = function () {
  try {
    wx.shareAppMessage({
      title: '来打麻将！房间号 ' + this.adapter.code,
      query: 'room=' + this.adapter.code,
    })
  } catch (e) {
    widget.toast('当前环境不支持分享')
  }
}

/** 被动感知房间解散（墓碑快照/文档被删）：提示后回菜单 */
GameScene.prototype.exitOnDissolved = function () {
  var main = this.main
  var MenuScene = require('./menu.js')
  var adapter = this.adapter
  main.adapter = null
  this.adapter = null
  this.destroy()
  adapter.destroy()
  widget.toast('房间已解散')
  main.switchScene(MenuScene)
}

/** 终局倒计时：到点调解散（幂等）并各自回菜单 */
GameScene.prototype.updateDissolve = function () {
  var room = this.room
  if (!room || !room.finished || room.dissolved || this._dissolvedHandled) return
  if (this.now() < (room.dissolveAt || 0)) return
  this._dissolvedHandled = true
  var main = this.main
  if (this.adapter.dissolve) this.adapter.dissolve()
  this.exitToMenu()
  widget.toast('10 局已打完，房间解散')
}

// ---------------- tick 驱动 ----------------

GameScene.prototype.tick = function () {
  var st = this.room && this.room.state
  if (!st || st.phase === 'over') return
  if (!engine.needsTick(this.room, this.now())) return
  if (Date.now() - this.lastTickSend > 600) {
    this.lastTickSend = Date.now()
    this.adapter.action('tick').catch(function () {})
  }
  // 自己的出牌回合最后 5 秒滴答提醒（整秒变化播一声；抢牌阶段不播，别人的紧张感不吵自己）
  if (st.phase === 'discard' && st.turn === this.mySeat && st.turnDeadline) {
    var secs = Math.ceil(Math.max(0, st.turnDeadline - this.now()) / 1000)
    if (secs <= 5 && secs !== this._lastCountSec) {
      this._lastCountSec = secs
      audio.play('tickd')
    }
  }
}

// ---------------- 布局 ----------------

GameScene.prototype.layout = function () {
  if (this._lay) return this._lay
  var W = this.main.screenW
  var H = this.main.screenH
  // 横屏牌桌：手牌大而居中，左右家竖排牌背贴边，桌面中央留给弃牌/牌墙
  var tileW = Math.min(52, Math.floor((W - 16) / 12))
  var L = {
    W: W, H: H,
    tileW: tileW,
    tileH: Math.round(tileW * 1.45),
    backW: Math.max(14, Math.round(tileW * 0.33)),
    disW: Math.max(24, Math.round(tileW * 0.5)),
    topBarH: 30,
  }
  L.backH = Math.round(L.backW * 1.4)
  L.disH = Math.round(L.disW * 1.4)
  L.meldW = Math.max(22, Math.round(L.disW * 0.92)) // 副露牌（真机反馈 21px 看不清碰/杠了什么）
  L.meldH = Math.round(L.meldW * 1.4)
  // 点选放大镜：选中牌上方浮出的 2 倍大预览
  L.magW = Math.round(L.tileW * 2.05)
  L.magH = Math.round(L.tileH * 2.05)
  L.handY = H - L.tileH - 6
  this._lay = L
  return L
}

/** 放大镜位置：水平对准选中牌露出区的中心，浮在手牌上方 */
GameScene.prototype.magnifierRect = function () {
  if (this.selectedId < 0 || !this.handZones.length) return null
  var L = this.layout()
  var z = null
  for (var i = 0; i < this.handZones.length; i++) {
    if (this.handZones[i].id === this.selectedId) { z = this.handZones[i]; break }
  }
  if (!z) return null
  var cx = z.x + Math.min(z.w, L.tileW) / 2
  var x = Math.max(4, Math.min(cx - L.magW / 2, L.W - L.magW - 4))
  var y = L.handY - 16 - 20 - L.magH
  return { x: x, y: y, w: L.magW, h: L.magH }
}

GameScene.prototype.btnY = function () {
  return this.layout().handY - 44
}

GameScene.prototype.meldY = function () {
  // 我的副露：左下角一行，与按钮（靠右）同排
  var L = this.layout()
  return L.handY - L.meldH - 4
}

/** 相对座位：0=我 1=右手 2=对面 3=左手 */
GameScene.prototype.rel = function (seat) {
  return (seat - this.mySeat + 4) % 4
}

GameScene.prototype.seatName = function (seat) {
  var p = this.room.seats[seat]
  return p ? (p.nickname || '玩家') : '—'
}

GameScene.prototype.resultPanelRect = function () {
  var L = this.layout()
  var pw = Math.min(360, L.W - 28)
  var ph = Math.min(L.H * 0.86, 440)
  return { x: (L.W - pw) / 2, y: (L.H - ph) / 2, w: pw, h: ph }
}

// ---------------- 渲染 ----------------

GameScene.prototype.render = function (ctx, now) {
  if (!this.room) return
  var L = this.layout()
  var st = this.room.state

  this.renderTable(ctx, L)
  this.renderTopBar(ctx, L)
  if (!st) {
    widget.drawText(ctx, '等待对局开始…', L.W / 2, L.H * 0.45, { size: 15, color: COLOR.textDim, align: 'center' })
    return
  }

  for (var s = 0; s < 4; s++) {
    this.renderOpponent(ctx, L, s, now)
  }
  this.renderWallStacks(ctx, L, now)
  this.renderDiscards(ctx, L, now)
  this.renderCenterPanel(ctx, L)
  this.renderMelds(ctx, L, now)
  this.renderHand(ctx, L, now)
  this.updateDissolve()
  this.renderSuspended(ctx, L, st)
  this.renderButtons(ctx, L, st)
  this.renderChooser(ctx, L, st)
  this.renderCountdown(ctx, L, st)
  this.renderStatus(ctx, L, st)
  this.renderBanner(ctx, L, now)
  if (st.phase === 'over' && this.showResult) this.renderResult(ctx, L, now)
}

// ---------------- 桌面背景（雀魂风：木框 + 深色绒面 + 金线花纹，整幅离屏缓存） ----------------

var TABLE_FRAME = 16 // 木质边框宽

/** 木框：暖棕渐变 + 确定性波浪木纹 */
function drawWoodFrame(ctx, W, H) {
  var g = ctx.createLinearGradient(0, 0, W, H)
  g.addColorStop(0, '#5a3a1e')
  g.addColorStop(0.5, '#4c3118')
  g.addColorStop(1, '#3a2412')
  ctx.fillStyle = g
  ctx.fillRect(0, 0, W, H)
  ctx.lineWidth = 1
  for (var i = 0; i < 24; i++) {
    var wob = Math.sin(i * 12.9898) * 0.5 + 0.5
    var yy = (i + 0.5) * (H / 24)
    ctx.strokeStyle = wob > 0.5
      ? 'rgba(255, 224, 176, ' + (0.03 + wob * 0.04).toFixed(3) + ')'
      : 'rgba(26, 14, 5, ' + (0.04 + wob * 0.05).toFixed(3) + ')'
    ctx.beginPath()
    ctx.moveTo(0, yy)
    for (var x2 = 44; x2 <= W + 44; x2 += 44) {
      ctx.lineTo(x2, yy + Math.sin(x2 / 52 + i * 1.7) * 3)
    }
    ctx.stroke()
  }
}

/** 内场：深色绒面 + 边缘压暗 + 框内缘高光/暗缝 */
function drawTableField(ctx, W, H) {
  var f = TABLE_FRAME
  var g = ctx.createLinearGradient(0, 0, 0, H)
  g.addColorStop(0, '#2d2113')
  g.addColorStop(0.45, '#221709')
  g.addColorStop(1, '#150d05')
  widget.rrPath(ctx, f, f, W - f * 2, H - f * 2, 10)
  ctx.fillStyle = g
  ctx.fill()
  ctx.save()
  widget.rrPath(ctx, f, f, W - f * 2, H - f * 2, 10)
  ctx.clip()
  var vg = ctx.createRadialGradient(W / 2, H * 0.45, Math.min(W, H) * 0.18, W / 2, H * 0.45, Math.max(W, H) * 0.6)
  vg.addColorStop(0, 'rgba(0, 0, 0, 0)')
  vg.addColorStop(1, 'rgba(0, 0, 0, 0.5)')
  ctx.fillStyle = vg
  ctx.fillRect(0, 0, W, H)
  ctx.restore()
  widget.rrPath(ctx, f - 1, f - 1, W - (f - 1) * 2, H - (f - 1) * 2, 11)
  ctx.strokeStyle = 'rgba(255, 214, 150, 0.16)'
  ctx.lineWidth = 1.5
  ctx.stroke()
  widget.rrPath(ctx, f + 1, f + 1, W - (f + 1) * 2, H - (f + 1) * 2, 9)
  ctx.strokeStyle = 'rgba(0, 0, 0, 0.55)'
  ctx.lineWidth = 1
  ctx.stroke()
}

/** 中央金线花纹（大四瓣花 + 双菱形），永远画在牌层之下 */
function drawTableEmblem(ctx, W, H) {
  var cx = W / 2
  var cy = H * 0.45
  var R = Math.min(W, H) * 0.3
  ctx.save()
  ctx.translate(cx, cy)
  ctx.strokeStyle = 'rgba(207, 172, 96, 0.13)'
  ctx.lineWidth = 1.5
  for (var i = 0; i < 4; i++) {
    var a = i * Math.PI / 2
    ctx.beginPath()
    ctx.arc(Math.cos(a) * R * 0.62, Math.sin(a) * R * 0.62, R * 0.62, 0, Math.PI * 2)
    ctx.stroke()
  }
  ctx.beginPath()
  ctx.moveTo(0, -R)
  ctx.lineTo(R, 0)
  ctx.lineTo(0, R)
  ctx.lineTo(-R, 0)
  ctx.closePath()
  ctx.stroke()
  var r2 = R * 0.52
  ctx.beginPath()
  ctx.moveTo(0, -r2)
  ctx.lineTo(r2, 0)
  ctx.lineTo(0, r2)
  ctx.lineTo(-r2, 0)
  ctx.closePath()
  ctx.stroke()
  ctx.beginPath()
  ctx.arc(0, 0, R * 0.09, 0, Math.PI * 2)
  ctx.stroke()
  ctx.restore()
}

/** 整幅桌面只画一次缓存成离屏画布，每帧 drawImage */
GameScene.prototype.renderTable = function (ctx, L) {
  var dpr = this.main.dpr || 1
  var key = L.W + 'x' + L.H + '|' + dpr
  if (this._tableKey !== key) {
    this._tableKey = key
    this._tableImg = null
    try {
      var cv = wx.createCanvas()
      cv.width = Math.round(L.W * dpr)
      cv.height = Math.round(L.H * dpr)
      var c2 = cv.getContext('2d')
      c2.setTransform(dpr, 0, 0, dpr, 0, 0)
      drawWoodFrame(c2, L.W, L.H)
      drawTableField(c2, L.W, L.H)
      drawTableEmblem(c2, L.W, L.H)
      this._tableImg = cv
    } catch (e) {
      this._tableImg = null
    }
  }
  if (this._tableImg) {
    ctx.drawImage(this._tableImg, 0, 0, this._tableImg.width, this._tableImg.height, 0, 0, L.W, L.H)
  } else {
    // 离屏画布不可用时逐帧直接画（保证功能不劣化）
    drawWoodFrame(ctx, L.W, L.H)
    drawTableField(ctx, L.W, L.H)
    drawTableEmblem(ctx, L.W, L.H)
  }
}

GameScene.prototype.renderTopBar = function (ctx, L) {
  this.exitBtn.draw(ctx, false)
  var ad = this.adapter
  var st = this.room.state
  var parts = []
  if (this.mySeat >= 0) {
    var me = '我·' + WIND_CHARS[this.mySeat]
    if (st && st.dealer === this.mySeat && st.dealerStreak >= 2) me += ' 连庄×' + st.dealerStreak
    parts.push(me)
  }
  if (ad.mode === 'cloud') parts.push('房间 ' + ad.code)
  parts.push('第 ' + (this.room.gamesPlayed || 1) + ' 局')
  if (this.main.netDown) parts.push('⚠ 离线') // 断网时操作只会静默失败，顶栏挂个常驻标记
  widget.drawText(ctx, parts.join('  ·  '), L.W / 2, 17, { size: 13, color: COLOR.textDim, align: 'center' })
}

/** 对手座位（rel 1/2/3）。横屏：对面在上方居中，左右家贴边竖排牌背；风位标统一缀在名字牌上 */
GameScene.prototype.renderOpponent = function (ctx, L, seat, now) {
  var rel = this.rel(seat)
  if (rel === 0) return
  var st = this.room.state
  var p = this.room.seats[seat]
  var isTurn = st.phase !== 'over' && st.turn === seat
  var streakTag = seat === st.dealer && st.dealerStreak >= 2 ? ' 连庄×' + st.dealerStreak : ''
  var name = WIND_CHARS[seat] + ' · ' + this.seatName(seat) + (p && p.isBot ? ' [AI]' : '') +
    (seat === st.dealer ? ' ✦' : '') + streakTag
  var backs = st.hands[seat].length
  var plateW = Math.min(170, L.W * 0.28)
  var plateH = 24

  if (rel === 2) {
    // 对面：名字牌居中，牌背一排在下方，副露其下居中
    var backsTotal = backs * L.backW * 0.72 + L.backW * 0.22
    var bx = L.W / 2 - backsTotal / 2
    var by = L.topBarH + 30
    this.drawPlate(ctx, L.W / 2 - plateW / 2, L.topBarH + 2, plateW, plateH, name, isTurn, 'center', seat)
    for (var i = 0; i < backs; i++) {
      drawTile(ctx, 0, bx + i * L.backW * 0.72, by, L.backW, L.backH, { back: true })
    }
    if (st.declared && st.declared[seat]) {
      drawTile(ctx, st.declared[seat].tile, bx + backs * L.backW * 0.72 + 4, by, L.backW, L.backH, { highlight: true })
    }
    if (st.melds[seat].length) {
      this.drawMeldGroup(ctx, st.melds[seat], L.W / 2, by + L.backH + 6, L, 'center',
        { flash: this.meldFlashOn(seat, now), now: now })
    }
  } else {
    // 左右家：名字牌贴角，副露一行在名牌下方朝桌心生长，牌背竖排贴边
    var isLeft = rel === 3
    var px = isLeft ? 4 : L.W - 4 - L.backH
    var py = L.topBarH + 92
    var align = isLeft ? 'left' : 'right'
    this.drawPlate(ctx, isLeft ? 4 : L.W - 4 - plateW, 60, plateW, plateH, name, isTurn, align, seat)
    if (st.melds[seat].length) {
      this.drawMeldGroup(ctx, st.melds[seat], isLeft ? 6 : L.W - 6, L.topBarH + 56, L, align,
        { flash: this.meldFlashOn(seat, now), now: now })
    }
    var step = L.backW * 0.72
    for (var k = 0; k < backs; k++) {
      drawTile(ctx, 0, px, py + k * step, L.backW, L.backH, { back: true, rotate: isLeft ? Math.PI / 2 : -Math.PI / 2 })
    }
    var dec = st.declared && st.declared[seat]
    if (dec) {
      // 亮牌张贴在牌背列末端内侧，避免与角落牌墙摞叠压
      var decX = isLeft ? px + L.backH + 2 : px - L.backW - 2
      drawTile(ctx, dec.tile, decX, py + Math.max(0, backs - 1) * step, L.backW, L.backH, { highlight: true })
    }
  }
}

GameScene.prototype.drawPlate = function (ctx, x, y, w, h, name, active, align, seat) {
  widget.drawPanel(ctx, x, y, w, h, {
    radius: h / 2,
    fill: active ? 'rgba(240, 198, 116, 0.25)' : 'rgba(0,0,0,0.42)',
    stroke: active ? COLOR.gold : 'rgba(255,255,255,0.16)',
  })
  var tx = align === 'left' ? x + 8 : align === 'right' ? x + w - 8 : x + w / 2
  var tAlign = align === 'left' ? 'left' : align === 'right' ? 'right' : 'center'
  // 圆形头像（异步加载，加载完成后后续帧自然刷新）；无头像只显名字
  var p = seat >= 0 ? this.room.seats[seat] : null
  if (p && !p.isBot && p.openid) {
    // 真人座位：开放数据域的微信真实头像（子域未出图时下面留灰底圈）
    var ar = h / 2 - 3
    var acx = align === 'right' ? x + w - h / 2 : x + h / 2
    ctx.beginPath()
    ctx.arc(acx, y + h / 2, ar, 0, Math.PI * 2)
    ctx.fillStyle = 'rgba(255,255,255,0.14)'
    ctx.fill()
    avatars.drawSeatAvatar(ctx, seat, acx - ar, y + 3, ar * 2)
    ctx.beginPath()
    ctx.arc(acx, y + h / 2, ar, 0, Math.PI * 2)
    ctx.strokeStyle = active ? COLOR.gold : 'rgba(255,255,255,0.35)'
    ctx.lineWidth = 1
    ctx.stroke()
    tx = align === 'right' ? acx - ar - 6 : acx + ar + 6
    tAlign = align === 'right' ? 'right' : 'left'
  } else {
    var img = p && p.avatar ? this.main.getAvatar(p.avatar) : null
    if (img) {
      var ar2 = h / 2 - 3
      var acx2 = align === 'right' ? x + w - h / 2 : x + h / 2
      ctx.save()
      ctx.beginPath()
      ctx.arc(acx2, y + h / 2, ar2, 0, Math.PI * 2)
      ctx.clip()
      ctx.drawImage(img, acx2 - ar2, y + h / 2 - ar2, ar2 * 2, ar2 * 2)
      ctx.restore()
      ctx.beginPath()
      ctx.arc(acx2, y + h / 2, ar2, 0, Math.PI * 2)
      ctx.strokeStyle = active ? COLOR.gold : 'rgba(255,255,255,0.35)'
      ctx.lineWidth = 1
      ctx.stroke()
      tx = align === 'right' ? acx2 - ar2 - 6 : acx2 + ar2 + 6
      tAlign = align === 'right' ? 'right' : 'left'
    }
  }
  widget.drawText(ctx, name, tx, y + h / 2, {
    size: 13,
    color: active ? COLOR.gold : COLOR.text,
    align: tAlign,
  })
}

/**
 * 一名玩家的碰/杠副露：每张牌错开排列、清晰可见（不再堆叠）。
 * align: 'left' | 'right' | 'center'；opts.vertical=true 每副单独一行向下罗列；
 * opts.reveal=true 亮出暗杠牌面（只有自己看自己的暗杠，别人看 4 张背面）；
 * opts.flash+opts.now：最新那副碰/杠画金框呼吸高亮，标出「谁、刚做了什么」
 */
GameScene.prototype.drawMeldGroup = function (ctx, melds, x, y, L, align, opts) {
  opts = opts || {}
  var tw = L.meldW
  var th = L.meldH
  var gap = 2
  if (opts.vertical) {
    var yy = y
    for (var i = 0; i < melds.length; i++) {
      this.drawOneMeld(ctx, melds[i], x, yy, tw, th, gap, align === 'right', opts.reveal)
      yy += th + 5
    }
    return
  }
  var wAll = 0
  for (var m = 0; m < melds.length; m++) {
    wAll += (melds[m].type === 'peng' ? 3 : 4) * (tw + gap) - gap + 6
  }
  var sx = align === 'right' ? x - wAll : align === 'center' ? x - wAll / 2 : x
  for (var m2 = 0; m2 < melds.length; m2++) {
    var gw = (melds[m2].type === 'peng' ? 3 : 4) * (tw + gap) - gap
    if (opts.flash && m2 === melds.length - 1) {
      ctx.save()
      ctx.globalAlpha = 0.55 + 0.35 * Math.sin((opts.now || 0) / 160)
      ctx.strokeStyle = COLOR.highlight
      ctx.lineWidth = 2
      widget.rrPath(ctx, sx - 4, y - 4, gw + 8, th + 8, 6)
      ctx.stroke()
      ctx.restore()
    }
    sx = this.drawOneMeld(ctx, melds[m2], sx, y, tw, th, gap, false, opts.reveal) + 6
  }
}

/** 画一副碰/杠（暗杠只有本人亮牌面，别人看 4 张背面），返回结束 x */
GameScene.prototype.drawOneMeld = function (ctx, meld, x, y, tw, th, gap, rightAlign, reveal) {
  var cnt = meld.type === 'peng' ? 3 : 4
  var wAll = cnt * (tw + gap) - gap
  var sx = rightAlign ? x - wAll : x
  for (var k = 0; k < cnt; k++) {
    var isBack = meld.type === 'angang' && !reveal
    drawTile(ctx, meld.tile, sx + k * (tw + gap), y, tw, th, { back: isBack })
  }
  return rightAlign ? x : sx + wAll
}

/** 副露到位 1.6 秒内：该座位最新副露高亮（配合横幅解决「谁碰/杠了」） */
GameScene.prototype.meldFlashOn = function (seat, now) {
  return !!this.meldFlash && this.meldFlash.seat === seat && now < this.meldFlash.until
}

GameScene.prototype.discardArea = function (L, rel) {
  if (rel === 0) {
    // 我的弃牌：桌心下方居中，向上生长
    var cols = 8
    return {
      x: L.W / 2 - cols * L.disW / 2,
      y: this.btnY() - 12 - L.disH,
      cols: cols, dirX: 1, dirY: -1,
    }
  }
  if (rel === 2) {
    // 对面弃牌：副露行之下居中，向下生长
    var cols2 = 10
    return {
      x: L.W / 2 - cols2 * L.disW / 2,
      y: L.topBarH + 100,
      cols: cols2, dirX: 1, dirY: 1,
    }
  }
  // 左右家弃牌：牌背列内侧，向下生长（列加宽到 6，行数变少，给加大的副露行让出高度）
  var isLeft = rel === 3
  var cols3 = 6
  return {
    x: isLeft ? L.backH + 30 : L.W - L.backH - 30 - cols3 * L.disW,
    y: L.topBarH + 94,
    cols: cols3, dirX: 1, dirY: 1,
  }
}

GameScene.prototype.renderDiscards = function (ctx, L, now) {
  var st = this.room.state
  var pulse = 0.5 + 0.5 * Math.sin(now / 180)
  for (var s = 0; s < 4; s++) {
    var rel = this.rel(s)
    var tiles = st.discards[s]
    var area = this.discardArea(L, rel)
    // 乐观出牌：刚点出的牌先画到自己的弃牌堆
    if (this.optimistic && rel === 0) {
      var n0 = tiles.length
      drawTile(ctx, this.optimistic.tile,
        area.x + (n0 % area.cols) * L.disW * area.dirX,
        area.y + Math.floor(n0 / area.cols) * L.disH * area.dirY,
        L.disW, L.disH, { highlight: true })
    }
    if (!tiles.length) continue
    for (var i = 0; i < tiles.length; i++) {
      var row = Math.floor(i / area.cols)
      var col = i % area.cols
      var x = area.x + col * L.disW * area.dirX
      var y = area.y + row * L.disH * area.dirY
      drawTile(ctx, tiles[i], x, y, L.disW, L.disH)
    }
  }
  // 最后一打的牌加呼吸光圈（乐观出牌期间让位给新打出的那张）
  if (st.lastDiscard && !this.optimistic) {
    var rel0 = this.rel(st.lastDiscard.seat)
    var a0 = this.discardArea(L, rel0)
    var n = st.discards[st.lastDiscard.seat].length
    var r = Math.floor((n - 1) / a0.cols)
    var c = (n - 1) % a0.cols
    var lx = a0.x + c * L.disW * a0.dirX
    var ly = a0.y + r * L.disH * a0.dirY
    ctx.save()
    ctx.globalAlpha = 0.25 + 0.35 * pulse
    ctx.strokeStyle = COLOR.highlight
    ctx.lineWidth = 2
    ctx.strokeRect(lx - 2, ly - 2, L.disW + 4, L.disH + 4)
    ctx.restore()
  }
}

/** 中央信息牌（雀魂风）：庄家风位 + 局数 + 残牌数，画在弃牌层之上保持可读 */
var HAND_CN = ['一', '二', '三', '四', '五', '六', '七', '八', '九', '十']

GameScene.prototype.renderCenterPanel = function (ctx, L) {
  var st = this.room.state
  if (st.phase === 'over') return
  var w = 132
  var h = 52
  var x = L.W / 2 - w / 2
  var y = L.H / 2 - h / 2 // 正中央悬浮（覆盖桌心花纹）
  widget.drawPanel(ctx, x, y, w, h, {
    radius: 9,
    fill: 'rgba(13, 9, 5, 0.78)',
    stroke: 'rgba(212, 175, 95, 0.55)',
  })
  // 庄家风位小方块
  var sq = 22
  var sx = x + 10
  var sy = y + (h - sq) / 2
  widget.drawPanel(ctx, sx, sy, sq, sq, {
    radius: 4, fill: 'rgba(240, 198, 116, 0.16)', stroke: 'rgba(212, 175, 95, 0.4)',
  })
  widget.drawText(ctx, WIND_CHARS[st.dealer % 4], sx + sq / 2, sy + sq / 2 + 1, { size: 14, color: COLOR.gold, align: 'center' })
  // 右侧文字列：局数（中文数字）/ 剩余牌数
  var tx = x + 40 + (w - 50) / 2
  var hn = this.room.gamesPlayed || 1
  widget.drawText(ctx, '第 ' + (HAND_CN[hn - 1] || hn) + ' 局', tx, y + 17, { size: 14, color: COLOR.gold, align: 'center' })
  widget.drawText(ctx, '剩余 ' + st.wall.length + ' 张', tx, y + 37, { size: 12, color: COLOR.textDim, align: 'center' })
}

/** 牌墙：四家面前各一摞码放的牌背，开局 0.9 秒逐张码放；风位标在名字牌/顶栏上，摞旁不再另注 */
GameScene.prototype.renderWallStacks = function (ctx, L, now) {
  var st = this.room.state
  if (st.phase === 'over' || !st.wall.length) return
  var total = st.wall.length
  var frac = 1
  if (this.startAt) {
    var t = (Date.now() - this.startAt) / 900
    frac = t >= 1 ? 1 : 1 - (1 - t) * (1 - t) // ease-out
  }
  var shareByRel = [0.3, 0.2, 0.3, 0.2] // 下/右/上/左 各占牌墙的比例
  var tw = 11
  var th = 15
  for (var s = 0; s < 4; s++) {
    var rel = this.rel(s)
    var q = Math.floor(total * shareByRel[rel])
    var maxCols = rel === 0 ? 3 : 4 // 我这摞在弃牌区与左家弃牌列之间，空间窄用 3 列
    var shown = Math.min(Math.ceil(q * frac), maxCols * 4) // 装饰性摞牌：保留开局码放动画
    if (shown <= 0) continue
    var x0, y0
    if (rel === 0) {
      // 我：桌心左下（弃牌区左侧）
      x0 = L.backH + 166
      y0 = this.btnY() - 64
    } else if (rel === 2) {
      // 对面：顶栏右段（信息行右侧）
      x0 = L.W / 2 + 130
      y0 = 8
    } else {
      // 左右家：屏幕下角空位（手牌留有 sidePad 不至此）
      x0 = rel === 3 ? 4 : L.W - 4 - maxCols * tw
      y0 = L.H - 70
    }
    for (var i = 0; i < shown; i++) {
      var row = Math.floor(i / maxCols)
      var col = i % maxCols
      drawTile(ctx, 0, x0 + col * tw, y0 + row * (th - 4), tw, th, { back: true })
    }
  }
}

GameScene.prototype.renderMelds = function (ctx, L, now) {
  if (this.mySeat < 0) return
  var melds = this.room.state.melds[this.mySeat]
  if (!melds.length) return
  // 横屏：我的副露在左下（避开左家牌背列），与右侧按钮同排；自己的暗杠亮牌面
  this.drawMeldGroup(ctx, melds, L.backH + 40, this.meldY(), L, 'left',
    { reveal: true, flash: this.meldFlashOn(this.mySeat, now), now: now })
}

/** 手牌槽位计算：返回 [{id, x, w}]，w 为该牌露出的点击宽度 */
GameScene.prototype.handSlots = function (ids, L) {
  var n = ids.length
  var sidePad = L.backH + 28 // 左右留白，避开左右家的牌背列
  var step = Math.min((L.W - 2 * sidePad - 8 - L.tileW) / Math.max(1, n - 1), L.tileW + 4)
  var totalW = step * (n - 1) + L.tileW
  var x0 = (L.W - totalW) / 2
  var slots = []
  for (var k = 0; k < n; k++) {
    slots.push({
      id: ids[k],
      x: x0 + k * step,
      w: k === n - 1 ? Math.min(L.tileW + 12, L.W - (x0 + k * step) - 1) : Math.min(L.tileW, step + 3),
    })
  }
  return slots
}

GameScene.prototype.renderHand = function (ctx, L, now) {
  var st = this.room.state
  if (this.mySeat < 0) return
  var raw = st.hands[this.mySeat]
  if (!raw || !raw.length) return
  // 展示顺序：自定义排序优先，否则按花色大小排序（同种牌必相邻）
  var display = this.currentDisplay()
  var myTurn = st.phase === 'discard' && st.turn === this.mySeat
  var drawn = myTurn && st.drawnTile != null ? st.drawnTile : -1
  // 自己亮出的那张牌常亮（听牌锁定标记；亮牌待弃牌阶段也亮）
  var myShown = -1
  if (st.liang != null) myShown = st.liang
  else if (st.declared && st.declared[this.mySeat]) myShown = st.declared[this.mySeat].tile
  // 乐观出牌：点下去的牌立刻从手里隐藏，不等服务器回包
  var opt = this.optimistic
  if (opt && Date.now() > opt.until) {
    this.optimistic = null
    opt = null
  }
  var visible = []
  for (var v = 0; v < display.length; v++) {
    if (opt && display[v] === opt.tile) continue
    visible.push(display[v])
  }
  // 拖拽中：被拖的牌离槽，其余牌按插入点腾位
  var dragId = this.drag ? this.drag.id : -1
  var slots
  if (this.drag) {
    var placed = visible.slice()
    var di = placed.indexOf(dragId)
    if (di >= 0) placed.splice(di, 1)
    var at = Math.max(0, Math.min(placed.length, this.drag.index))
    placed.splice(at, 0, dragId)
    slots = this.handSlots(placed, L)
  } else {
    slots = this.handSlots(visible, L)
  }
  var zones = []
  for (var k = 0; k < slots.length; k++) {
    var s = slots[k]
    var id = s.id
    if (id === dragId) continue // 拖拽的牌浮在手指下单独画
    // 选中的牌上浮更多；刚摸的牌呼吸浮动 + 牌底光晕
    var isSel = this.selectedId === id
    var raised = isSel ? 16 : 0
    if (id === drawn && !isSel) {
      var pulse = 0.5 + 0.5 * Math.sin(now / 300)
      raised = 7 + Math.round(3 * pulse)
      var cx = s.x + L.tileW / 2
      var cy = L.handY - raised + L.tileH / 2
      ctx.save()
      ctx.translate(cx, cy)
      ctx.scale(1, L.tileH / L.tileW) // 圆形光晕拉成椭圆贴住牌形
      var gr = ctx.createRadialGradient(0, 0, L.tileW * 0.38, 0, 0, L.tileW * 1.25)
      gr.addColorStop(0, 'rgba(255, 214, 92, ' + (0.30 + 0.24 * pulse).toFixed(3) + ')')
      gr.addColorStop(1, 'rgba(255, 214, 92, 0)')
      ctx.fillStyle = gr
      ctx.fillRect(-L.tileW * 1.25, -L.tileW * 1.25, L.tileW * 2.5, L.tileW * 2.5)
      ctx.restore()
    }
    drawTile(ctx, id, s.x, L.handY - raised, L.tileW, L.tileH, {
      artBias: 0.31,
      highlight: (myTurn && id === drawn) || id === myShown,
    })
    // 点击区 = 该牌实际露出的部分（与视觉一致，杜绝点到邻张）
    zones.push({
      id: id,
      x: s.x,
      y: L.handY,
      w: s.w,
      h: L.tileH,
    })
  }
  // 拖拽中的牌：跟随手指，略放大 + 投影
  if (this.drag) {
    ctx.save()
    ctx.shadowColor = 'rgba(0,0,0,0.45)'
    ctx.shadowBlur = 14
    ctx.shadowOffsetY = 4
    drawTile(ctx, dragId, this.drag.x - L.tileW * 0.6, this.drag.y - L.tileH * 0.6,
      L.tileW * 1.2, L.tileH * 1.2, { highlight: true })
    ctx.restore()
  }
  // 选中牌上方浮出放大镜预览（大目标，点它即可打出）
  var mr = this.drag ? null : this.magnifierRect()
  if (mr) {
    ctx.save()
    ctx.shadowColor = 'rgba(0,0,0,0.45)'
    ctx.shadowBlur = 16
    ctx.shadowOffsetY = 6
    drawTile(ctx, this.selectedId, mr.x, mr.y, mr.w, mr.h, { highlight: true })
    ctx.restore()
    widget.drawText(ctx, '再点一次打出', mr.x + mr.w / 2, mr.y + mr.h + 10, {
      size: 12, color: COLOR.gold, align: 'center',
    })
  }
  this.handZones = zones
  if (myTurn && !this.buttons.length) {
    widget.drawText(ctx, '点击选中，再点一次打出', L.W / 2, L.handY - 26, { size: 12, color: COLOR.textDim, align: 'center' })
  }
}

GameScene.prototype.renderButtons = function (ctx, L, st) {
  for (var i = 0; i < this.buttons.length; i++) {
    var b = this.buttons[i]
    b.disabled = !!this.pendingAction
    b.draw(ctx, false)
  }
}

/** 暂停面板（有人离开等待补位）：遮罩 + 状态说明，按钮由 renderButtons 浮在上层 */
GameScene.prototype.renderSuspended = function (ctx, L, st) {
  if (!this.room.suspended || !st || st.phase === 'over') return
  ctx.fillStyle = 'rgba(0,0,0,0.5)'
  ctx.fillRect(0, 0, L.W, L.H)
  var W = Math.min(360, L.W - 40)
  var H = 168
  var x = (L.W - W) / 2
  var y = (L.H - H) / 2
  widget.drawPanel(ctx, x, y, W, H, {
    radius: 12, fill: 'rgba(26, 19, 12, 0.97)', stroke: 'rgba(240,198,116,0.5)', lineWidth: 1.5,
  })
  widget.drawText(ctx, '对 局 暂 停', L.W / 2, y + 36, { size: 22, color: COLOR.gold, align: 'center' })
  widget.drawText(ctx, '有玩家离开房间，对局已停止', L.W / 2, y + 64, { size: 13, color: COLOR.text, align: 'center' })
  var isOwner = this.adapter.mode === 'local' || this.mySeat === this.room.ownerSeat
  var msg
  var seatsFull = true
  for (var s = 0; s < 4; s++) {
    if (!this.room.seats[s]) { seatsFull = false; break }
  }
  if (seatsFull) {
    msg = isOwner ? '人已凑齐，点击「继续游戏」恢复对局' : '人已凑齐，等待房主继续对局'
  } else {
    msg = isOwner ? '点「添加 AI」补位，或「邀请好友」等人加入' : '等待补位：房主添加 AI 或邀请新玩家'
  }
  widget.drawText(ctx, msg, L.W / 2, y + 88, { size: 12, color: COLOR.textDim, align: 'center' })
  var empties = []
  for (var s2 = 0; s2 < 4; s2++) {
    if (!this.room.seats[s2]) empties.push(this.seatName(s2) === '—' ? '空位' : this.seatName(s2))
  }
  if (empties.length) {
    widget.drawText(ctx, '等待入座：' + empties.join('、'), L.W / 2, y + 112, { size: 12, color: COLOR.gold, align: 'center' })
  }
  widget.drawText(ctx, '离开的朋友从分享卡片或房间号回来，会坐回原座位', L.W / 2, y + 140, {
    size: 11, color: COLOR.textDim, align: 'center',
  })
}

/** 胡牌分解选择弹层（回合结束/对局结束则自动收起） */
GameScene.prototype.renderChooser = function (ctx, L, st) {
  if (!this.winChooser) return
  if (st.phase !== 'discard' || st.turn !== this.mySeat) {
    this.winChooser = null
    return
  }
  var rows = this.winChooser.length
  var W = Math.min(380, L.W - 32)
  var H = 104 + rows * 50 + 36
  var x = (L.W - W) / 2
  var y = (L.H - H) / 2
  widget.drawPanel(ctx, x, y, W, H, {
    radius: 12, fill: 'rgba(26, 19, 12, 0.97)', stroke: 'rgba(240,198,116,0.5)', lineWidth: 1.5,
  })
  widget.drawText(ctx, '这手牌有多种胡法', L.W / 2, y + 24, { size: 15, color: COLOR.gold, align: 'center' })
  widget.drawText(ctx, '选一种分解结算（超时按得分最高的一种）', L.W / 2, y + 44, { size: 11, color: COLOR.textDim, align: 'center' })
  this.chooserBtns = []
  var CN = ['一', '二', '三', '四']
  for (var i = 0; i < rows; i++) {
    var sh = this.winChooser[i]
    var by = y + 60 + i * 50
    widget.drawPanel(ctx, x + 16, by, W - 32, 42, {
      radius: 8, fill: 'rgba(240, 198, 116, 0.10)', stroke: 'rgba(212, 175, 95, 0.45)',
    })
    widget.drawText(ctx, '分解' + (CN[i] || i + 1) + '：' + this.shapeLabel(sh), x + 26, by + 21, {
      size: 13, color: COLOR.text, align: 'left',
    })
    this.chooserBtns.push({ x: x + 16, y: by, w: W - 32, h: 42, opt: sh })
  }
  var cy = y + 60 + rows * 50 + 8
  widget.drawText(ctx, '取消（不胡，继续出牌）', L.W / 2, cy + 14, { size: 12, color: COLOR.textDim, align: 'center' })
  this.chooserCancel = { x: L.W / 2 - 90, y: cy, w: 180, h: 28 }
}

/** 倒计时：进度条+秒数放顶栏（居中偏右，避开右上角系统胶囊按钮） */
GameScene.prototype.renderCountdown = function (ctx, L, st) {
  if (st.phase === 'over' || this.room.suspended) return
  var remain = 0
  var total = 1
  if (st.phase === 'claim' && st.claim) {
    total = engine.RULE.CLAIM_TIME
    remain = Math.max(0, st.claim.deadline - this.now())
  } else if (st.phase === 'discard' && st.turn === this.mySeat) {
    total = engine.RULE.TURN_TIME
    remain = Math.max(0, st.turnDeadline - this.now())
  }
  if (remain <= 0) return
  var bw = 100
  var x0 = 86 // 顶栏左侧（退出按钮之下一段），避开中间信息行与右上角系统胶囊
  var y0 = 30
  var pct = Math.max(0, Math.min(1, remain / total))
  var secs = Math.ceil(remain / 1000)
  var urgent = remain <= 10000
  widget.drawPanel(ctx, x0, y0, bw, 6, { radius: 3, fill: 'rgba(255,255,255,0.15)' })
  widget.drawPanel(ctx, x0, y0, Math.max(2, bw * pct), 6, {
    radius: 3, fill: urgent ? COLOR.danger : COLOR.gold,
  })
  widget.drawText(ctx, secs + 's', x0 - 8, y0 + 3, {
    size: 14, color: urgent ? COLOR.danger : COLOR.gold, align: 'right',
  })
}

GameScene.prototype.renderStatus = function (ctx, L, st) {
  if (st.phase === 'over' || this.room.suspended) return
  // 横屏：状态行与对照表放在按钮行上方居中（按钮靠右、副露靠左，互不遮挡）
  var y = this.btnY() - 12
  if (st.phase === 'claim') {
    if (!this.buttons.length) {
      widget.drawText(ctx, '等待其他玩家响应…', L.W / 2, y, { size: 13, color: COLOR.textDim, align: 'center' })
    }
  } else if (st.turn !== this.mySeat) {
    widget.drawText(ctx, '等待 ' + this.seatName(st.turn) + ' 出牌…', L.W / 2, y, { size: 13, color: COLOR.textDim, align: 'center' })
  } else if (this.tingOptions && this.tingOptions.length) {
    // 亮牌对照表：第一行提示（金），上面两行列打法（推荐在前），带底条保证可读
    widget.drawText(ctx, this.tingText, L.W / 2, y, { size: 12, color: COLOR.gold, align: 'center' })
    var items = this.tingOptions.slice(0, 8)
    for (var ln = 0; ln < 2; ln++) {
      var part = items.slice(ln * 4, ln * 4 + 4)
      if (!part.length) break
      var more = ln === 1 && this.tingOptions.length > 8 ? ' …' : ''
      var text = part.map(function (op) {
        return '打' + core.tileName(op.discard) + '听' + waitsLabel(op.waits)
      }).join('　') + more
      var lineW = Math.min(L.W - 20, part.length * 100 + 14)
      widget.drawPanel(ctx, (L.W - lineW) / 2, y - 52 - ln * 20, lineW, 20, {
        radius: 9, fill: 'rgba(0, 0, 0, 0.45)',
      })
      widget.drawText(ctx, text, L.W / 2, y - 42 - ln * 20, {
        size: 12, color: COLOR.textDim, align: 'center',
      })
    }
  } else if (this.tingText) {
    widget.drawText(ctx, this.tingText, L.W / 2, y, {
      size: 12, color: COLOR.gold, align: 'center',
    })
  }
}

/** 听牌列表 → 紧凑文案：≤3 种列牌名，否则显示种数 */
function waitsLabel(waits) {
  if (waits.length <= 3) {
    return waits.map(function (i) { return core.tileName(core.anyTileOfIndex(i)) }).join('/')
  }
  return waits.length + '种'
}

GameScene.prototype.renderBanner = function (ctx, L, now) {
  if (!this.banner) return
  if (now > this.banner.until) {
    this.banner = null
    return
  }
  var t = (this.banner.until - now) / 1400
  var alpha = Math.min(1, t * 2.2)
  var scale = 1 + Math.max(0, t - 0.75) * 0.4
  ctx.save()
  ctx.translate(L.W / 2, L.H * 0.4)
  ctx.scale(scale, scale)
  ctx.shadowColor = 'rgba(0,0,0,0.5)'
  ctx.shadowBlur = 12
  widget.drawText(ctx, this.banner.text, 0, 0, { size: 42, color: COLOR.gold, align: 'center', alpha: alpha })
  ctx.restore()
}

// ---------------- 结算面板 ----------------

GameScene.prototype.renderResult = function (ctx, L, now) {
  var st = this.room.state
  var r = st.result
  if (!r) return
  var p = this.resultPanelRect()
  ctx.fillStyle = 'rgba(0,0,0,0.6)'
  ctx.fillRect(0, 0, L.W, L.H)
  widget.drawPanel(ctx, p.x, p.y, p.w, p.h, {
    radius: 14, fill: 'rgba(26, 19, 12, 0.97)', stroke: 'rgba(240,198,116,0.5)', lineWidth: 1.5,
  })

  var cx = L.W / 2
  var th2 = Math.round(L.disW * 0.72 * 1.4) // 结算手牌行高（横屏矮面板用小牌）
  var tall = p.h >= 420 // 矮面板：省略赢家大牌区、行距压缩，防止与摊牌/分数表重叠
  if (r.draw) {
    widget.drawText(ctx, '流 局', cx, p.y + 40, { size: 26, color: COLOR.text, align: 'center' })
    var refunded = r.refunded
    var anyRefund = false
    if (refunded) {
      for (var rf = 0; rf < 4; rf++) if (refunded[rf] !== 0) anyRefund = true
    }
    if (anyRefund) {
      widget.drawText(ctx, '本局杠分 / 第一圈罚分已退还', cx, p.y + 66, { size: 12, color: COLOR.textDim, align: 'center' })
    }
  } else {
    var winnerName = this.seatName(r.winner)
    var typeText = r.winType === 'qidui' ? '七小对自摸' : '自摸'
    var isMe = r.winner === this.mySeat
    widget.drawText(ctx, (isMe ? '你胡了！' : winnerName + ' 胡了'), cx, p.y + 34, {
      size: 24, color: COLOR.gold, align: 'center',
    })
    var detail = typeText + ' · ' + core.tileName(r.winTile) + ' · 每家 ' + r.per + ' 分'
    if (r.specials && r.specials.length) detail += ' · ' + r.specials.join('、')
    widget.drawText(ctx, detail, cx, p.y + 58, {
      size: 13, color: COLOR.textDim, align: 'center',
    })
    // 赢家手牌（成套分组展示；自摸时胡牌张已在手中，直接高亮；点炮/抢杠则单独补画一张）
    // 矮面板跳过（摊牌行里赢家手牌仍会亮出并高亮胡牌张）
    var hand = core.arrangeHand(st.hands[r.winner], st.melds[r.winner].length)
    var tw = Math.round(L.disW * 0.72)
    var th = th2
    var extra = r.winType === 'zimo' ? 0 : 1
    if (tall) {
      var wAll = (hand.length + extra) * tw
      var hx = cx - wAll / 2
      for (var i = 0; i < hand.length; i++) {
        var hi = r.winType === 'zimo' && hand[i] === r.winTile
        drawTile(ctx, hand[i], hx + i * tw, p.y + 72, tw, th, { highlight: hi })
      }
      if (extra) {
        drawTile(ctx, r.winTile, hx + hand.length * tw, p.y + 72, tw, th, { highlight: true })
      }
      // 赢家副露
      var melds = st.melds[r.winner]
      var meldWidth = 0
      for (var m = 0; m < melds.length; m++) meldWidth += (melds[m].type === 'peng' ? 3 : 4) * tw + 4
      var mx = cx - meldWidth / 2
      for (var m2 = 0; m2 < melds.length; m2++) {
        var meld = melds[m2]
        var cnt = meld.type === 'peng' ? 3 : 4
        for (var k2 = 0; k2 < cnt; k2++) {
          drawTile(ctx, meld.tile, mx + k2 * (tw - 2), p.y + 72 + th + 5, tw, th)
        }
        mx += cnt * (tw - 2) + 4
      }
    }
  }

  // 四家摊牌（核验）：手牌全部亮出；暗杠一并亮牌面（碰/明杠/开杠桌面可见，不重复画）
  var showY0 = tall ? (r.draw ? p.y + 84 : p.y + 150) : p.y + 82
  var tw2 = Math.min(tall ? 17 : 14, Math.floor((p.w - 110) / 16))
  var th3 = Math.round(tw2 * 1.4)
  var rowStep = th3 + (tall ? 7 : 6)
  for (var s3 = 0; s3 < 4; s3++) {
    var rowY = showY0 + s3 * rowStep
    var label = (!r.draw && r.winner === s3 ? '◆ ' : '') + this.seatName(s3)
    if (this.room.seats[s3] && this.room.seats[s3].isBot) label += ' [AI]'
    widget.drawText(ctx, label, p.x + 16, rowY + th3 / 2, {
      size: 11, color: !r.draw && r.winner === s3 ? COLOR.gold : COLOR.textDim,
    })
    var hx2 = p.x + 74
    var handTiles = st.hands[s3] || []
    for (var t3 = 0; t3 < handTiles.length; t3++) {
      var hl = !r.draw && r.winner === s3 && handTiles[t3] === r.winTile
      drawTile(ctx, handTiles[t3], hx2 + t3 * (tw2 - 2), rowY, tw2, th3, { highlight: hl })
    }
    var ax = hx2 + handTiles.length * (tw2 - 2) + 4
    var meldsS = st.melds[s3] || []
    for (var g3 = 0; g3 < meldsS.length; g3++) {
      if (meldsS[g3].type !== 'angang') continue
      drawTile(ctx, meldsS[g3].tile, ax, rowY, tw2, th3)
      widget.drawText(ctx, 'x4', ax + tw2 - 2, rowY + th3 - 7, { size: 9, color: COLOR.textDim, align: 'right' })
      ax += tw2 + 12
    }
  }

  // 分数表：本局变动 + 房间累计总分（跨局持续，跟座位走）
  var cum = this.room.scores || st.scores
  var ty = p.y + p.h - (tall ? 148 : 128)
  if (this.room.finished) {
    // 终局：MAX_HANDS 局打完，按累计总分排名
    widget.drawText(ctx, '终局 · 共 ' + this.room.gamesPlayed + ' 局 · 累计总分', cx, ty, { size: 14, color: COLOR.gold, align: 'center' })
    var order = [0, 1, 2, 3].sort(function (a, b) { return cum[b] - cum[a] })
    for (var s = 0; s < 4; s++) {
      var y = ty + 24 + s * (tall ? 22 : 20)
      var seat = order[s]
      var name2 = (s === 0 ? '◆ ' : '　') + this.seatName(seat)
      if (this.room.seats[seat] && this.room.seats[seat].isBot) name2 += ' [AI]'
      widget.drawText(ctx, name2, p.x + 24, y, { size: 13, color: s === 0 ? COLOR.gold : COLOR.text })
      widget.drawText(ctx, String(cum[seat]), p.x + p.w - 24, y, { size: 13, align: 'right', color: s === 0 ? COLOR.gold : COLOR.text })
    }
    var left = Math.max(0, Math.ceil(((this.room.dissolveAt || 0) - this.now()) / 1000))
    widget.drawText(ctx, '房间将在 ' + left + ' 秒后自动解散', cx, p.y + p.h - 24, { size: 12, color: COLOR.danger, align: 'center' })
  } else {
    widget.drawText(ctx, '本局变动 / 累计总分', cx, ty, { size: 12, color: COLOR.textDim, align: 'center' })
    for (var s2 = 0; s2 < 4; s2++) {
      var y2 = ty + 20 + s2 * (tall ? 22 : 20)
      var d = st.handDelta[s2] || 0
      var dText = (d > 0 ? '+' : '') + d
      var name = (r.draw ? '' : (r.winner === s2 ? '◆ ' : '')) + this.seatName(s2)
      if (this.room.seats[s2] && this.room.seats[s2].isBot) name += ' [AI]'
      widget.drawText(ctx, name, p.x + 24, y2, { size: 13 })
      widget.drawText(ctx, dText, p.x + p.w - 110, y2, {
        size: 13, color: d > 0 ? '#7fdc8f' : d < 0 ? COLOR.danger : COLOR.textDim, align: 'right',
      })
      widget.drawText(ctx, String(cum[s2]), p.x + p.w - 24, y2, { size: 13, align: 'right', color: COLOR.gold })
    }
    widget.drawText(ctx, '（点击面板外可先看看牌桌）', cx, p.y + p.h - 12, {
      size: 10, color: COLOR.textDim, align: 'center',
    })
  }
}

module.exports = GameScene
