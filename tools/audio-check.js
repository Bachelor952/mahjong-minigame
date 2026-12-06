/**
 * 音效模块行为测试：mock wx 验证实例配额、节流、共享声道轮转、静音持久化。
 * 用法：node tools/audio-check.js
 */

var assert = require('assert')

function MockAudio() {
  this.src = ''
  this.volume = 0
  this.playCount = 0
  this.stopped = false
}
MockAudio.prototype.play = function () { this.playCount++; this.stopped = false }
MockAudio.prototype.stop = function () { this.stopped = true }
// 真实 InnerAudioContext 有一组事件注册方法，mock 少了会让 audio.js 的初始化抛错
MockAudio.prototype.onError = function (f) { this._onError = f }
MockAudio.prototype.onCanplay = function (f) { this._onCanplay = f }
MockAudio.prototype.onEnded = function (f) { this._onEnded = f }

/** 每个用例用全新的 wx mock + 干净的模块缓存（audio.js 是 require 单例） */
function freshEnv(storage) {
  var stor = storage || {}
  var created = []
  global.wx = {
    createInnerAudioContext: function () {
      var a = new MockAudio()
      created.push(a)
      return a
    },
    setInnerAudioOption: function () {},
    getStorageSync: function (k) { return k in stor ? stor[k] : '' },
    setStorageSync: function (k, v) { stor[k] = v },
  }
  delete require.cache[require.resolve('../js/audio.js')]
  return { audio: require('../js/audio.js'), created: created, stor: stor }
}

// 1. 无 wx 环境：全程静默，不抛异常
delete global.wx
delete require.cache[require.resolve('../js/audio.js')]
var silent = require('../js/audio.js')
silent.play('clack')
assert.strictEqual(silent.toggleMuted(), true) // storage 不可用也返回切换后的值
silent.toggleMuted()
console.log('无 wx 环境静默退化 ✓')

// 2. 实例配额：专属 4 + 牌声池 3 + 人声池 2 + BGM 1 = 10（微信 InnerAudioContext 上限）
var env = freshEnv()
assert.strictEqual(env.created.length, 10, '应创建 10 个音频实例，实际 ' + env.created.length)
assert.strictEqual(env.audio.muted, false)
console.log('实例配额 10/10 ✓')

// 2b. BGM：独立实例、src 正确、playBgm 幂等
var bgm = env.created[9]
assert.strictEqual(bgm.src, '/assets/audio/bgm.mp3', 'BGM 实例预载 bgm.mp3')
env.audio.playBgm()
assert.strictEqual(bgm.playCount, 1, 'BGM 应起播')
env.audio.playBgm() // 幂等：重复调用不从头打断
assert.strictEqual(bgm.playCount, 1, '重复 playBgm 不应重播')
console.log('BGM 起播与幂等 ✓')

// 3. 高频音效走专属实例：固定 src、音量正确
var clack = env.created[0]
assert.strictEqual(clack.src, '/assets/audio/clack.wav')
env.audio.play('clack')
assert.strictEqual(clack.playCount, 1)
assert.strictEqual(Math.round(clack.volume * 100) / 100, 0.81) // 0.9 master × 0.9 perGain
console.log('专属实例播放与音量 ✓')

// 4. 节流：60ms 内重复播放只响一声
env.audio.play('clack')
assert.strictEqual(clack.playCount, 1, '节流窗口内的第二次播放应被跳过')
console.log('同 id 节流 ✓')

// 5. 事件音效走共享池并轮转：peng→zimo 预载位→轮到空闲声道
var pool = env.created.slice(4, 7) // 牌声池 3 条（4-8 里后 2 条是人声池）
assert.strictEqual(pool[0].src, '/assets/audio/peng.wav', 'pool[0] 预载碰声')
assert.strictEqual(pool[1].src, '/assets/audio/zimo.wav', 'pool[1] 预载胡声')
assert.strictEqual(pool[2].src, '/assets/audio/sad.wav', 'pool[2] 预载流局声')
env.audio.play('gang')
assert.strictEqual(pool[0].src, '/assets/audio/gang.wav') // 从 pool[0] 开始轮转
env.audio.play('angang')
assert.strictEqual(pool[1].src, '/assets/audio/angang.wav')
env.audio.play('bugang')
assert.strictEqual(pool[2].src, '/assets/audio/bugang.wav')
env.audio.play('liang')
assert.strictEqual(pool[0].src, '/assets/audio/liang.wav') // 回绕
console.log('共享声道轮转与换 src ✓')

// 5b. playEvent：牌声 + 人声同时播，共用一次节流判定
var vpool = env.created.slice(7, 9) // 人声池 2 条（第 10 个是 BGM 独立实例）
assert.strictEqual(vpool.length, 2, '人声池 2 条')
assert.strictEqual(vpool[0].src, '/assets/audio/v-peng.wav', '人声池预载碰声')
assert.strictEqual(vpool[1].src, '/assets/audio/v-zimo.wav', '人声池预载自摸声')
var poolSum = pool.reduce(function (s, v) { return s + v.playCount }, 0)
var voiceSum = vpool.reduce(function (s, v) { return s + v.playCount }, 0)
env.audio.playEvent('peng')
assert.strictEqual(pool.reduce(function (s, v) { return s + v.playCount }, 0), poolSum + 1, '牌声应播一声')
assert.strictEqual(vpool.reduce(function (s, v) { return s + v.playCount }, 0), voiceSum + 1, '人声应播一声')
env.audio.playEvent('peng') // 节流窗口内重复事件：牌声人声都不播
assert.strictEqual(pool.reduce(function (s, v) { return s + v.playCount }, 0), poolSum + 1, '事件节流应同时拦住牌声')
assert.strictEqual(vpool.reduce(function (s, v) { return s + v.playCount }, 0), voiceSum + 1, '事件节流应同时拦住人声')
env.audio.playEvent('zimo') // 不同事件不受影响
assert.strictEqual(vpool.reduce(function (s, v) { return s + v.playCount }, 0), voiceSum + 2, '自摸人声应播')
console.log('playEvent 牌声+人声并播与节流联动 ✓')

// 6. 静音：即时掐声 + 持久化；取消后恢复（不依赖具体轮转下标）
var allCh = pool.concat(vpool)
var before = allCh.map(function (v) { return v.playCount })
assert.strictEqual(env.audio.toggleMuted(), true)
assert.strictEqual(env.stor.audioMuted, '1', '静音状态应写入 storage')
env.audio.play('zimo')
env.audio.play('sad')
env.audio.play('peng')
env.audio.playEvent('peng')
assert.deepStrictEqual(allCh.map(function (v) { return v.playCount }), before, '静音时不应发声')
assert.strictEqual(bgm.playCount, 1, '静音应掐掉正在响的 BGM')
assert.strictEqual(env.audio.toggleMuted(), false)
assert.strictEqual(env.stor.audioMuted, '0')
assert.strictEqual(bgm.playCount, 2, '取消静音后 BGM 应接回（_bgmWanted 不因静音丢弃）')
env.audio.play('sad') // 取消静音后恢复（sad 静音时被跳过、5b 未播过，不在节流窗口）
var sum = allCh.reduce(function (s, v) { return s + v.playCount }, 0)
var beforeSum = before.reduce(function (s, c) { return s + c }, 0)
assert.strictEqual(sum, beforeSum + 1, '取消静音后应恰好多播一声')
console.log('静音开关与持久化 ✓')

// 7. 启动时从 storage 恢复静音状态
var env2 = freshEnv({ audioMuted: '1' })
assert.strictEqual(env2.audio.muted, true, '应从 storage 恢复静音状态')
console.log('静音状态启动恢复 ✓')

console.log('音效模块行为测试通过 ✓')
