/**
 * 音效播放模块（CommonJS）
 *
 * 音源：按 3DChinese-Mahjong（MIT）sfx.gd 的合成公式，用 tools/gen-audio.js
 * 本地渲染出的 wav（assets/audio/），碰/杠/暗杠/补杠/亮牌为公式派生变体。
 *
 * 【实例数约束】微信 InnerAudioContext 同时最多存在 10 个，因此不搞
 * 「每音效一个实例」：高频音效（出牌/摸牌/按钮/滴答）各占一个专属实例
 * （src 固定，stop+play 即从头重播，零加载延迟）；低频事件音效（碰/杠/
 * 胡/流局等）共享 3 条轮转声道、人声 2 条（换 src 播放，微信对包内资源
 * 有缓存，首次略延迟可接受）；BGM 独占 1 条（loop 循环）。合计 10 个。
 *
 * 【play 永不抛异常】音效挂掉不能影响玩法：未加载好/换 src 失败一律静默跳过。
 */

var SFX_PATH = {
  clack: '/assets/audio/clack.wav',       // 出牌（四家）
  draw: '/assets/audio/draw.wav',         // 我方摸牌
  tap: '/assets/audio/tap.wav',           // 按钮点击
  tickd: '/assets/audio/tickd.wav',       // 倒计时最后 5 秒滴答
  peng: '/assets/audio/peng.wav',         // 碰
  gang: '/assets/audio/gang.wav',         // 明杠
  angang: '/assets/audio/angang.wav',     // 暗杠
  bugang: '/assets/audio/bugang.wav',     // 补杠
  liang: '/assets/audio/liang.wav',       // 亮牌（报听）
  zimo: '/assets/audio/zimo.wav',         // 自摸胡 / 七小对
  sad: '/assets/audio/sad.wav',           // 流局
  shuffle: '/assets/audio/shuffle.wav',   // 发牌/新一局
  firstcircle: '/assets/audio/firstcircle.wav', // 第一圈同牌罚分
  // 人声（tools/gen-voice.js 用 Windows SAPI 本地合成，碰/杠/胡喊词）
  vPeng: '/assets/audio/v-peng.wav',
  vGang: '/assets/audio/v-gang.wav',
  vAngang: '/assets/audio/v-angang.wav',
  vBugang: '/assets/audio/v-bugang.wav',
  vZimo: '/assets/audio/v-zimo.wav',
  vHu: '/assets/audio/v-hu.wav',
  vLiang: '/assets/audio/v-liang.wav',
}

/** 对局事件 → 音效序列（[0]=牌声，其余=人声），一次节流判定一起播 */
var EVENT_SFX = {
  peng: ['peng', 'vPeng'],
  gang: ['gang', 'vGang'],
  angang: ['angang', 'vAngang'],
  bugang: ['bugang', 'vBugang'],
  zimo: ['zimo', 'vZimo'],
  qidui: ['zimo', 'vZimo'],
  hu: ['zimo', 'vHu'], // 本玩法无点炮，防御分支
  liang: ['liang', 'vLiang'],
  liuju: ['sad'],
  firstcircle: ['firstcircle'],
}

/** 相对音量（渲染已统一峰值归一化，这里按重要度调远近感） */
var PER_GAIN = {
  clack: 0.9, draw: 0.55, tap: 0.6, tickd: 0.5,
  peng: 1.0, gang: 1.0, angang: 1.0, bugang: 1.0,
  liang: 0.75, zimo: 0.85, sad: 0.8, shuffle: 0.8, firstcircle: 0.7,
  vPeng: 0.9, vGang: 0.9, vAngang: 0.9, vBugang: 0.9,
  vZimo: 0.95, vHu: 0.95, vLiang: 0.7,
}

/** 同音效最短重放间隔 ms（防四家连打爆音 / 滴答每秒至多一声） */
var MIN_GAP = {
  clack: 60, draw: 80, tap: 40, tickd: 900,
  peng: 100, gang: 100, angang: 100, bugang: 100,
  liang: 150, zimo: 150, sad: 300, shuffle: 300, firstcircle: 150,
}

var MASTER = 0.9
var BGM_GAIN = 0.35 // BGM 压低在音效之下（独立实例，绝不参与轮转抢占）

var EXCLUSIVE = ['clack', 'draw', 'tap', 'tickd'] // 专属实例的音效 id
var POOL_SIZE = 3                                 // 事件牌效共享声道数
var VOICE_POOL_SIZE = 2                           // 人声声道数（合计 4+3+2+1(BGM)=10 = 微信上限）

var _excl = {}    // id -> InnerAudioContext（src 固定）
var _pool = []    // 事件牌效轮转声道
var _poolIdx = 0
var _vpool = []   // 人声轮转声道
var _vpoolIdx = 0
var _bgm = null   // BGM 独占实例：不进任何池——被音效抢占就是「整局没音乐」，量级不同
var _bgmWanted = false  // 业务侧意图「应该放 BGM」，与「是否真的响了」解耦（资源未就绪时记意图）
var _bgmStarted = false // 已把 play 发出去过（防止重复 play 从头打断）
var _bgmBroken = false  // BGM 资源加载失败（仓库不带 bgm.mp3）：不再反复重试
var _lastAt = {}  // id/事件 -> 上次播放时刻（节流）
var _muted = false
var _ok = false   // 音频环境是否可用（无 wx / 初始化失败则全程静默）

function storageGet(key) {
  try { return wx.getStorageSync(key) } catch (e) { return '' }
}

function init() {
  if (typeof wx === 'undefined' || !wx || typeof wx.createInnerAudioContext !== 'function') return
  try {
    // 钉死「跟随系统静音键」的意图：基础库 2.3.0 起该行为由这个接口统一控制，
    // 默认即 true，这里写出来防止未来默认值漂移导致静音行为悄悄变化
    if (typeof wx.setInnerAudioOption === 'function') {
      wx.setInnerAudioOption({ obeyMuteSwitch: true })
    }
  } catch (e) {}

  _muted = storageGet('audioMuted') === '1'

  try {
    for (var i = 0; i < EXCLUSIVE.length; i++) {
      var id = EXCLUSIVE[i]
      var ctx = wx.createInnerAudioContext()
      ctx.src = SFX_PATH[id]
      ctx.volume = 0 // 预载阶段不发声；首个 play 时再设实际音量
      ctx.obeyMuteSwitch = true
      _excl[id] = ctx
    }
    for (var p = 0; p < POOL_SIZE; p++) {
      var v = wx.createInnerAudioContext()
      v.obeyMuteSwitch = true
      // 分别预载最常发生的事件音效（碰/胡/流局），首次播放即接近零延迟
      v.src = SFX_PATH[p === 0 ? 'peng' : p === 1 ? 'zimo' : 'sad']
      v.volume = 0
      _pool.push(v)
    }
    for (var q = 0; q < VOICE_POOL_SIZE; q++) {
      var w = wx.createInnerAudioContext()
      w.obeyMuteSwitch = true
      w.src = SFX_PATH[q === 0 ? 'vPeng' : 'vZimo'] // 预载最常喊的碰/自摸人声
      w.volume = 0
      _vpool.push(w)
    }
    _bgm = wx.createInnerAudioContext()
    _bgm.obeyMuteSwitch = true
    _bgm.src = '/assets/audio/bgm.mp3'
    _bgm.loop = true // 循环由实例自身维持，不靠监听结束再接（切后台漏一次结尾就断音乐）
    _bgm.volume = 0
    // 背景音乐文件不入库（授权因曲而异）：没放 assets/audio/bgm.mp3 时只是没音乐，别冒错
    if (_bgm.onError) _bgm.onError(function () { _bgmBroken = true; _bgmStarted = false })
    _ok = true
  } catch (e) {
    _ok = false
  }
}

function vol(id, gain) {
  return Math.max(0, Math.min(1, MASTER * (PER_GAIN[id] || 1) * (gain || 1)))
}

/** 播一个音效（不发节流判定，供 play/playEvent 内部用）。永不抛异常 */
function playId(id, gain) {
  try {
    var ex = _excl[id]
    if (ex) {
      ex.volume = vol(id, gain)
      ex.stop() // stop 后 play 从头开始（同 src 重播的标准姿势）
      ex.play()
      return
    }
    var isVoice = id.slice(0, 1) === 'v' && SFX_PATH[id] && SFX_PATH[id].indexOf('/v-') >= 0
    var pool = isVoice ? _vpool : _pool
    if (!pool.length) return
    var idx = isVoice ? _vpoolIdx : _poolIdx
    if (isVoice) _vpoolIdx = (_vpoolIdx + 1) % _vpool.length
    else _poolIdx = (_poolIdx + 1) % _pool.length
    var v = pool[idx]
    v.stop()
    v.src = SFX_PATH[id] // 换 src 播放；包内资源有缓存，二次起延迟很小
    v.volume = vol(id, gain)
    v.play()
  } catch (e) {}
}

/** 播放一个音效（单音效接口：tap/draw/clack/tickd/shuffle）。永不抛异常；被节流/静音时静默跳过 */
function play(id, gain) {
  if (!_ok || _muted) return
  var now = Date.now()
  if (now - (_lastAt[id] || -1e9) < (MIN_GAP[id] || 100)) return
  _lastAt[id] = now
  playId(id, gain)
}

/**
 * 播放一个对局事件（牌声+人声一起，一次节流判定）。
 * 事件名即引擎日志的 t 字段（peng/gang/angang/bugang/zimo/qidui/liang/liuju/firstcircle）。
 */
function playEvent(evt) {
  var pair = EVENT_SFX[evt]
  if (!pair || !_ok || _muted) return
  var now = Date.now()
  if (now - (_lastAt[evt] || -1e9) < (MIN_GAP[pair[0]] || 100)) return
  _lastAt[evt] = now
  for (var i = 0; i < pair.length; i++) playId(pair[i])
}

// ---------------- 背景音乐 ----------------

/** 请求播放 BGM（幂等）。启动时调用一次；首次自动起播被拦时由 ensureBgm 借手势重试 */
function playBgm() {
  _bgmWanted = true
  if (!_ok || _muted || _bgmStarted || _bgmBroken) return
  try {
    _bgmStarted = true
    _bgm.volume = BGM_GAIN
    _bgm.play()
  } catch (e) {
    _bgmStarted = false
  }
}

/** 停 BGM（目前仅静音/销毁用；业务侧不主动停） */
function stopBgm() {
  _bgmWanted = false
  if (!_ok || !_bgmStarted) return
  try { _bgm.stop() } catch (e) {}
  _bgmStarted = false
}

/** 首次触摸兜底：若 BGM 还没真正起播（autoplay 被拦/资源慢），借这次手势起播 */
function ensureBgm() {
  if (_bgmWanted && !_bgmStarted) playBgm()
}

// ---------------- 静音开关 ----------------

function setMuted(m) {
  _muted = !!m
  try { wx.setStorageSync('audioMuted', _muted ? '1' : '0') } catch (e) {}
  if (!_ok) return
  if (_muted) {
    // 静音即时生效：掐掉所有正在响的，而不是等播完
    for (var k in _excl) { try { _excl[k].stop() } catch (e) {} }
    for (var i = 0; i < _pool.length; i++) { try { _pool[i].stop() } catch (e) {} }
    for (var j = 0; j < _vpool.length; j++) { try { _vpool[j].stop() } catch (e) {} }
    if (_bgm && _bgmStarted) { try { _bgm.stop() } catch (e) {} }
    _bgmStarted = false
    return
  }
  // 取消静音：业务侧仍想要 BGM 就接回来（_bgmWanted 不因静音而丢弃）
  playBgm()
}

function toggleMuted() {
  setMuted(!_muted)
  return _muted
}

init()

module.exports = {
  play: play,
  playEvent: playEvent,
  playBgm: playBgm,
  ensureBgm: ensureBgm,
  setMuted: setMuted,
  toggleMuted: toggleMuted,
  get muted() { return _muted },
}
