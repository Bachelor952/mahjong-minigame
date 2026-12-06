/**
 * 主菜单：单机练习 / 创建房间 / 加入房间 / 玩法说明
 */

var config = require('../config.js')
var COLOR = config.COLOR
var widget = require('../ui/widget.js')
var Button = widget.Button
var CloudAdapter = require('../net/cloud.js')
var LocalAdapter = require('../net/local.js')
// 注意：menu/room/game 三个场景互相引用（CommonJS 循环加载），
// 场景类一律在使用处 require，避免拿到不完整的导出

function MenuScene(main) {
  this.main = main
  this.busy = false
  // 首次进入自动展开玩法说明：这套规则比常见麻将多几条，朋友第一局容易懵
  this.help = !this.seenHelp()
  this._firstRun = this.help
  var W = main.screenW
  var H = main.screenH
  var bw = Math.min(220, W * 0.24)
  var bh = 46
  // 横屏：标题居左，按钮 2×2 居右
  // 整块右对齐并留边距，窄屏时压缩按钮宽，避免超出屏幕被裁切
  var gapX = 18
  var blockW = bw * 2 + gapX
  if (blockW > W * 0.5) bw = Math.max(120, Math.floor((W * 0.5 - gapX) / 2))
  blockW = bw * 2 + gapX
  var gx = Math.round(W - 24 - blockW)
  var gy = Math.round(H * 0.30)
  var self = this
  var audio = require('../audio.js')
  this.buttons = [
    new Button({ label: '单机练习', color: COLOR.btn, onClick: function () { self.startLocal() } }),
    new Button({ label: '创建房间', color: COLOR.btnWarn, onClick: function () { self.createRoom() } }),
    new Button({ label: '加入房间', color: COLOR.btn, onClick: function () { self.joinRoomByInput() } }),
    new Button({ label: '玩法说明', color: COLOR.btnPass, onClick: function () { self.help = true } }),
    new Button({ label: '改名字', color: COLOR.btnPass, onClick: function () { self.editNickname() } }),
    new Button({ label: audio.muted ? '音效：关' : '音效：开', color: COLOR.btnPass, onClick: function () { self.toggleAudio() } }),
  ]
  this.buttons.forEach(function (b, i) {
    var col = i % 2
    var row = Math.floor(i / 2)
    b.setRect(gx + col * (bw + gapX), gy + row * (bh + 16), bw, bh)
  })

  main.shareInfo = { title: '来一局麻将！', query: '' }

  // 从分享卡片进入，自动加入房间（via='card'：被踢者会被挡，需主动输房间号回归）
  if (main.pendingRoom) {
    var code = main.pendingRoom
    main.pendingRoom = null
    this.help = false // 从卡片直接进房间，别拿说明页挡路
    this.joinRoomWithCode(code, 'card')
  }
}

MenuScene.prototype.destroy = function () {}

/** 是否已经看过玩法说明（拿不到 storage 就当看过，别反复弹窗挡路） */
MenuScene.prototype.seenHelp = function () {
  try { return wx.getStorageSync('seenHelp') === '1' } catch (e) { return true }
}

MenuScene.prototype.markHelpSeen = function () {
  try { wx.setStorageSync('seenHelp', '1') } catch (e) {}
}

/** 音效开关：切到静音后连本次点击的反馈音都不响（fire 在 toggle 前播的） */
MenuScene.prototype.toggleAudio = function () {
  var muted = require('../audio.js').toggleMuted()
  this.buttons[5].label = muted ? '音效：关' : '音效：开'
  widget.toast(muted ? '音效已关闭' : '音效已开启')
}

/** 改名字：弹窗输入，保存到本地，之后建房/加入自动带上 */
MenuScene.prototype.editNickname = function () {
  var main = this.main
  widget.modal({
    title: '改名字',
    content: main.userInfo.nickname,
    editable: true,
    placeholderText: '最多 12 个字',
    confirmText: '保存',
  }).then(function (res) {
    if (!res.confirm) return
    if (main.saveNickname(res.content)) widget.toast('已保存：' + main.userInfo.nickname)
    else widget.toast('昵称不能为空')
  })
}

MenuScene.prototype.setBusy = function (v, tip) {
  this.busy = v
  this.busyTip = tip || ''
}

MenuScene.prototype.startLocal = function () {
  var main = this.main
  var GameScene = require('./game.js')
  if (main.adapter) { try { main.adapter.destroy() } catch (e) {} }
  var adapter = new LocalAdapter(main)
  main.adapter = adapter
  var self = this
  this.setBusy(true, '发牌中…')
  adapter.createRoom(main.userInfo).then(function () {
    main.switchScene(GameScene, adapter)
  }).catch(function (e) {
    self.setBusy(false)
    widget.toast(e.message || '启动失败')
  })
}

MenuScene.prototype.createRoom = function () {
  var main = this.main
  var RoomScene = require('./room.js')
  var self = this
  if (main.adapter) { try { main.adapter.destroy() } catch (e) {} }
  var adapter = new CloudAdapter(main)
  main.adapter = adapter
  this.setBusy(true, '正在创建房间…')
  adapter.createRoom(main.userInfo).then(function () {
    self.setBusy(false)
    main.switchScene(RoomScene)
  }).catch(function (e) {
    self.setBusy(false)
    main.adapter = null
    widget.toast(e.message || '创建失败')
  })
}

MenuScene.prototype.joinRoomByInput = function () {
  var self = this
  widget.modal({
    title: '加入房间',
    content: '',
    editable: true,
    placeholderText: '请输入 6 位房间号',
    confirmText: '加入',
  }).then(function (res) {
    if (!res.confirm) return
    var code = (res.content || '').trim().toUpperCase()
    if (!/^[A-Z2-9]{6}$/.test(code)) {
      widget.toast('房间号格式不正确')
      return
    }
    self.joinRoomWithCode(code, 'manual')
  })
}

MenuScene.prototype.joinRoomWithCode = function (code, via) {
  var main = this.main
  var RoomScene = require('./room.js')
  var self = this
  if (main.adapter) { try { main.adapter.destroy() } catch (e) {} }
  var adapter = new CloudAdapter(main)
  main.adapter = adapter
  this.setBusy(true, '正在加入房间 ' + code + '…')
  adapter.joinRoom(code, main.userInfo, via).then(function () {
    self.setBusy(false)
    main.switchScene(RoomScene)
  }).catch(function (e) {
    self.setBusy(false)
    main.adapter = null
    widget.toast(e.message || '加入失败')
  })
}

MenuScene.prototype.onTouch = function (phase, x, y) {
  if (phase !== 'end') return
  if (this.help) {
    this.help = false
    this._firstRun = false
    this.markHelpSeen()
    return
  }
  if (this.busy) return
  for (var i = 0; i < this.buttons.length; i++) {
    var b = this.buttons[i]
    if (b.contains(x, y)) {
      b.fire()
      return
    }
  }
}

MenuScene.prototype.render = function (ctx, now) {
  var W = this.main.screenW
  var H = this.main.screenH
  // 标题（左侧）
  var tx = W * 0.27
  widget.drawText(ctx, '欢 乐 麻 将', tx, H * 0.34, { size: 44, color: COLOR.gold, align: 'center' })
  widget.drawText(ctx, '碰 · 杠 · 胡', tx, H * 0.34 + 44, { size: 16, color: COLOR.textDim, align: 'center' })
  // 装饰牌
  drawDecoTiles(ctx, tx, H * 0.52)

  for (var i = 0; i < this.buttons.length; i++) this.buttons[i].draw(ctx, false)

  if (this.busy) {
    var b = this.buttons[3]
    var byy = b.y + b.h + 14
    widget.drawPanel(ctx, W / 2 - 90, byy, 180, 36, { radius: 18, fill: 'rgba(0,0,0,0.55)' })
    widget.drawText(ctx, this.busyTip || '请稍候…', W / 2, byy + 18, { size: 14, color: COLOR.text, align: 'center' })
  }
  widget.drawText(ctx, '简化麻将 · 单机 / 联机', W / 2, H - 18, { size: 12, color: COLOR.textDim, align: 'center' })

  if (this.help) this.renderHelp(ctx)
}

function drawDecoTiles(ctx, cx, cy) {
  var drawTile = require('../render/tiles.js').drawTile
  var w = 40
  var h = 56
  var ids = [0, 9 + 36, 108, 18 + 72] // 一万 五筒 东 九条
  var rot = [-0.22, 0.05, -0.06, 0.2]
  var x0 = cx - (ids.length * (w + 10) - 10) / 2
  for (var i = 0; i < ids.length; i++) {
    ctx.save()
    ctx.translate(x0 + i * (w + 10) + w / 2, cy + h / 2)
    ctx.rotate(rot[i])
    drawTile(ctx, ids[i], -w / 2, -h / 2, w, h)
    ctx.restore()
  }
}

var HELP_LINES = [
  '【基本打法】',
  '136 张牌：万 / 筒 / 条 / 东南西北中发白',
  '每人 13 张，摸一张打一张，组成',
  '「4 副面子 + 1 对将」或「七小对」即胡牌。',
  '',
  '【特殊规则：纯风赖将一九】',
  '纯风：三张完全不同的风成套（如东南西）',
  '赖将：箭牌三张非 AAA 即算——中中白、中白白、',
  '中发白都算；中中中只是普通刻子',
  '一九混搭：两个1+一个9、或一个1+两个9 成套',
  '（如一万九万九筒）；全是一或全是九不算',
  '特殊组合仅手牌内生效，碰杠仍限三张相同',
  '计分按类封顶：纯风/赖将/一九 每类最多 +1',
  '',
  '【七小对】',
  '门前清（无碰/杠副露）的 7 对即胡，每家 10 分；',
  '4 张同牌算两对；不与特殊套叠加。',
  '',
  '【胡牌：亮牌报听】',
  '只能自摸，别人打出的牌不能胡。',
  '摸到能听的牌时可「亮牌」：这张翻明全场、固定不能打，',
  '再打一张保持听牌，即锁定要胡的牌；',
  '之后不能碰、不能换听，只能打刚摸的牌；',
  '可以杠，前提是不改变要胡的牌（杠后补牌能胡即胡）。',
  '同一手牌有多种胡法时，自摸前弹窗让你选一种结算',
  '（得分不同才需要选；超时按得分最高的一种）。',
  '',
  '【操作】',
  '碰：别人打的牌配手里一对，碰完必须打出一张；',
  '杠：三张可明杠、四张暗杠、碰后再摸到可开杠（补杠），',
  '杠后从墙尾补一张；不能吃。',
  '',
  '【计分】',
  '自摸底分 2 分；特殊套按类加成（每类 +1、封顶 3）；',
  '七小对每家 10 分；明杠打出者付 1；',
  '暗杠三家各付 1；开杠（碰后补杠）被碰者付 1。',
  '第一圈同牌：三家首张弃牌全跟庄家首张，庄 -3 各家 +1。',
  '墙剩 12 张无人胡即流局，每杠一次流局线 +2；',
  '流局时本局杠分/罚分退还归零。',
  '',
  '【庄家】',
  '东先开；庄家胡或流局连庄，闲家胡轮到下家；',
  '连庄只做徽章展示，不加分。',
  '',
  '【联机】',
  '创建房间拿 6 位房间号，朋友输入或点分享卡片加入；',
  '人不满可添加 AI；超时自动托管。',
]

MenuScene.prototype.renderHelp = function (ctx) {
  var W = this.main.screenW
  var H = this.main.screenH
  ctx.fillStyle = 'rgba(0,0,0,0.72)'
  ctx.fillRect(0, 0, W, H)
  // 横屏高度有限：按空行把内容分两栏
  var halves = [HELP_LINES]
  if (W > H) {
    var mid = Math.ceil(HELP_LINES.length / 2)
    while (mid < HELP_LINES.length && HELP_LINES[mid] !== '') mid++
    halves = [HELP_LINES.slice(0, mid), HELP_LINES.slice(mid)]
  }
  var rows = Math.max.apply(null, halves.map(function (h) { return h.length }))
  var pw = Math.min(W - 40, halves.length > 1 ? 720 : 340)
  var ph = Math.min(H - 36, rows * 18 + 36)
  var px = (W - pw) / 2
  var py = (H - ph) / 2
  widget.drawPanel(ctx, px, py, pw, ph, {
    radius: 12, fill: 'rgba(35, 55, 45, 0.96)', stroke: 'rgba(255,255,255,0.25)',
  })
  for (var c = 0; c < halves.length; c++) {
    var colX = halves.length > 1 ? px + pw / 4 + c * pw / 2 : W / 2
    for (var i = 0; i < halves[c].length; i++) {
      var yy = py + 20 + i * 18
      if (yy > py + ph - 18) break // 超高兜底：宁可截断也不出框
      widget.drawText(ctx, halves[c][i], colX, yy, { size: 12, align: halves.length > 1 ? 'left' : 'center' })
    }
  }
  widget.drawText(ctx, this._firstRun ? '第一次玩？看完点任意处开始' : '（点击任意处关闭）', W / 2, py + ph - 14, { size: 11, color: COLOR.textDim, align: 'center' })
}

module.exports = MenuScene
