/**
 * 游戏主入口：画布初始化、场景切换、输入分发、主循环
 */

var config = require('./config.js')
var tiles = require('./render/tiles.js')
var audio = require('./audio.js') // 启动即初始化音效实例（预载 wav；主菜单按钮就有反馈音）
var MenuScene = require('./scenes/menu.js')

function Main() {
  var self = this
  this.canvas = wx.createCanvas()
  this.ctx = this.canvas.getContext('2d')

  var sys = wx.getSystemInfoSync()
  this.screenW = sys.screenWidth
  this.screenH = sys.screenHeight
  this.dpr = sys.pixelRatio || 2
  this.canvas.width = Math.round(this.screenW * this.dpr)
  this.canvas.height = Math.round(this.screenH * this.dpr)
  tiles.setPixelRatio(this.dpr)

  this.scene = null
  this.adapter = null          // 当前对局适配器（local / cloud）
  this.userInfo = { nickname: '玩家' + Math.floor(Math.random() * 900 + 100), avatar: '' }
  this.shareInfo = { title: '来一局麻将！', query: '' }
  this.pendingRoom = null      // 从分享卡片进入时的房间号
  this.avatars = {}            // url -> image|null|false
  this.netDown = false         // 网络断开标记（牌桌右上角常驻提示用）

  // 触摸事件
  wx.onTouchStart(function (e) {
    audio.ensureBgm() // 借首次手势兜底：BGM 自动起播被拦时在这里补上
    self.dispatchTouch('start', e)
  })
  wx.onTouchMove(function (e) { self.dispatchTouch('move', e) })
  wx.onTouchEnd(function (e) { self.dispatchTouch('end', e) })
  wx.onTouchCancel(function (e) { self.dispatchTouch('cancel', e) })

  // 从分享卡片进入：带 room 参数则自动加入
  try {
    var opts = wx.getLaunchOptionsSync()
    if (opts && opts.query && opts.query.room) this.pendingRoom = opts.query.room
  } catch (e) {}
  wx.onShow(function (res) {
    if (res && res.query && res.query.room) self.pendingRoom = res.query.room
    if (self.scene && self.scene.onShow) self.scene.onShow(res)
    self.loadUserInfo()
    self.checkNet() // 回前台时网络可能已经变了，主动问一次
  })

  // 网络状态：断网时联机操作只会静默失败，必须在牌桌上说清楚
  try {
    if (wx.onNetworkStatusChange) wx.onNetworkStatusChange(function (r) {
      self.setNetDown(!(r && r.isConnected) || (r && r.networkType === 'none'))
    })
  } catch (e) {}
  this.checkNet()

  try {
    wx.showShareMenu({ withShareTicket: false })
    wx.onShareAppMessage(function () {
      return { title: self.shareInfo.title, query: self.shareInfo.query }
    })
  } catch (e) {}

  this.loadUserInfo()
  this.switchScene(MenuScene)
  audio.playBgm() // 背景音乐全局循环（loop 由实例维持；起播失败由 ensureBgm 借手势兜底）

  // 兼容不同运行时：优先全局 requestAnimationFrame，
  // 其次画布方法，最后 setTimeout 兜底
  var raf = (function () {
    if (typeof requestAnimationFrame === 'function') {
      return function (cb) { requestAnimationFrame(cb) }
    }
    if (typeof GameGlobal !== 'undefined' && GameGlobal && typeof GameGlobal.requestAnimationFrame === 'function') {
      return function (cb) { GameGlobal.requestAnimationFrame(cb) }
    }
    if (self.canvas && typeof self.canvas.requestAnimationFrame === 'function') {
      return function (cb) { self.canvas.requestAnimationFrame(cb) }
    }
    return function (cb) { setTimeout(cb, 16) }
  })()

  function loop() {
    self.render()
    raf(loop)
  }
  raf(loop)
}

Main.prototype.loadUserInfo = function () {
  var self = this
  // 手动改过的名字存在本地存储里，优先级最高（getUserInfo 现在只返回匿名数据）
  try {
    var saved = wx.getStorageSync('nickname')
    if (saved) {
      this.userInfo.nickname = String(saved)
      this._nickSaved = true
    }
  } catch (e) {}
  try {
    wx.getUserInfo({
      withCredentials: false,
      success: function (res) {
        if (res.userInfo) {
          if (!self._nickSaved) {
            self.userInfo.nickname = res.userInfo.nickName || self.userInfo.nickname
          }
          self.userInfo.avatar = res.userInfo.avatarUrl || self.userInfo.avatar
        }
      },
      fail: function () {},
    })
  } catch (e) {}
}

/** 改名字：本地保存并在建房/加入时带上；成功返回 true */
Main.prototype.saveNickname = function (raw) {
  var n = String(raw || '').trim().slice(0, 12)
  if (!n) return false
  this.userInfo.nickname = n
  this._nickSaved = true
  try { wx.setStorageSync('nickname', n) } catch (e) {}
  return true
}

/** 头像缓存：返回 image 或 null（异步加载，加载完成后后续帧自然刷新） */
Main.prototype.getAvatar = function (url) {
  if (!url) return null
  var self = this
  var cached = this.avatars[url]
  if (cached !== undefined) return cached || null
  this.avatars[url] = null
  try {
    wx.getImageInfo({
      src: url,
      success: function (res) {
        try {
          var img = self.canvas.createImage()
          img.onload = function () { self.avatars[url] = img }
          img.onerror = function () { self.avatars[url] = false }
          img.src = res.path
        } catch (e) { self.avatars[url] = false }
      },
      fail: function () { self.avatars[url] = false },
    })
  } catch (e) {
    this.avatars[url] = false
  }
  return null
}

Main.prototype.dispatchTouch = function (phase, e) {
  var t = (phase === 'end' || phase === 'cancel') ? (e.changedTouches && e.changedTouches[0]) : (e.touches && e.touches[0])
  if (!t || !this.scene || !this.scene.onTouch) return
  this.scene.onTouch(phase, t.clientX, t.clientY)
}

Main.prototype.switchScene = function (SceneClass, params) {
  if (this.scene && this.scene.destroy) this.scene.destroy()
  this.scene = new SceneClass(this, params)
}

/** 主动问一次网络类型（启动/回前台时）；拿不到就当没断，避免误报 */
Main.prototype.checkNet = function () {
  var self = this
  try {
    wx.getNetworkType({
      success: function (r) { self.setNetDown(r && r.networkType === 'none') },
      fail: function () {},
    })
  } catch (e) {}
}

Main.prototype.setNetDown = function (down) {
  down = !!down
  if (down === this.netDown) return
  this.netDown = down
  this.toast(down ? '网络已断开，联机操作会失败' : '网络已恢复')
}

Main.prototype.toast = function (msg) {
  require('./ui/widget.js').toast(msg)
}

Main.prototype.render = function () {
  var ctx = this.ctx
  ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0)
  // 牌桌背景（渐变对象缓存，避免每帧重建）
  if (!this._bgGradient) {
    var g = ctx.createLinearGradient(0, 0, 0, this.screenH)
    g.addColorStop(0, config.COLOR.tableTop)
    g.addColorStop(1, config.COLOR.tableBottom)
    this._bgGradient = g
  }
  ctx.fillStyle = this._bgGradient
  ctx.fillRect(0, 0, this.screenW, this.screenH)
  if (!this.scene) return
  try {
    if (this.scene.update) this.scene.update(Date.now())
    this.scene.render(ctx, Date.now())
    this.renderError = null
  } catch (e) {
    // 渲染出错时把错误直接画在屏幕上，避免白屏无从排查
    this.renderError = e
    console.error('[渲染错误]', e && e.stack ? e.stack : e)
  }
  if (this.renderError) {
    ctx.fillStyle = 'rgba(0,0,0,0.75)'
    ctx.fillRect(0, 0, this.screenW, this.screenH)
    ctx.fillStyle = '#ff6b6b'
    ctx.font = 'bold 15px sans-serif'
    ctx.textAlign = 'left'
    ctx.textBaseline = 'top'
    var msg = (this.renderError && (this.renderError.stack || this.renderError.message)) || String(this.renderError)
    var lines = String(msg).split('\n')
    for (var i = 0; i < Math.min(lines.length, 22); i++) {
      ctx.fillText(lines[i], 10, 12 + i * 20)
    }
  }
}

module.exports = Main
