/**
 * 渲染冒烟测试：node tools/render-check.js
 * 用桩 canvas/ctx 把所有牌面 + 背面在多种尺寸下各画一遍，捕捉绘制代码的运行时错误
 */

// 先注入 wx 全局（tiles.js 依赖 wx.createCanvas）
const universal = new Proxy(function () {}, {
  get: (t, p) => {
    if (p === Symbol.toPrimitive) return () => 0
    return universal
  },
  apply: () => universal,
  set: () => true,
})

global.wx = {
  createCanvas: () => ({ width: 0, height: 0, getContext: () => universal }),
}

const tiles = require('../js/render/tiles.js')
const core = require('../js/mahjong/core.js')

tiles.setPixelRatio(2)

const ctx = universal
let count = 0
const sizes = [[44, 62], [26, 36], [20, 28], [30, 42]]
for (const [w, h] of sizes) {
  for (let id = 0; id < 136; id++) {
    tiles.drawTile(ctx, id, 0, 0, w, h)
    count++
  }
  tiles.drawTile(ctx, 0, 0, w, h, { back: true })
  tiles.drawTile(ctx, 0, 0, w, h, { back: true, rotate: Math.PI / 2 })
  tiles.drawTile(ctx, 0, 0, w, h, { highlight: true, alpha: 0.5 })
  count += 3
}
// 缓存命中路径再走一遍
for (let id = 0; id < 136; id++) tiles.drawTile(ctx, id, 0, 0, 44, 62)

// 退化路径：让 wx.createCanvas 抛错，验证直接绘制分支
global.wx.createCanvas = () => { throw new Error('no offscreen') }
tiles.setPixelRatio(3) // 清缓存
for (let id = 0; id < 136; id++) tiles.drawTile(ctx, id, 0, 0, 30, 42)
tiles.drawTile(ctx, 0, 0, 30, 42, { back: true })

console.log('渲染冒烟测试通过 ✓（' + count + ' 次绘制 + 退化路径）')
console.log('样例牌名:', [0, 40, 80, 108, 113, 116, 135].map(core.tileName).join(' / '))
