/**
 * 本地对局适配器：单机练习模式
 * 引擎直接跑在客户端，1 个真人 + 3 个机器人，接口与 CloudAdapter 一致
 */

var engine = require('../mahjong/engine.js')

function LocalAdapter(main) {
  this.main = main
  this.mode = 'local'
  this.mySeat = 0
  this.room = null
  this.cb = null
  this.timer = null
}

LocalAdapter.prototype.onUpdate = function (cb) {
  this.cb = cb
  if (this.room && cb) cb(this.room)
}

LocalAdapter.prototype._ctx = function () {
  return { now: Date.now(), rand: Math.random, paced: true }
}

LocalAdapter.prototype.emit = function () {
  if (this.cb && this.room) this.cb(this.room)
}

/** 定时驱动：只在有机器人待行动/期限已到时推进，避免无效刷新 */
LocalAdapter.prototype.startTimer = function () {
  var self = this
  this.stopTimer()
  this.timer = setInterval(function () {
    if (!self.room || !self.room.state || self.room.state.phase === 'over') return
    if (!engine.needsTick(self.room, Date.now())) return
    try {
      engine.applyAction(self.room, self.mySeat, { type: 'tick' }, self._ctx())
      self.emit()
    } catch (e) {}
  }, 300)
}

LocalAdapter.prototype.stopTimer = function () {
  if (this.timer) {
    clearInterval(this.timer)
    this.timer = null
  }
}

LocalAdapter.prototype.createRoom = async function (player) {
  var room = engine.createRoom(
    { openid: 'me', nickname: player.nickname, avatar: player.avatar, isBot: false },
    this._ctx())
  engine.addBotSeat(room)
  engine.addBotSeat(room)
  engine.addBotSeat(room)
  this.room = room
  engine.startGame(this.room, this._ctx())
  this.startTimer()
  this.emit()
}

LocalAdapter.prototype.joinRoom = async function () {
  throw new Error('单机模式无需加入房间')
}

LocalAdapter.prototype.addBot = async function () {}
LocalAdapter.prototype.removeBot = async function () {}
LocalAdapter.prototype.start = async function () {}

LocalAdapter.prototype.next = async function () {
  if (!this.room) return
  engine.startGame(this.room, this._ctx())
  this.emit()
}

LocalAdapter.prototype.resume = async function () {}

/** 单机无需解散：终局倒计时到点直接由场景切回菜单 */
LocalAdapter.prototype.dissolve = async function () {}

LocalAdapter.prototype.leave = async function () {
  this.stopTimer()
}

/** 发送对局操作；失败抛错（错误文案已本地化） */
LocalAdapter.prototype.action = async function (type, payload) {
  if (!this.room) return
  var data = Object.assign({ type: type }, payload || {})
  engine.applyAction(this.room, this.mySeat, data, this._ctx())
  this.emit()
}

LocalAdapter.prototype.destroy = function () {
  this.stopTimer()
  this.cb = null
}

module.exports = LocalAdapter
