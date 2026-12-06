/**
 * 房间场景（联机）：显示座位、复制房间号、邀请好友、添加 AI、开始/继续对局
 */

var config = require('../config.js')
var COLOR = config.COLOR
var widget = require('../ui/widget.js')
var Button = widget.Button
var avatars = require('../render/avatars.js')
// 注意：menu/room/game 三个场景互相引用（CommonJS 循环加载），
// 场景类一律在使用处 require，避免拿到不完整的导出

var WIND_CHARS = ['东', '南', '西', '北']

function RoomScene(main) {
  this.main = main
  this.room = null
  this.adapter = main.adapter
  var self = this
  var W = main.screenW
  var H = main.screenH
  // 横屏：按钮单行横排在底部
  var bw = Math.min(130, (W - 60) / 4)
  var bh = 42
  var by = H - 58
  var bx0 = W / 2 - (bw * 4 + 10 * 3) / 2
  this.buttons = [
    new Button({ label: '添加 AI', color: COLOR.btn, onClick: function () { self.addBot() } }),
    new Button({ label: '开始游戏', color: COLOR.btnWarn, onClick: function () { self.start() } }),
    new Button({ label: '邀请好友', color: COLOR.btn, onClick: function () { self.invite() } }),
    new Button({ label: '退出房间', color: COLOR.btnPass, onClick: function () { self.leave() } }),
  ]
  this.buttons.forEach(function (b, i) { b.setRect(bx0 + i * (bw + 10), by, bw, bh) })

  this.copyBtn = new Button({ label: '复制房间号', fontSize: 13, color: COLOR.btnPass, onClick: function () { self.copyCode() } })
  this.copyBtn.setRect(W / 2 + 86, 38, 118, 30)

  if (this.adapter) {
    this.adapter.onUpdate(function (room) { self.onRoom(room) })
  }
  main.shareInfo = {
    title: '来打麻将！房间号 ' + (this.adapter ? this.adapter.code : ''),
    query: 'room=' + (this.adapter ? this.adapter.code : ''),
  }
}

RoomScene.prototype.onRoom = function (room) {
  if (!room) return
  // 房间已解散（终局自动解散）：提示后回菜单
  if (room.dissolved) {
    var main0 = this.main
    var adapter0 = this.adapter
    main0.adapter = null
    this.adapter = null
    adapter0.destroy()
    widget.toast('房间已解散')
    var MenuScene0 = require('./menu.js')
    main0.switchScene(MenuScene0)
    return
  }
  this.room = room
  // 被房主移出房间：适配器按 openid 重算 mySeat，掉到 -1 即被踢 → 提示后回菜单
  if (this._wasSeated && this.adapter && this.adapter.mySeat < 0) {
    this._wasSeated = false
    this.exitOnKicked()
    return
  }
  if (this.adapter && this.adapter.mySeat >= 0) this._wasSeated = true
  // 座位变化时通知开放数据域重绘微信头像（只传真人 openid，机器人/空位传空）
  var openids = ['', '', '', '']
  for (var s = 0; s < 4; s++) {
    var pp = room.seats && room.seats[s]
    if (pp && !pp.isBot && pp.openid) openids[s] = pp.openid
  }
  avatars.updateSeats(openids, this.adapter ? this.adapter.mySeat : 0)
  // 对局开始 / 已有对局 → 进入牌桌
  if (room.state && room.state.phase !== 'over') {
    var GameScene = require('./game.js')
    this.main.switchScene(GameScene, this.adapter)
  }
}

RoomScene.prototype.isOwner = function () {
  return this.adapter && this.room &&
    this.adapter.mySeat === this.room.ownerSeat
}

RoomScene.prototype.addBot = function () {
  this.adapter.addBot().catch(function (e) { widget.toast(e.message) })
}

RoomScene.prototype.start = function () {
  if (this.room && this.room.finished) {
    widget.toast('已打满 10 局，房间即将解散')
    return
  }
  this.adapter.start().catch(function (e) { widget.toast(e.message) })
}

RoomScene.prototype.invite = function () {
  var main = this.main
  var code = this.adapter.code
  // 顺带把系统菜单的分享信息指到本房间（否则右上角分享出去还是主菜单那条）
  main.shareInfo = { title: '来打麻将！房间号 ' + code, query: 'room=' + code }
  try {
    wx.shareAppMessage({
      title: '来打麻将！房间号 ' + code,
      query: 'room=' + code,
    })
  } catch (e) {
    widget.toast('当前环境不支持分享')
  }
}

RoomScene.prototype.copyCode = function () {
  try {
    wx.setClipboardData({ data: this.adapter.code })
  } catch (e) {}
}

/** 被房主移出：提示后回菜单（不走 leave——座位已没了） */
RoomScene.prototype.exitOnKicked = function () {
  var main = this.main
  var adapter = this.adapter
  main.adapter = null
  this.adapter = null
  adapter.destroy()
  widget.modal({ title: '已移出', content: '房主已将你请出房间。如需返回，可在主菜单输入房间号重新加入' }).then(function () {
    var MenuScene = require('./menu.js')
    main.switchScene(MenuScene)
  })
}

/** 房主踢人：对局中真人座位由 AI 接管；被踢者点卡片进不来，主动输房间号可回归 */
RoomScene.prototype.confirmKick = function (seat, p) {
  var self = this
  var st = this.room.state
  var inGame = !!(st && st.phase !== 'over')
  var name = (p.nickname || '玩家') + (p.isBot ? ' [AI]' : '')
  widget.modal({
    title: '移出房间',
    content: (inGame ? '对局中移出，其座位将由 AI 接管至本局结束。' : '') + '确定将「' + name + '」移出房间？',
  }).then(function (res) {
    if (!res.confirm) return
    self.adapter.kick(seat).catch(function (e) { widget.toast(e.message) })
  })
}

RoomScene.prototype.leave = function () {
  var main = this.main
  var MenuScene = require('./menu.js')
  widget.modal({
    title: '退出房间',
    content: '确定要退出房间吗？',
  }).then(function (res) {
    if (!res.confirm) return
    var adapter = main.adapter
    main.adapter = null
    main.switchScene(MenuScene)
    if (adapter) {
      adapter.destroy()
      adapter.leave().catch(function () {})
    }
  })
}

RoomScene.prototype.destroy = function () {}

RoomScene.prototype.onTouch = function (phase, x, y) {
  if (phase !== 'end') return
  if (this.copyBtn.contains(x, y)) { this.copyBtn.fire(); return }
  // 房主点其他玩家的座位卡 → 弹出移出确认
  if (this.room && this.seatRects && this.isOwner() && this.adapter && this.adapter.mySeat >= 0) {
    for (var i = 0; i < this.seatRects.length; i++) {
      var r = this.seatRects[i]
      if (x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h) {
        var p = this.room.seats[i]
        if (p && i !== this.adapter.mySeat) this.confirmKick(i, p)
        return
      }
    }
  }
  for (var k = 0; k < this.buttons.length; k++) {
    var b = this.buttons[k]
    if (b.contains(x, y)) { b.fire(); return }
  }
}

RoomScene.prototype.render = function (ctx, now) {
  var W = this.main.screenW
  var H = this.main.screenH
  var ad = this.adapter
  var room = this.room

  // 顶部：房间号 + 复制
  widget.drawText(ctx, '房 间', W / 2, 22, { size: 14, color: COLOR.textDim, align: 'center' })
  widget.drawText(ctx, ad ? ad.code : '----', W / 2, 50, { size: 30, color: COLOR.gold, align: 'center' })
  this.copyBtn.draw(ctx, false)

  if (!room) {
    widget.drawText(ctx, '正在获取房间信息…', W / 2, H * 0.4, { size: 14, color: COLOR.textDim, align: 'center' })
    return
  }

  // 座位卡片：一行四个，带东南西北风位标；房主点其他座位可移出（右上角 ✕ 角标）
  var cw = Math.min(180, (W - 60) / 4)
  var ch = 72
  var y0 = 86
  var x0 = W / 2 - (cw * 4 + 10 * 3) / 2
  var owner = this.isOwner()
  var mySeat = this.adapter ? this.adapter.mySeat : -1
  this.seatRects = []
  for (var i = 0; i < 4; i++) {
    var p = room.seats[i]
    var x = x0 + i * (cw + 10)
    var y = y0
    this.seatRects.push({ x: x, y: y, w: cw, h: ch })
    widget.drawPanel(ctx, x, y, cw, ch, {
      radius: 10,
      fill: p ? 'rgba(255,255,255,0.10)' : 'rgba(0,0,0,0.22)',
      stroke: i === room.ownerSeat ? 'rgba(240,198,116,0.6)' : 'rgba(255,255,255,0.12)',
    })
    // 风位徽标
    widget.drawPanel(ctx, x + 8, y + ch / 2 - 13, 26, 26, {
      radius: 13, fill: 'rgba(240,198,116,0.16)', stroke: 'rgba(240,198,116,0.45)',
    })
    widget.drawText(ctx, WIND_CHARS[i], x + 21, y + ch / 2, { size: 15, color: COLOR.gold, align: 'center' })
    if (!p) {
      widget.drawText(ctx, '（空位）', x + 44, y + ch / 2 - 9, { size: 14, color: COLOR.textDim })
      widget.drawText(ctx, '等待加入…', x + 44, y + ch / 2 + 11, { size: 11, color: COLOR.textDim })
    } else {
      var name = p.nickname || '玩家'
      if (p.isBot) name += ' [AI]'
      if (i === room.ownerSeat) name = '★ ' + name
      widget.drawText(ctx, name, x + 44, y + ch / 2, { size: 13 })
      // 房主可移出标记（自己/房主的座位不标）
      if (owner && i !== mySeat) {
        widget.drawPanel(ctx, x + cw - 24, y + 6, 16, 16, {
          radius: 8, fill: 'rgba(224, 85, 69, 0.8)', stroke: 'rgba(255,255,255,0.45)',
        })
        widget.drawText(ctx, '✕', x + cw - 16, y + 14, { size: 11, color: '#ffffff', align: 'center' })
      }
    }
  }

  var full = room.seats.every(function (p2) { return !!p2 })
  this.buttons[0].disabled = !owner || full || !!(room.state && room.state.phase !== 'over')
  this.buttons[1].disabled = !owner || !full
  for (var k = 0; k < this.buttons.length; k++) this.buttons[k].draw(ctx, false)

  // 状态提示 / 结算
  var st = room.state
  var midY = y0 + ch + 30
  if (st && st.phase === 'over' && st.result) {
    var lines = ['本局已结束，积分：']
    for (var s = 0; s < 4; s++) {
      var nm = room.seats[s] ? room.seats[s].nickname : '—'
      lines.push(nm + '：' + st.scores[s] + ' 分')
    }
    widget.drawPanel(ctx, W / 2 - 150, midY, 300, lines.length * 20 + 18, { radius: 10 })
    for (var li = 0; li < lines.length; li++) {
      widget.drawText(ctx, lines[li], W / 2, midY + 16 + li * 20, { size: 13, align: 'center' })
    }
  } else if (!st) {
    widget.drawText(ctx, owner ? '人数到齐后点击「开始游戏」' : '等待房主开始游戏…',
      W / 2, midY, { size: 14, color: COLOR.textDim, align: 'center' })
  }

  widget.drawText(ctx, this.isOwner()
    ? '点击其他玩家的座位可将其移出房间 · 「邀请好友」拉人'
    : '把房间号告诉朋友，或点「邀请好友」直接分享',
    W / 2, H - 22, { size: 12, color: COLOR.textDim, align: 'center' })
}

module.exports = RoomScene
