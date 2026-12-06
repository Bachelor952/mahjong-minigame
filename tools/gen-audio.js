/**
 * 音效生成器：按 3DChinese-Mahjong（MIT, github.com/wangchaozhi）scripts/sfx.gd
 * 的合成公式移植渲染 wav，并派生变体区分碰/杠/暗杠/补杠/亮牌等事件。
 *
 * 用法：node tools/gen-audio.js   （输出到 assets/audio/*.wav，确定性输出可重复跑）
 * 纯客户端素材，不碰引擎/云函数，无需同步副本。
 */

var fs = require('fs')
var path = require('path')

var RATE = 44100 // sfx.gd 用 32000，这里用标准 CD 率渲染，公式按秒计算不受影响

// 确定性伪随机（Godot RandomNumberGenerator 序列不同没关系，固定 seed 保证可重复）
function Lcg(seed) {
  this.s = seed >>> 0
}
Lcg.prototype.next = function () {
  // Numerical Recipes 的 LCG
  this.s = (Math.imul(this.s, 1664525) + 1013904223) >>> 0
  return this.s / 4294967296
}

function silence(dur) {
  var n = Math.round(dur * RATE)
  var s = new Float32Array(n)
  return s
}

function mix(dst, src, atSec) {
  var off = Math.round(atSec * RATE)
  for (var i = 0; i < src.length; i++) {
    var j = off + i
    if (j >= dst.length) break
    dst[j] += src[i]
  }
}

// ---------------- sfx.gd 原版公式 ----------------

/** 麻将牌拍在桌面上的脆响（出牌）。噪声瞬态 + 金属泛音 + 低频闷响 */
function clack() {
  var dur = 0.10
  var s = silence(dur)
  var rng = new Lcg(7)
  for (var i = 0; i < s.length; i++) {
    var t = i / RATE
    var hit = (rng.next() * 2 - 1) * Math.exp(-t * 220) * 0.9
    var ring = (Math.sin(2 * Math.PI * 1420 * t) * 0.55 + Math.sin(2 * Math.PI * 2380 * t) * 0.3) * Math.exp(-t * 70)
    var thump = Math.sin(2 * Math.PI * 170 * t) * Math.exp(-t * 55) * 0.5
    s[i] = hit + ring + thump
  }
  return s
}

/** 轻微的「嗒」声（按钮；变体用于摸牌/倒计时） */
function tick(opts) {
  opts = opts || {}
  var dur = opts.dur || 0.06
  var freq = opts.freq || 2400
  var amp = opts.amp || 0.7
  var decay = opts.decay || 240
  var s = silence(dur)
  var rng = new Lcg(opts.seed || 3)
  for (var i = 0; i < s.length; i++) {
    var t = i / RATE
    s[i] = (Math.sin(2 * Math.PI * freq * t) * 0.6 + (rng.next() * 2 - 1) * 0.2) * Math.exp(-t * decay) * amp
  }
  return s
}

/** 低沉的下滑闷响（碰/杠基础）。频率从高频滑落到底频的相位积分正弦 */
function thud(opts) {
  opts = opts || {}
  var dur = opts.dur || 0.18
  var f0 = opts.f0 || 95 // 落定频率
  var sweep = opts.sweep || 260 // 起始超出量
  var decay = opts.decay || 20
  var amp = opts.amp || 0.9
  var s = silence(dur)
  var rng = new Lcg(opts.seed || 5)
  var phase = 0
  for (var i = 0; i < s.length; i++) {
    var t = i / RATE
    var freq = f0 + sweep * Math.exp(-t * 14)
    phase += 2 * Math.PI * freq / RATE
    s[i] = Math.sin(phase) * Math.exp(-t * decay) * amp + (rng.next() * 2 - 1) * Math.exp(-t * 150) * 0.25
  }
  return s
}

/** 上行琶音（胡牌）。notes=[频率...]，endLen=末音持续 */
function fanfare(notes, step, endLen, amp) {
  var total = (notes.length - 1) * step + endLen + 0.05
  var s = silence(total)
  for (var j = 0; j < notes.length; j++) {
    var f = notes[j]
    var len = j === notes.length - 1 ? endLen : 0.30
    var note = silence(len)
    for (var i = 0; i < note.length; i++) {
      var t = i / RATE
      var env = Math.min(t * 40, 1) * Math.exp(-t * 6)
      note[i] += (Math.sin(2 * Math.PI * f * t) * 0.5 + Math.sin(2 * Math.PI * f * 2 * t) * 0.15 + Math.sin(2 * Math.PI * f * 0.5 * t) * 0.1) * env * 0.5
    }
    mix(s, note, j * step)
  }
  void amp
  return s
}

/** 下行双音（流局/罚分警示） */
function sad(notes, noteLen, amp) {
  var total = notes[notes.length - 1].at + noteLen + 0.05
  var s = silence(total)
  for (var j = 0; j < notes.length; j++) {
    var f = notes[j].f
    var note = silence(noteLen)
    for (var i = 0; i < note.length; i++) {
      var t = i / RATE
      var env = Math.min(t * 30, 1) * Math.exp(-t * 7)
      note[i] += (Math.sin(2 * Math.PI * f * t) * 0.5 + Math.sin(2 * Math.PI * f * 2 * t) * 0.1) * env * (amp || 0.5)
    }
    mix(s, note, notes[j].at)
  }
  return s
}

/** 一连串细碎的洗牌/码牌声（发牌） */
function shuffleSfx() {
  var dur = 0.65
  var s = silence(dur)
  var rng = new Lcg(99)
  for (var c = 0; c < 16; c++) {
    var start = rng.next() * 0.5
    var freq = 1100 + rng.next() * 1500
    var amp = 0.2 + rng.next() * 0.2
    var seg = silence(0.04)
    for (var i = 0; i < seg.length; i++) {
      var t = i / RATE
      seg[i] += ((rng.next() * 2 - 1) * 0.6 + Math.sin(2 * Math.PI * freq * t) * 0.4) * Math.exp(-t * 300) * amp
    }
    mix(s, seg, start)
  }
  return s
}

// ---------------- 变体（基于原版公式调参派生） ----------------

function angang() {
  // 暗杠：更低沉 + 90ms 后第二下更闷（扣牌双击感）
  var s = silence(0.32)
  mix(s, thud({ f0: 68, sweep: 190, dur: 0.2 }), 0)
  mix(s, thud({ f0: 60, sweep: 150, dur: 0.18, amp: 0.75, seed: 8 }), 0.09)
  return s
}

function liang() {
  // 亮牌报听：A5→D6 上行双音，清亮提示（非 win 琶音的庆祝感）
  return sad([
    { f: 880.0, at: 0 },
    { f: 1174.66, at: 0.09 },
  ], 0.24, 0.42)
}

function firstcircle() {
  // 第一圈同牌罚分：B4→Ab4 短促下行
  return sad([
    { f: 493.88, at: 0 },
    { f: 415.30, at: 0.10 },
  ], 0.2, 0.45)
}

// ---------------- 渲染输出 ----------------

/** 峰值归一化到 level，保持各音效响度一致（后续按 perGain 调相对音量） */
function normalize(s, level) {
  var peak = 0
  for (var i = 0; i < s.length; i++) peak = Math.max(peak, Math.abs(s[i]))
  var k = peak > 0 ? level / peak : 0
  for (var j = 0; j < s.length; j++) s[j] *= k
  return s
}

/** 淡出最后 8ms 防止结尾爆音（硬截断会有咔声） */
function fadeOut(s) {
  var n = Math.min(Math.round(0.008 * RATE), s.length)
  for (var i = 0; i < n; i++) s[s.length - n + i] *= 1 - i / n
  return s
}

function writeWav(file, samples) {
  var data = Buffer.alloc(samples.length * 2)
  for (var i = 0; i < samples.length; i++) {
    var v = Math.max(-1, Math.min(1, samples[i]))
    data.writeInt16LE(Math.round(v * 32000), i * 2)
  }
  var hdr = Buffer.alloc(44)
  hdr.write('RIFF', 0)
  hdr.writeUInt32LE(36 + data.length, 4)
  hdr.write('WAVE', 8)
  hdr.write('fmt ', 12)
  hdr.writeUInt32LE(16, 16) // PCM chunk size
  hdr.writeUInt16LE(1, 20) // PCM
  hdr.writeUInt16LE(1, 22) // mono
  hdr.writeUInt32LE(RATE, 24)
  hdr.writeUInt32LE(RATE * 2, 28) // byte rate
  hdr.writeUInt16LE(2, 32) // block align
  hdr.writeUInt16LE(16, 34) // bits
  hdr.write('data', 36)
  hdr.writeUInt32LE(data.length, 40)
  fs.writeFileSync(file, Buffer.concat([hdr, data]))
}

var outDir = path.join(__dirname, '..', 'assets', 'audio')
fs.mkdirSync(outDir, { recursive: true })

var SFX = {
  // 原版公式
  clack: clack(),
  tap: tick(),
  peng: thud(),
  sad: sad([{ f: 392.0, at: 0 }, { f: 311.13, at: 0.25 }], 0.4, 0.5),
  shuffle: shuffleSfx(),
  // 原版调参变体
  draw: tick({ freq: 1500, amp: 0.5, decay: 180 }),
  tickd: tick({ freq: 2900, dur: 0.05, amp: 0.8, decay: 320, seed: 11 }),
  gang: thud({ f0: 80, sweep: 230, dur: 0.22, decay: 17, amp: 0.95 }),
  bugang: thud({ f0: 112, sweep: 310, dur: 0.15, amp: 0.85 }),
  zimo: fanfare([523.25, 659.25, 783.99, 1046.5, 1318.5], 0.1, 0.6),
  // 新配方
  angang: angang(),
  liang: liang(),
  firstcircle: firstcircle(),
}

// 播放端相对音量（js/audio.js perGain 与此对应）
var PER_GAIN = {
  clack: 0.9, draw: 0.55, tap: 0.6, tickd: 0.5,
  peng: 1.0, gang: 1.0, angang: 1.0, bugang: 1.0,
  liang: 0.75, zimo: 0.85, sad: 0.8, shuffle: 0.8, firstcircle: 0.7,
}

var total = 0
for (var name in SFX) {
  var s = normalize(fadeOut(SFX[name]), 0.88)
  var file = path.join(outDir, name + '.wav')
  writeWav(file, s)
  var kb = (fs.statSync(file).size / 1024).toFixed(1)
  total += fs.statSync(file).size
  console.log(name + '.wav  ' + (s.length / RATE).toFixed(2) + 's  ' + kb + 'KB')
}
console.log('合计 ' + (total / 1024).toFixed(0) + 'KB -> ' + outDir)
