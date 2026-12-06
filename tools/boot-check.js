/**
 * 启动冒烟测试：node tools/boot-check.js
 * 用完整 wx 桩真实执行 new Main() + 跑 10 帧 + 触摸事件，复现开发者工具启动路径
 */

function makeUniversal() {
  const u = new Proxy(function () {}, {
    get: (t, p) => {
      if (p === Symbol.toPrimitive) return () => 0
      if (p === 'then') return undefined // 不能是 thenable
      return u
    },
    apply: () => u,
    set: () => true,
  })
  return u
}

const ctxStub = makeUniversal()
let rafCallbacks = []

function makeCanvas(name) {
  return {
    name: name,
    width: 0,
    height: 0,
    getContext: () => ctxStub,
    createImage: () => ({ set src(v) {}, set onload(f) {}, set onerror(f) {} }),
    requestAnimationFrame: (cb) => {
      rafCallbacks.push(cb)
      return rafCallbacks.length
    },
  }
}

let toastLog = []
let modalLog = []
// seenHelp 预置为已看过：否则首次进菜单会自动弹玩法说明，把测试的第一次点击吞掉
const kvStore = { seenHelp: '1' }

global.wx = {
  createCanvas: () => makeCanvas('main'),
  getSystemInfoSync: () => ({ screenWidth: 800, screenHeight: 375, pixelRatio: 2 }),
  getStorageSync: (k) => (k in kvStore ? kvStore[k] : ''),
  setStorageSync: (k, v) => { kvStore[k] = v },
  getNetworkType: (o) => { o && o.success && o.success({ networkType: 'wifi' }) },
  onNetworkStatusChange: () => {},
  onTouchStart: (f) => { global.wx.__touchStart = f },
  onTouchMove: (f) => { global.wx.__touchMove = f },
  onTouchEnd: (f) => { global.wx.__touchEnd = f },
  onTouchCancel: () => {},
  onShow: (f) => { global.wx.__onShow = f },
  getLaunchOptionsSync: () => ({ query: {} }),
  showShareMenu: () => {},
  onShareAppMessage: (f) => { global.wx.__share = f },
  getUserInfo: (o) => { o && o.fail && o.fail({}) },
  vibrateShort: () => {},
  showToast: (o) => { toastLog.push(o.title) },
  showModal: (o) => { modalLog.push(o) },
  setClipboardData: () => {},
  shareAppMessage: () => {},
  getImageInfo: (o) => { o && o.fail && o.fail({}) },
  // cloud 故意不定义：菜单阶段不应调用
}

process.on('unhandledRejection', (e) => {
  console.error('未处理的 Promise 拒绝:', e && (e.stack || e.message || e))
  process.exit(1)
})

const Main = require('../js/main.js')
console.log('模块加载 OK，开始构造 Main…')
const main = new Main()
console.log('Main 构造 OK，场景 =', main.scene && main.scene.constructor.name)

// 跑 10 帧
for (let i = 0; i < 10; i++) {
  const cbs = rafCallbacks
  rafCallbacks = []
  cbs.forEach((cb) => cb(Date.now() + i * 16))
}
console.log('渲染 10 帧 OK（菜单场景）')

// 模拟点击「玩法说明」再关闭
if (!global.wx.__touchEnd) throw new Error('触摸事件未注册')
function tap(x, y) {
  global.wx.__touchStart({ touches: [{ clientX: x, clientY: y }] })
  global.wx.__touchEnd({ changedTouches: [{ clientX: x, clientY: y }] })
}
const menu = main.scene
const helpBtn = menu.buttons[3]
tap(helpBtn.x + 10, helpBtn.y + 10)
console.log('打开玩法说明 OK')
tap(10, 10)
console.log('关闭玩法说明 OK')

// 模拟点击「单机练习」：整个对局启动 + 渲染若干帧
const localBtn = menu.buttons[0]
tap(localBtn.x + 10, localBtn.y + 10)
setTimeout(() => {
  console.log('单机模式启动后场景 =', main.scene && main.scene.constructor.name)
  if (main.scene.constructor.name !== 'GameScene') {
    throw new Error('点击单机练习后未进入 GameScene')
  }
  for (let i = 0; i < 30; i++) {
    const cbs = rafCallbacks
    rafCallbacks = []
    cbs.forEach((cb) => cb(Date.now() + i * 16))
  }
  console.log('牌桌渲染 30 帧 OK')

  // 布局指标：手牌可见宽度、不出屏
  const L = main.scene.layout()
  const zones = main.scene.handZones
  if (zones.length >= 2) {
    const step = zones[1].x - zones[0].x
    console.log('手牌: 牌宽 ' + L.tileW + 'px 高 ' + L.tileH + 'px 步进 ' + step.toFixed(1) + 'px 可见约 ' + Math.min(step + 2, L.tileW) + 'px')
    if (step < 22) throw new Error('手牌可见宽度不足: ' + step)
  }
  for (const z of zones) {
    if (z.x < 0 || z.x + z.w > L.W) throw new Error('手牌出屏: ' + JSON.stringify(z))
  }
  console.log('布局指标 OK（' + zones.length + ' 张手牌均在屏内）')

  // 命中区准确性：点每张牌露出区域的左侧（最易误触邻张的位置），必须选中该牌本身
  for (let k = 0; k < zones.length; k++) {
    const z = zones[k]
    tap(z.x + Math.min(8, z.w / 2), z.y + 30)
    if (main.scene.selectedId !== z.id) {
      throw new Error('命中区错位：点第 ' + k + ' 张的露出区，选中了 selectedId=' + main.scene.selectedId + '，期望 ' + z.id)
    }
    main.scene.selectedId = -1
  }
  console.log('命中区准确性 OK（' + zones.length + ' 张全部点对）')

  // 拖拽排序：把第一张牌拖到最右，验证自定义排序生效
  {
    const z0 = zones[0]
    const zLast = zones[zones.length - 1]
    const before = main.scene.currentDisplay().slice()
    global.wx.__touchStart({ touches: [{ clientX: z0.x + 10, clientY: z0.y + 30 }] })
    global.wx.__touchMove({ touches: [{ clientX: zLast.x + zLast.w - 4, clientY: zLast.y + 30 }] })
    global.wx.__touchEnd({ changedTouches: [{ clientX: zLast.x + zLast.w - 4, clientY: zLast.y + 30 }] })
    if (main.scene.myOrder === null) throw new Error('拖拽后未建立自定义排序')
    const after = main.scene.currentDisplay()
    if (after[after.length - 1] !== before[0]) {
      throw new Error('拖拽排序未生效: ' + JSON.stringify(after))
    }
    console.log('拖拽排序 OK（第一张移到最后）')
  }

  // 模拟点击自己的第一张手牌：选中 → 放大镜出现 → 点放大镜出牌
  const scene = main.scene
  if (scene.handZones.length > 0) {
    const z = scene.handZones[0]
    tap(z.x + Math.min(8, z.w / 2), z.y + 30)
    console.log('选中手牌 OK, selectedId =', scene.selectedId)
    const mr = scene.magnifierRect()
    if (!mr) throw new Error('选中后放大镜未出现')
    console.log('放大镜 OK: ' + mr.w + 'x' + mr.h + ' @ (' + mr.x + ',' + mr.y + ')')
    for (let i = 0; i < 5; i++) {
      const cbs = rafCallbacks
      rafCallbacks = []
      cbs.forEach((cb) => cb(Date.now() + i * 16))
    }
    // 越过 280ms 防误触窗口，点放大镜出牌
    scene.selectTime = Date.now() - 400
    tap(mr.x + mr.w / 2, mr.y + mr.h / 2)
    if (scene.selectedId === z.id) throw new Error('点放大镜未触发出牌')
    console.log('点放大镜打出一张牌 OK（乐观隐藏，optimistic =', JSON.stringify(scene.optimistic), '）')
  }
  // 跑一段时间，让机器人行动、结算面板出现
  for (let i = 0; i < 200; i++) {
    const cbs = rafCallbacks
    rafCallbacks = []
    cbs.forEach((cb) => cb(Date.now() + i * 50))
  }
  console.log('对局推进 200 帧 OK，phase =', scene.room.state.phase)
  if (scene.room.state.phase === 'over') {
    console.log('本局已结束（结果 =', JSON.stringify(scene.room.state.result && scene.room.state.result.draw ? '流局' : '胡牌'), '）')
  }
  if (toastLog.length) console.log('toast:', toastLog.join(' | '))
  console.log('启动冒烟测试通过 ✓')
  process.exit(0)
}, 100)
