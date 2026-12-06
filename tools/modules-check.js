/**
 * 模块加载冒烟测试：node tools/modules-check.js
 * 注入最小 wx 桩后逐个 require 全部模块，验证模块图完整可加载
 */

function stubCanvas() {
  return { width: 0, height: 0, getContext: () => stubCtx }
}
const stubCtx = new Proxy(function () {}, {
  get: (t, p) => {
    if (p === Symbol.toPrimitive) return () => 0
    return stubCtx
  },
  apply: () => stubCtx,
  set: () => true,
})

global.wx = {
  createCanvas: stubCanvas,
  getSystemInfoSync: () => ({ screenWidth: 375, screenHeight: 667, pixelRatio: 2 }),
  onTouchStart: () => {},
  onTouchMove: () => {},
  onTouchEnd: () => {},
  onTouchCancel: () => {},
  onShow: () => {},
  getLaunchOptionsSync: () => ({ query: {} }),
  showShareMenu: () => {},
  onShareAppMessage: () => {},
  getUserInfo: () => {},
  cloud: undefined,
}

require('../js/config.js')
require('../js/mahjong/core.js')
require('../js/mahjong/bot.js')
require('../js/mahjong/engine.js')
require('../js/render/tiles.js')
require('../js/ui/widget.js')
require('../js/net/local.js')
require('../js/net/cloud.js')
require('../js/scenes/menu.js')
require('../js/scenes/room.js')
require('../js/scenes/game.js')
require('../js/main.js')

// 验证循环场景引用已修复：三个场景模块都应导出为函数
const menu = require('../js/scenes/menu.js')
const room = require('../js/scenes/room.js')
const game = require('../js/scenes/game.js')
if (typeof menu !== 'function') throw new Error('menu.js 导出异常')
if (typeof room !== 'function') throw new Error('room.js 导出异常')
if (typeof game !== 'function') throw new Error('game.js 导出异常')

console.log('模块加载冒烟测试通过 ✓（13 个模块全部可加载，场景导出完整）')
