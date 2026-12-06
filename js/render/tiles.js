/**
 * 麻将牌渲染：assets/tiles/ 贴图（默认风格，来源 github lietxia/mahjong_graphic，M+ 授权）
 * 保留离屏"图集"结构：每种尺寸把 35 个槽位（34 牌面 + 背面）各合成一次，
 * 之后每帧只用 drawImage 从图集取。贴图未加载完成/加载失败时退化为程序化绘制。
 */

const core = require('../mahjong/core.js')
const countIndex = core.countIndex
const anyTileOfIndex = core.anyTileOfIndex
const suitOf = core.suitOf
const rankOf = core.rankOf
const NUM_CHARS = core.NUM_CHARS

const TRAD_HONOR = { 1: '東', 2: '南', 3: '西', 4: '北', 5: '中', 6: '發' }
const KIND_BACK = 34 // 图集槽位 0..33 为牌面，34 为背面

const C_BLUE = '#1d3f8f'
const C_RED = '#c23a2b'
const C_GREEN = '#2b7d3f'
const C_DARKGREEN = '#1f5e30'
const C_DARKBLUE = '#2b5f9e'
const COLOR_HL = '#ffd34d'

// ---------------- 贴图加载 ----------------
// 文件名按 countIndex 命名：t0..t33（万0-8 筒9-17 条18-26 東27南28西29北30中31發32白33）+ back.png
const images = new Array(35).fill(null)

;(function loadTileImages() {
  if (typeof wx === 'undefined' || typeof wx.createImage !== 'function') return
  for (let k = 0; k < 35; k++) {
    const name = k === KIND_BACK ? 'back' : 't' + k
    try {
      const img = wx.createImage()
      img.onload = function () {
        images[k] = img
        buckets.clear() // 贴图就绪：清空图集，下一帧起改用真牌面
      }
      img.onerror = function () { /* 该槽位保持程序化绘制 */ }
      img.src = 'assets/tiles/' + name + '.png'
    } catch (e) { /* 无图片环境（测试工具）走程序化 */ }
  }
})()


const TONG_LAYOUTS = {
  1: [[.5, .5]],
  2: [[.5, .26], [.5, .74]],
  3: [[.24, .2], [.5, .5], [.76, .8]],
  4: [[.3, .25], [.7, .25], [.3, .75], [.7, .75]],
  5: [[.3, .22], [.7, .22], [.5, .5], [.3, .78], [.7, .78]],
  6: [[.32, .18], [.68, .18], [.32, .5], [.68, .5], [.32, .82], [.68, .82]],
  7: [[.22, .18], [.5, .3], [.78, .42], [.2, .74], [.4, .74], [.6, .74], [.8, .74]],
  8: [[.3, .15], [.7, .15], [.3, .38], [.7, .38], [.3, .62], [.7, .62], [.3, .85], [.7, .85]],
  9: [[.25, .18], [.5, .18], [.75, .18], [.25, .5], [.5, .5], [.75, .5], [.25, .82], [.5, .82], [.75, .82]],
}

const TIAO_LAYOUTS = {
  2: [[.35, .28], [.65, .72]],
  3: [[.5, .2], [.3, .62], [.7, .62]],
  4: [[.3, .25], [.7, .25], [.3, .75], [.7, .75]],
  5: [[.3, .2], [.7, .2], [.5, .5], [.3, .8], [.7, .8]],
  6: [[.3, .2], [.7, .2], [.3, .5], [.7, .5], [.3, .8], [.7, .8]],
  7: [[.5, .17], [.3, .5], [.5, .5], [.7, .5], [.3, .83], [.5, .83], [.7, .83]],
  8: [[.3, .16], [.7, .16], [.3, .4], [.7, .4], [.3, .64], [.7, .64], [.3, .88], [.7, .88]],
  9: [[.25, .18], [.5, .18], [.75, .18], [.25, .5], [.5, .5], [.75, .5], [.25, .82], [.5, .82], [.75, .82]],
}

// 饼点三色环（红/绿/蓝，参考设计资产表）：每饼固定配色，按布局顺序取色
const TONG_COLORS = {
  2: [C_RED, C_GREEN],
  3: [C_DARKBLUE, C_DARKBLUE, C_DARKBLUE],
  4: [C_GREEN, C_GREEN, C_GREEN, C_GREEN],
  5: [C_RED, C_RED, C_RED, C_RED, C_RED],
  6: [C_GREEN, C_GREEN, C_RED, C_RED, C_GREEN, C_GREEN],
  7: [C_RED, C_RED, C_RED, C_GREEN, C_GREEN, C_GREEN, C_GREEN],
  8: [C_GREEN, C_DARKBLUE, C_GREEN, C_DARKBLUE, C_GREEN, C_DARKBLUE, C_GREEN, C_DARKBLUE],
  9: [C_GREEN, C_GREEN, C_GREEN, C_RED, C_RED, C_RED, C_DARKBLUE, C_DARKBLUE, C_DARKBLUE],
}

/** 颜色工具：t>0 向白混合，t<0 向黑混合 */
function mixHex(hex, t) {
  const n = parseInt(hex.slice(1), 16)
  const ch = []
  for (let shift = 16; shift >= 0; shift -= 8) {
    const v = (n >> shift) & 255
    const target = t >= 0 ? 255 : 0
    const tt = t >= 0 ? t : -t
    ch.push(Math.round(v + (target - v) * tt))
  }
  return 'rgb(' + ch.join(', ') + ')'
}

let dpr = 1
const buckets = new Map() // 'cellW x cellH' -> {canvas, ctx, cellW, cellH, cols, drawn:Set}

function setPixelRatio(v) {
  if (v && v !== dpr) {
    dpr = v
    buckets.clear()
  }
}

function getBucket(cw, ch, bias) {
  const key = cw + 'x' + ch + '|' + bias
  let b = buckets.get(key)
  if (b) return b
  const cols = Math.max(1, Math.floor(1024 / (cw * dpr)))
  const rows = Math.ceil(35 / cols)
  const canvas = wx.createCanvas()
  canvas.width = Math.ceil(cols * cw * dpr)
  canvas.height = Math.ceil(rows * ch * dpr)
  const ctx = canvas.getContext('2d')
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
  b = { canvas, ctx, cellW: cw, cellH: ch, cols, drawn: new Set() }
  buckets.set(key, b)
  return b
}

function ensureTile(b, kind, bias) {
  if (b.drawn.has(kind)) return
  const cx = (kind % b.cols) * b.cellW
  const cy = Math.floor(kind / b.cols) * b.cellH
  b.ctx.save()
  b.ctx.translate(cx, cy)
  b.ctx.clearRect(0, 0, b.cellW, b.cellH)
  const img = images[kind]
  if (img && kind !== KIND_BACK) {
    // 贴图整张铺进槽位（272×389 源图，含 3D 侧边与圆角，比例与槽位几乎一致）
    b.ctx.drawImage(img, 0, 0, img.width, img.height, 0, 0, b.cellW, b.cellH)
  } else if (img && kind === KIND_BACK) {
    // 背面素材是横放构图，拉伸铺进竖牌槽（深蓝面 + 3D 侧边与牌面一致）
    b.ctx.drawImage(img, 0, 0, img.width, img.height, 0, 0, b.cellW, b.cellH)
  } else if (kind === KIND_BACK) {
    drawBack(b.ctx, b.cellW, b.cellH)
  } else {
    drawBody(b.ctx, b.cellW, b.cellH)
    drawFace(b.ctx, b.cellW, b.cellH, anyTileOfIndex(kind), bias)
  }
  b.ctx.restore()
  b.drawn.add(kind)
}

function rr(ctx, x, y, w, h, r) {
  r = Math.min(r, w / 2, h / 2)
  ctx.beginPath()
  ctx.moveTo(x + r, y)
  ctx.arcTo(x + w, y, x + w, y + h, r)
  ctx.arcTo(x + w, y + h, x, y + h, r)
  ctx.arcTo(x, y + h, x, y, r)
  ctx.arcTo(x, y, x + w, y, r)
  ctx.closePath()
}

function drawBody(ctx, w, h) {
  // 外体：象牙白渐变
  rr(ctx, 0.5, 0.5, w - 1, h - 1, w * 0.16)
  const g = ctx.createLinearGradient(0, 0, 0, h)
  g.addColorStop(0, '#fefdf8')
  g.addColorStop(0.72, '#f6efdb')
  g.addColorStop(1, '#e3d8b8')
  ctx.fillStyle = g
  ctx.fill()
  // 厚度感：底部渐暗 + 顶部高光（裁剪在圆角内）
  ctx.save()
  ctx.clip()
  const gShade = ctx.createLinearGradient(0, h * 0.7, 0, h)
  gShade.addColorStop(0, 'rgba(150, 128, 88, 0)')
  gShade.addColorStop(1, 'rgba(150, 128, 88, 0.38)')
  ctx.fillStyle = gShade
  ctx.fillRect(0, 0, w, h)
  const gSheen = ctx.createLinearGradient(0, 0, 0, h * 0.35)
  gSheen.addColorStop(0, 'rgba(255, 255, 255, 0.85)')
  gSheen.addColorStop(1, 'rgba(255, 255, 255, 0)')
  ctx.fillStyle = gSheen
  ctx.fillRect(0, 0, w, h * 0.35)
  ctx.restore()
  // 内嵌牌面（真实麻将的凹槽面板）
  const inset = Math.max(1.5, w * 0.08)
  rr(ctx, inset, inset, w - inset * 2, h - inset * 2, w * 0.1)
  const gIn = ctx.createLinearGradient(0, 0, 0, h)
  gIn.addColorStop(0, '#fffef9')
  gIn.addColorStop(1, '#faf4e2')
  ctx.fillStyle = gIn
  ctx.fill()
  ctx.lineWidth = 1
  ctx.strokeStyle = 'rgba(140, 120, 80, 0.3)'
  ctx.stroke()
  // 底缘倒角亮线（侧视厚度感）
  ctx.strokeStyle = 'rgba(255, 253, 243, 0.55)'
  ctx.lineWidth = 1
  ctx.beginPath()
  ctx.moveTo(w * 0.16, h - 2)
  ctx.lineTo(w * 0.84, h - 2)
  ctx.stroke()
  // 外框描边
  ctx.strokeStyle = 'rgba(122, 102, 62, 0.6)'
  ctx.lineWidth = 1
  rr(ctx, 0.5, 0.5, w - 1, h - 1, w * 0.16)
  ctx.stroke()
}

function drawBack(ctx, w, h) {
  // 象牙色牌背（雀魂风）：与牌面同材质，中央暗金徽记
  rr(ctx, 0.5, 0.5, w - 1, h - 1, w * 0.16)
  const g = ctx.createLinearGradient(0, 0, 0, h)
  g.addColorStop(0, '#f7f0dd')
  g.addColorStop(0.7, '#eadfc3')
  g.addColorStop(1, '#d7c9a3')
  ctx.fillStyle = g
  ctx.fill()
  ctx.save()
  ctx.clip()
  // 底部渐暗
  const g2 = ctx.createLinearGradient(0, h * 0.65, 0, h)
  g2.addColorStop(0, 'rgba(120, 96, 56, 0)')
  g2.addColorStop(1, 'rgba(120, 96, 56, 0.35)')
  ctx.fillStyle = g2
  ctx.fillRect(0, 0, w, h)
  // 顶部高光
  const g3 = ctx.createLinearGradient(0, 0, 0, h * 0.3)
  g3.addColorStop(0, 'rgba(255, 255, 255, 0.7)')
  g3.addColorStop(1, 'rgba(255, 255, 255, 0)')
  ctx.fillStyle = g3
  ctx.fillRect(0, 0, w, h * 0.3)
  ctx.restore()
  // 中央徽记：暗金圆环 + 菱形
  ctx.strokeStyle = 'rgba(148, 116, 62, 0.55)'
  ctx.lineWidth = 1
  ctx.beginPath()
  ctx.arc(w / 2, h / 2, w * 0.2, 0, Math.PI * 2)
  ctx.stroke()
  ctx.save()
  ctx.translate(w / 2, h / 2)
  ctx.rotate(Math.PI / 4)
  const s = w * 0.13
  ctx.strokeStyle = 'rgba(148, 116, 62, 0.45)'
  ctx.strokeRect(-s / 2, -s / 2, s, s)
  ctx.restore()
  ctx.strokeStyle = 'rgba(122, 102, 62, 0.6)'
  ctx.lineWidth = 1
  rr(ctx, 0.5, 0.5, w - 1, h - 1, w * 0.16)
  ctx.stroke()
}

function text(ctx, str, x, y, size, color) {
  ctx.font = 'bold ' + size + 'px sans-serif'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.save()
  // 柔和落影让笔画有刻印感
  ctx.shadowColor = 'rgba(96, 76, 42, 0.5)'
  ctx.shadowBlur = Math.max(1, size * 0.09)
  ctx.shadowOffsetY = Math.max(0.5, size * 0.045)
  ctx.fillStyle = color
  ctx.fillText(str, x, y)
  ctx.restore()
}

/**
 * 牌面图案。bias 为文字类图案的水平中心（0~1）：
 * 手牌互相重叠时只有左侧露出，把图案中心左移可让露出的部分正好是字符
 * 图案类（筒/条）只左移 70%，避免出血到牌边
 */
function drawFace(ctx, w, h, id, bias) {
  const b = bias === undefined ? 0.5 : bias
  const cx = b * w
  // 图案水平展开度：手牌重叠展示时（bias≠0.5）收紧，单张完整展示时放宽
  const sp = b === 0.5 ? 0.88 : 0.7
  const gx = function (p) { return cx + (p - 0.5) * w * sp }
  const s = suitOf(id)
  const r = rankOf(id)
  if (s === 0) { // 万
    text(ctx, NUM_CHARS[r - 1], cx, h * 0.27, w * 0.45, C_BLUE)
    text(ctx, '萬', cx, h * 0.67, w * 0.4, C_RED)
  } else if (s === 1) { // 筒：同心色环（雀魂风）
    const layout = TONG_LAYOUTS[r]
    // 每种筒独立的点径：保证相邻圆环不粘连（7筒/9筒 点距最密）
    const base = { 1: 0.32, 2: 0.19, 3: 0.15, 4: 0.14, 5: 0.14, 6: 0.14, 7: 0.08, 8: 0.13, 9: 0.095 }[r]
    const cols = TONG_COLORS[r]
    layout.forEach((p, i) => {
      const dx = gx(p[0])
      const dy = p[1] * h
      if (r === 1) {
        drawOnePin(ctx, dx, dy, w * base)
      } else {
        drawRingDot(ctx, dx, dy, w * base, cols[i])
        if (r === 5 && i === 2) drawCross(ctx, dx, dy, w * base) // 五饼中心白十字
      }
    })
  } else if (s === 2) { // 条：全部绿系竹竿（与蓝红筒点区分）
    if (r === 1) {
      drawBird(ctx, w, h, cx)
    } else {
      const layout = TIAO_LAYOUTS[r]
      layout.forEach((p, i) => {
        drawBamboo(ctx, gx(p[0]), p[1] * h, w * 0.16, h * 0.22, i % 2 === 0 ? C_GREEN : C_DARKGREEN)
      })
    }
  } else { // 字
    if (r === 7) { // 白板：蓝色双框
      ctx.strokeStyle = C_DARKBLUE
      ctx.lineWidth = Math.max(1.5, w * 0.055)
      ctx.strokeRect(cx - w * 0.25, h * 0.24, w * 0.48, h * 0.52)
      ctx.lineWidth = Math.max(1, w * 0.035)
      ctx.strokeRect(cx - w * 0.16, h * 0.33, w * 0.3, h * 0.34)
    } else {
      const color = r === 5 ? C_RED : r === 6 ? C_GREEN : C_BLUE
      text(ctx, TRAD_HONOR[r], cx, h * 0.5, w * 0.44, color)
    }
  }
}

/** 饼点：同心色环（外环 + 空隙 + 内环 + 芯 + 高光），落影制造刻印感 */
function drawRingDot(ctx, x, y, r, color) {
  ctx.beginPath()
  ctx.arc(x + r * 0.05, y + r * 0.09, r * 0.92, 0, Math.PI * 2)
  ctx.fillStyle = 'rgba(96, 76, 42, 0.25)'
  ctx.fill()
  // 外环（左上受光渐变）
  const g1 = ctx.createLinearGradient(x - r, y - r, x + r, y + r)
  g1.addColorStop(0, mixHex(color, 0.4))
  g1.addColorStop(1, mixHex(color, -0.22))
  ctx.strokeStyle = g1
  ctx.lineWidth = r * 0.3
  ctx.beginPath()
  ctx.arc(x, y, r * 0.76, 0, Math.PI * 2)
  ctx.stroke()
  // 内环
  ctx.strokeStyle = mixHex(color, 0.08)
  ctx.lineWidth = r * 0.15
  ctx.beginPath()
  ctx.arc(x, y, r * 0.42, 0, Math.PI * 2)
  ctx.stroke()
  // 芯
  ctx.beginPath()
  ctx.arc(x, y, r * 0.12, 0, Math.PI * 2)
  ctx.fillStyle = mixHex(color, -0.1)
  ctx.fill()
  // 釉光点
  ctx.beginPath()
  ctx.arc(x - r * 0.3, y - r * 0.32, r * 0.1, 0, Math.PI * 2)
  ctx.fillStyle = 'rgba(255, 255, 255, 0.7)'
  ctx.fill()
}

/** 一饼：绿色大环 + 蜜桃粉芯盘 + 绿色芯点（资产表特式） */
function drawOnePin(ctx, x, y, r) {
  ctx.beginPath()
  ctx.arc(x + r * 0.04, y + r * 0.08, r * 0.92, 0, Math.PI * 2)
  ctx.fillStyle = 'rgba(96, 76, 42, 0.25)'
  ctx.fill()
  const g1 = ctx.createLinearGradient(x - r, y - r, x + r, y + r)
  g1.addColorStop(0, mixHex(C_GREEN, 0.4))
  g1.addColorStop(1, mixHex(C_GREEN, -0.22))
  ctx.strokeStyle = g1
  ctx.lineWidth = r * 0.2
  ctx.beginPath()
  ctx.arc(x, y, r * 0.8, 0, Math.PI * 2)
  ctx.stroke()
  const g2 = ctx.createRadialGradient(x - r * 0.15, y - r * 0.15, r * 0.1, x, y, r * 0.62)
  g2.addColorStop(0, '#f9cfc0')
  g2.addColorStop(1, '#efa795')
  ctx.beginPath()
  ctx.arc(x, y, r * 0.62, 0, Math.PI * 2)
  ctx.fillStyle = g2
  ctx.fill()
  ctx.beginPath()
  ctx.arc(x, y, r * 0.16, 0, Math.PI * 2)
  ctx.fillStyle = C_GREEN
  ctx.fill()
  ctx.beginPath()
  ctx.arc(x - r * 0.32, y - r * 0.34, r * 0.09, 0, Math.PI * 2)
  ctx.fillStyle = 'rgba(255, 255, 255, 0.75)'
  ctx.fill()
}

/** 五饼中心：色环内加一枚小白十字 */
function drawCross(ctx, x, y, r) {
  ctx.strokeStyle = 'rgba(255, 253, 244, 0.9)'
  ctx.lineWidth = Math.max(1, r * 0.12)
  const a = r * 0.3
  ctx.beginPath()
  ctx.moveTo(x - a, y)
  ctx.lineTo(x + a, y)
  ctx.moveTo(x, y - a)
  ctx.lineTo(x, y + a)
  ctx.stroke()
}

/** 竹竿：细长渐变竹身（竖条形，与圆点筒牌区分）+ 两道节环 */
function drawBamboo(ctx, x, y, bw, bh, color) {
  rr(ctx, x - bw / 2, y - bh / 2, bw, bh, bw * 0.48)
  const g = ctx.createLinearGradient(x - bw / 2, 0, x + bw / 2, 0)
  g.addColorStop(0, mixHex(color, 0.38))
  g.addColorStop(0.55, color)
  g.addColorStop(1, mixHex(color, -0.2))
  ctx.fillStyle = g
  ctx.fill()
  ctx.lineWidth = 1
  ctx.strokeStyle = 'rgba(20, 45, 25, 0.35)'
  ctx.stroke()
  ctx.fillStyle = 'rgba(255, 255, 255, 0.5)'
  const nh = Math.max(1, bh * 0.08)
  ctx.fillRect(x - bw / 2 + 1, y - bh * 0.17, bw - 2, nh)
  ctx.fillRect(x - bw / 2 + 1, y + bh * 0.09, bw - 2, nh)
}

/** 一条：简笔小鸟（cx 为图案中心 x） */
function drawBird(ctx, w, h, cx) {
  ctx.strokeStyle = C_GREEN
  ctx.lineWidth = Math.max(1.5, w * 0.05)
  for (let i = -1; i <= 1; i++) {
    ctx.beginPath()
    ctx.moveTo(cx, h * 0.52)
    ctx.lineTo(cx + i * w * 0.14, h * 0.2)
    ctx.stroke()
  }
  ctx.save()
  ctx.translate(cx, h * 0.6)
  ctx.scale(1, 0.62)
  ctx.beginPath()
  ctx.arc(0, 0, w * 0.24, 0, Math.PI * 2)
  ctx.fillStyle = C_GREEN
  ctx.fill()
  ctx.restore()
  ctx.beginPath()
  ctx.arc(cx, h * 0.36, w * 0.13, 0, Math.PI * 2)
  ctx.fillStyle = C_RED
  ctx.fill()
  ctx.beginPath()
  ctx.arc(cx + w * 0.04, h * 0.34, w * 0.035, 0, Math.PI * 2)
  ctx.fillStyle = '#fff'
  ctx.fill()
  ctx.beginPath()
  ctx.arc(cx + w * 0.05, h * 0.34, w * 0.018, 0, Math.PI * 2)
  ctx.fillStyle = '#222'
  ctx.fill()
  ctx.beginPath()
  ctx.moveTo(cx + w * 0.12, h * 0.36)
  ctx.lineTo(cx + w * 0.22, h * 0.39)
  ctx.lineTo(cx + w * 0.12, h * 0.42)
  ctx.closePath()
  ctx.fillStyle = '#e8a33d'
  ctx.fill()
  ctx.beginPath()
  ctx.arc(cx - w * 0.06, h * 0.6, w * 0.12, -0.6, 2.2)
  ctx.strokeStyle = C_DARKGREEN
  ctx.lineWidth = Math.max(1.5, w * 0.04)
  ctx.stroke()
}

/**
 * 画一张牌
 * @param {Object} opts {back, highlight, alpha, rotate, artBias}
 *   artBias: 仅程序化兜底路径生效（贴图模式牌面居中，忽略该参数）
 */
function drawTile(ctx, id, x, y, w, h, opts) {
  const o = opts || {}
  const cw = Math.round(w)
  const ch = Math.round(h)
  if (cw < 4 || ch < 4) return
  const bias = o.artBias === undefined ? 0.5 : o.artBias
  let b = null
  try {
    b = getBucket(cw, ch, bias)
  } catch (e) {
    b = null
  }
  const kind = o.back ? KIND_BACK : countIndex(id)
  if (b) {
    ensureTile(b, kind, bias)
    const sx = (kind % b.cols) * b.cellW * dpr
    const sy = Math.floor(kind / b.cols) * b.cellH * dpr
    ctx.save()
    if (o.alpha !== undefined) ctx.globalAlpha = o.alpha
    if (o.rotate) {
      ctx.translate(x + w / 2, y + h / 2)
      ctx.rotate(o.rotate)
      ctx.drawImage(b.canvas, sx, sy, b.cellW * dpr, b.cellH * dpr, -w / 2, -h / 2, w, h)
    } else {
      ctx.drawImage(b.canvas, sx, sy, b.cellW * dpr, b.cellH * dpr, x, y, w, h)
    }
    if (o.highlight) {
      // 内衬一层淡金让整张牌亮起来：细描边糊在牌框里不显眼
      rr(ctx, x + 1, y + 1, w - 2, h - 2, w * 0.14)
      ctx.fillStyle = 'rgba(255, 214, 92, 0.18)'
      ctx.fill()
      ctx.shadowColor = 'rgba(255, 211, 77, 0.95)'
      ctx.shadowBlur = 10
      ctx.strokeStyle = COLOR_HL
      ctx.lineWidth = 2.5
      ctx.stroke()
    }
    ctx.restore()
  } else {
    // 离屏画布不可用时退化为直接绘制
    ctx.save()
    ctx.translate(x, y)
    if (o.alpha !== undefined) ctx.globalAlpha = o.alpha
    if (o.back) drawBack(ctx, cw, ch)
    else {
      drawBody(ctx, cw, ch)
      drawFace(ctx, cw, ch, id)
    }
    if (o.highlight) {
      rr(ctx, 1, 1, cw - 2, ch - 2, cw * 0.14)
      ctx.strokeStyle = COLOR_HL
      ctx.lineWidth = 2.5
      ctx.stroke()
    }
    ctx.restore()
  }
}

module.exports = {
  setPixelRatio: setPixelRatio,
  drawTile: drawTile,
}
