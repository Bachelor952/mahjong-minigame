/**
 * 通用 UI 组件：按钮、面板、文本、弹窗封装（CommonJS）
 */

var COLOR = require('../config.js').COLOR
var audio = require('../audio.js')

function rrPath(ctx, x, y, w, h, r) {
  r = Math.min(r, w / 2, h / 2)
  ctx.beginPath()
  ctx.moveTo(x + r, y)
  ctx.arcTo(x + w, y, x + w, y + h, r)
  ctx.arcTo(x + w, y + h, x, y + h, r)
  ctx.arcTo(x, y + h, x, y, r)
  ctx.arcTo(x, y, x + w, y, r)
  ctx.closePath()
}

function drawPanel(ctx, x, y, w, h, opts) {
  var o = opts || {}
  ctx.save()
  if (o.alpha !== undefined) ctx.globalAlpha = o.alpha
  rrPath(ctx, x, y, w, h, o.radius !== undefined ? o.radius : 10)
  ctx.fillStyle = o.fill || COLOR.panel
  ctx.fill()
  if (o.stroke) {
    ctx.lineWidth = o.lineWidth || 1
    ctx.strokeStyle = o.stroke
    ctx.stroke()
  }
  ctx.restore()
}

function drawText(ctx, str, x, y, opts) {
  var o = opts || {}
  ctx.save()
  if (o.alpha !== undefined) ctx.globalAlpha = o.alpha
  ctx.font = (o.bold === false ? '' : 'bold ') + (o.size || 14) + 'px sans-serif'
  ctx.fillStyle = o.color || COLOR.text
  ctx.textAlign = o.align || 'left'
  ctx.textBaseline = o.baseline || 'middle'
  ctx.fillText(str, x, y)
  ctx.restore()
}

/** 文本按钮 */
function Button(opts) {
  this.x = 0; this.y = 0; this.w = 0; this.h = 0
  this.label = opts.label || ''
  this.color = opts.color || COLOR.btn
  this.disabledColor = COLOR.btnDisabled
  this.textColor = opts.textColor || '#ffffff'
  this.fontSize = opts.fontSize || 16
  this.onClick = opts.onClick || null
  this.disabled = !!opts.disabled
  if (opts.x !== undefined) this.setRect(opts.x, opts.y, opts.w, opts.h)
}

Button.prototype.setRect = function (x, y, w, h) {
  this.x = x; this.y = y; this.w = w; this.h = h
}

Button.prototype.contains = function (px, py) {
  return px >= this.x && px <= this.x + this.w && py >= this.y && py <= this.y + this.h
}

/** 统一触发入口：点击反馈音 + 回调（各场景触发按钮一律走这里，保证按钮都有声音） */
Button.prototype.fire = function () {
  try { audio.play('tap') } catch (e) {}
  if (this.onClick) this.onClick()
}

Button.prototype.draw = function (ctx, pressed) {
  var fill = this.disabled ? this.disabledColor : this.color
  var dy = pressed ? 1 : 0
  ctx.save()
  ctx.shadowColor = 'rgba(0,0,0,0.35)'
  ctx.shadowBlur = 4
  ctx.shadowOffsetY = 2
  rrPath(ctx, this.x, this.y + dy, this.w, this.h - 2, this.h / 2)
  ctx.fillStyle = fill
  ctx.fill()
  ctx.restore()
  drawText(ctx, this.label, this.x + this.w / 2, this.y + this.h / 2 + dy, {
    size: this.fontSize, color: this.textColor, align: 'center',
  })
}

// ---------------- 弹窗封装 ----------------

function modal(opts) {
  return new Promise(function (resolve) {
    try {
      wx.showModal(Object.assign({}, opts, {
        success: function (res) { resolve(res) },
        fail: function () { resolve({ confirm: false }) },
      }))
    } catch (e) {
      resolve({ confirm: false })
    }
  })
}

function toast(msg) {
  try {
    wx.showToast({ title: msg || '', icon: 'none', duration: 1800 })
  } catch (e) {}
}

module.exports = {
  rrPath: rrPath,
  drawPanel: drawPanel,
  drawText: drawText,
  Button: Button,
  modal: modal,
  toast: toast,
}
