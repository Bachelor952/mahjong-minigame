/**
 * 联机对局适配器：微信云开发（云函数 mj + 数据库 rooms 实时推送）
 * 需要先在开发者工具里开通云开发并部署 cloudfunctions/mj（见 README）
 */

var CLOUD_ENV = require('../config.js').CLOUD_ENV

var inited = false
function ensureInit() {
  if (!inited) {
    if (!wx.cloud) throw new Error('当前基础库不支持云开发，请升级微信开发者工具')
    wx.cloud.init(CLOUD_ENV ? { env: CLOUD_ENV } : {})
    inited = true
  }
}

function CloudAdapter(main) {
  this.main = main
  this.mode = 'cloud'
  this.myOpenId = ''
  this.mySeat = -1
  this.code = ''
  this.cb = null
  this.watcher = null
  this.pollTimer = null
  this.lastSnapText = ''
}

CloudAdapter.prototype.onUpdate = function (cb) {
  this.cb = cb
  // 订阅时立即回放最后一次快照，避免场景空等
  if (cb && this._lastRoom) cb(this._lastRoom)
}

CloudAdapter.prototype.call = async function (data) {
  ensureInit()
  var res = await wx.cloud.callFunction({ name: 'mj', data: data })
  var r = res && res.result
  if (!r) throw new Error('云函数无响应，请确认已部署 cloudfunctions/mj')
  if (r.ok === false) throw new Error(r.error || '操作失败')
  return r
}

CloudAdapter.prototype.emit = function (room) {
  if (!room) return
  var text = JSON.stringify(room)
  if (text === this.lastSnapText) return
  this.lastSnapText = text
  this._lastRoom = room
  this.mySeat = -1
  for (var i = 0; i < 4; i++) {
    var s = room.seats && room.seats[i]
    if (s && !s.isBot && s.openid === this.myOpenId) { this.mySeat = i; break }
  }
  if (this.cb) this.cb(room)
}

/** 实时推送：优先数据库 watch，失败退化为 1.2s 轮询 */
CloudAdapter.prototype.startWatch = function () {
  var self = this
  ensureInit()
  var db = wx.cloud.database()
  try {
    this.watcher = db.collection('rooms').where({ code: this.code }).watch({
      onChange: function (snap) {
        var doc = snap && snap.docs && snap.docs[0]
        if (doc) { self.emit(doc); return }
        // 文档被删（房间解散后的物理清理）：发合成快照让场景退出
        if (self._lastRoom && !self._lastRoom.dissolved) {
          self.emit({ code: self.code, dissolved: true, gamesPlayed: self._lastRoom.gamesPlayed, seats: [null, null, null, null], state: null })
        }
      },
      onError: function () {
        self.closeTransport()
        self.startPoll()
      },
    })
  } catch (e) {
    this.startPoll()
  }
}

CloudAdapter.prototype.startPoll = function () {
  if (this.pollTimer) return
  var self = this
  this.pollTimer = setInterval(async function () {
    try {
      var db = wx.cloud.database()
      var res = await db.collection('rooms').where({ code: self.code }).get()
      if (res.data && res.data[0]) { self.emit(res.data[0]); return }
      if (self._lastRoom && !self._lastRoom.dissolved) {
        self.emit({ code: self.code, dissolved: true, gamesPlayed: self._lastRoom.gamesPlayed, seats: [null, null, null, null], state: null })
      }
    } catch (e) {}
  }, 1200)
}

CloudAdapter.prototype.closeTransport = function () {
  if (this.watcher) {
    try { this.watcher.close() } catch (e) {}
    this.watcher = null
  }
  if (this.pollTimer) {
    clearInterval(this.pollTimer)
    this.pollTimer = null
  }
}

CloudAdapter.prototype.createRoom = async function (player) {
  var r = await this.call({
    action: 'createRoom',
    player: { nickname: player.nickname, avatar: player.avatar || '' },
  })
  this.myOpenId = r.openid
  this.code = r.code
  this.startWatch()
  this.emit(r.room)
}

CloudAdapter.prototype.joinRoom = async function (code, player, via) {
  var r = await this.call({
    action: 'joinRoom',
    code: code,
    via: via || 'card', // 'card'=点分享卡片（被踢者被挡）/ 'manual'=主动输房间号（误踢救济）
    player: { nickname: player.nickname, avatar: player.avatar || '' },
  })
  this.myOpenId = r.openid
  this.code = code
  this.startWatch()
  this.emit(r.room)
}

CloudAdapter.prototype.addBot = async function () {
  var r = await this.call({ action: 'addBot', code: this.code })
  this.emit(r.room)
}

CloudAdapter.prototype.removeBot = async function (seat) {
  var r = await this.call({ action: 'removeBot', code: this.code, seat: seat })
  this.emit(r.room)
}

/** 房主移出玩家/AI（对局中真人座位由 AI 接管；被踢者本房间不能再加入） */
CloudAdapter.prototype.kick = async function (seat) {
  var r = await this.call({ action: 'kick', code: this.code, seat: seat })
  this.emit(r.room)
}

CloudAdapter.prototype.start = async function () {
  var r = await this.call({ action: 'start', code: this.code })
  this.emit(r.room)
}

CloudAdapter.prototype.next = async function () {
  var r = await this.call({ action: 'next', code: this.code })
  this.emit(r.room)
}

/** 房主恢复暂停的对局（人已补齐） */
CloudAdapter.prototype.resume = async function () {
  var r = await this.call({ action: 'resume', code: this.code })
  this.emit(r.room)
}

/** 解散房间（终局倒计时到点；幂等，失败静默——文档可能已被其他客户端删除） */
CloudAdapter.prototype.dissolve = async function () {
  try {
    await this.call({ action: 'dissolve', code: this.code })
  } catch (e) {}
}

CloudAdapter.prototype.leave = async function () {
  try {
    await this.call({ action: 'leave', code: this.code })
  } catch (e) {}
  this.closeTransport()
}

/** 发送对局操作；失败抛错（错误文案已本地化） */
CloudAdapter.prototype.action = async function (type, payload) {
  var data = Object.assign({ action: 'gameAction', code: this.code, type: type }, payload || {})
  var r = await this.call(data)
  this.emit(r.room)
}

CloudAdapter.prototype.destroy = function () {
  this.closeTransport()
  this.cb = null
}

module.exports = CloudAdapter
