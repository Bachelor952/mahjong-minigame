/**
 * 人声生成器：Windows 自带 SAPI TTS（Microsoft Huihui 女声）合成碰/杠/胡人声，
 * 输出 wav 到 assets/audio/v-*.wav。
 *
 * 用法：node tools/gen-voice.js
 * 说明：完全本地合成（零网络/零版权）。SSML 提音调语速让喊词短促上扬；
 * 中文经带 BOM 的临时 .ps1 传给 PowerShell，避免命令行编码乱码。
 */

var fs = require('fs')
var path = require('path')
var cp = require('child_process')

var LINES = {
  'v-peng': '碰！',
  'v-gang': '杠！',
  'v-angang': '暗杠！',
  'v-bugang': '开杠！',
  'v-zimo': '自摸！',
  'v-hu': '胡！',
  'v-liang': '听牌！',
}

var outDir = path.join(__dirname, '..', 'assets', 'audio')
fs.mkdirSync(outDir, { recursive: true })

// SSML：音调 +18%、语速 +12%（短促上扬的牌桌喊声；SAPI 的 prosody 支持 % 增减）
var ps1 = [
  "Add-Type -AssemblyName System.Speech",
  "$s = New-Object System.Speech.Synthesis.SpeechSynthesizer",
  "$s.SelectVoice('Microsoft Huihui Desktop')",
  "$s.Volume = 100",
]
for (var name in LINES) {
  var file = path.join(outDir, name + '.wav')
  var ssml = '<speak version="1.0" xmlns="http://www.w3.org/2001/10/synthesis" xml:lang="zh-CN">' +
    '<voice name="Microsoft Huihui Desktop">' +
    '<prosody pitch="+18%" rate="+12%">' + LINES[name] + '</prosody></voice></speak>'
  ps1.push("$s.SetOutputToWaveFile('" + file.replace(/\\/g, '/') + "')")
  ps1.push("$s.SpeakSsml('" + ssml + "')")
}
ps1.push("$s.Dispose()")
ps1.push("Write-Output 'PS1-DONE'")

var tmpPs1 = path.join(require('os').tmpdir(), 'mj-voice-gen.ps1')
fs.writeFileSync(tmpPs1, '﻿' + ps1.join('\n'), 'utf8')

var r = cp.spawnSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', tmpPs1], {
  encoding: 'utf8', timeout: 120000,
})
if (r.status !== 0 || r.stdout.indexOf('PS1-DONE') < 0) {
  console.error('PowerShell 输出:', r.stdout, r.stderr)
  process.exit(1)
}

for (var n in LINES) {
  var f = path.join(outDir, n + '.wav')
  // 峰值归一化到 0.85：SAPI 不同词条输出响度差 3~8 倍（"胡"轻、"暗杠"响），统一拉齐
  var b = fs.readFileSync(f)
  var peak = 0
  for (var i = 44; i < b.length; i += 2) {
    var v = Math.abs(b.readInt16LE(i))
    if (v > peak) peak = v
  }
  if (peak > 0) {
    var k = Math.round(0.85 * 32768) / peak
    for (var j = 44; j < b.length; j += 2) {
      var s = b.readInt16LE(j)
      var nv = Math.round(s * k)
      b.writeInt16LE(Math.max(-32768, Math.min(32767, nv)), j)
    }
    fs.writeFileSync(f, b)
  }
  var sz = fs.statSync(f).size
  console.log(n + '.wav  ' + (sz / 1024).toFixed(1) + 'KB  「' + LINES[n] + '」')
}
console.log('人声生成完成')
