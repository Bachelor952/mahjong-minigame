/**
 * 开放数据域（隔离环境，不能 require 主域模块）：读取微信好友关系数据，
 * 把房间成员的真实头像画到共享画布。
 * 协议：主域 js/render/avatars.js 发 {type:'avatars', openids:[座位0..3], selfSeat}；
 * 本域把 openids[i] 对应头像画到共享画布槽位 i（96×96），主域按槽位裁剪上屏。
 * 平台限制：只能解析与当前用户互为微信好友的 openid，其余槽位留空（主域画灰色占位圈）。
 */

var CELL = 96
var sharedCanvas = wx.getSharedCanvas()
var ctx = sharedCanvas.getContext('2d')
sharedCanvas.width = CELL * 4
sharedCanvas.height = CELL

var lastKey = '' // 去重：座位没变不重复请求
var slots = {}   // openid -> 槽位（座位序号）
var imgs = {}    // openid -> 已加载的 Image
var loading = {} // openid -> true

wx.onMessage(function (msg) {
  if (!msg || msg.type !== 'avatars' || !msg.openids) return
  var key = msg.openids.join('|') + '#' + (msg.selfSeat || 0)
  if (key === lastKey) return
  lastKey = key
  render(msg.openids, msg.selfSeat || 0)
})

function render(openids, selfSeat) {
  ctx.clearRect(0, 0, sharedCanvas.width, sharedCanvas.height)
  slots = {}
  var uniq = []
  for (var s = 0; s < openids.length && s < 4; s++) {
    var oid = openids[s]
    if (!oid) continue
    slots[oid] = s
    if (imgs[oid]) drawSlot(s, imgs[oid])
    else if (uniq.indexOf(oid) < 0) uniq.push(oid)
  }
  if (!uniq.length) return
  wx.getUserInfo({
    openIdList: ['self-openid'].concat(uniq), // 'self-openid' 是固定写法：额外请求自己的信息
    lang: 'zh_CN',
    success: function (res) {
      var list = res && res.data ? res.data : []
      for (var u = 0; u < list.length; u++) {
        var entry = list[u]
        if (!entry || !entry.avatarUrl) continue
        var oid = entry.openid || '#self' // 未带 openid 的条目视为自己
        var slot = oid === '#self' ? selfSeat : slots[oid]
        if (slot === undefined) continue
        var cacheKey = oid === '#self' ? '#self@' + selfSeat : oid
        if (imgs[cacheKey]) { drawSlot(slot, imgs[cacheKey]); continue }
        load(cacheKey, entry.avatarUrl, slot)
      }
    },
    fail: function () {},
  })
}

function load(cacheKey, url, slot) {
  if (loading[cacheKey]) return
  loading[cacheKey] = true
  try {
    var img = wx.createImage()
    img.onload = function () {
      imgs[cacheKey] = img
      delete loading[cacheKey]
      drawSlot(slot, img)
    }
    img.onerror = function () { delete loading[cacheKey] }
    img.src = url
  } catch (e) {
    delete loading[cacheKey]
  }
}

/** 头像按圆形裁剪画进槽位（主域取用时同样有圆圈描边） */
function drawSlot(slot, img) {
  if (slot < 0 || slot > 3) return
  var x = slot * CELL
  ctx.clearRect(x, 0, CELL, CELL)
  ctx.save()
  ctx.beginPath()
  ctx.arc(x + CELL / 2, CELL / 2, CELL / 2 - 2, 0, Math.PI * 2)
  ctx.clip()
  ctx.drawImage(img, x, 0, CELL, CELL)
  ctx.restore()
}
