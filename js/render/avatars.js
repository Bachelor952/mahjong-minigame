/**
 * 微信真实头像（开放数据域）桥接：
 * openDataContext/ 子域把房间成员头像按座位画到共享画布（4 槽位 × 96px），
 * 主域在名牌上按槽位 drawImage 取用。环境不支持（Node 测试/无开放数据域）时全部退化。
 */

var CELL = 96
var opd = null

function context() {
  if (opd === null) {
    try {
      opd = (typeof wx !== 'undefined' && wx.getOpenDataContext) ? wx.getOpenDataContext() : false
    } catch (e) {
      opd = false
    }
  }
  return opd || null
}

/** 座位 openid 变化时通知子域；openids[seat] = 真人 openid 或 ''（空位/机器人） */
function updateSeats(openids, selfSeat) {
  var o = context()
  if (!o || !openids) return
  try { o.postMessage({ type: 'avatars', openids: openids, selfSeat: selfSeat || 0 }) } catch (e) {}
}

/** 把座位 seat 的头像画到 (x, y, d, d)；返回 false 表示不可用（调用方画占位/名字） */
function drawSeatAvatar(ctx, seat, x, y, d) {
  var o = context()
  if (!o || !o.canvas || seat < 0 || seat > 3) return false
  try {
    ctx.drawImage(o.canvas, seat * CELL, 0, CELL, CELL, x, y, d, d)
    return true
  } catch (e) {
    return false
  }
}

module.exports = {
  CELL: CELL,
  updateSeats: updateSeats,
  drawSeatAvatar: drawSeatAvatar,
}
