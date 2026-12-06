/**
 * 麻将联机云函数
 * 动作：
 *   createRoom {player}              创建房间
 *   joinRoom   {code, player, via}   加入房间（via: 'card'=点卡片 / 'manual'=主动输房间号，被踢者仅后者放行）
 *   addBot     {code}                房主添加 AI（空位）
 *   removeBot  {code, seat}          房主移除 AI
 *   kick       {code, seat}          房主移出玩家/AI（对局中座位置空并暂停，被踢者拉黑）
 *   start      {code}                房主开始对局
 *   next       {code}                房主开始下一局（最多 MAX_HANDS 局）
 *   resume     {code}                房主恢复暂停的对局（需人已满）
 *   dissolve   {code}                解散房间（终局倒计时到点后客户端调用，幂等；二次调用删文档）
 *   leave      {code}                离开房间（对局中座位置空并暂停等待补位）
 *   gameAction {code, type, tile}    对局操作：discard/liang/peng/gang/pass/zimo/angang/bugang/tick（只能自摸胡）
 *
 * 数据库：集合 rooms，文档 _id = 房间号，客户端 watch 该文档获取实时状态
 */

const cloud = require('wx-server-sdk')
const engine = require('./engine.js')

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })
const db = cloud.database()

let collectionReady = false
async function ensureCollection() {
  if (collectionReady) return
  try {
    await db.createCollection('rooms')
  } catch (e) {
    // 已存在则忽略
  }
  collectionReady = true
}

function fail(e) {
  return { ok: false, error: e && e.message ? e.message : String(e) }
}

function code0(event) {
  return String(event.code || '').trim().toUpperCase()
}

function cleanPlayer(player, openid) {
  const p = player || {}
  return {
    openid: openid,
    nickname: String(p.nickname || '玩家').slice(0, 12),
    avatar: String(p.avatar || '').slice(0, 300),
    isBot: false,
  }
}

function checkOwner(room, openid) {
  const owner = room.seats[room.ownerSeat]
  if (!owner || owner.isBot || owner.openid !== openid) {
    throw engine.GameError('只有房主可以执行该操作')
  }
}

/** doc.set/update 的 data 不允许携带 _id（否则 -501007 invalid parameters），写回前剥掉 */
function stripId(data) {
  const payload = Object.assign({}, data)
  delete payload._id
  return payload
}

/**
 * 事务包装：读取房间 → fn 原地修改 → 写回。
 * 冲突时重试；事务不可用时退化为直接读写。
 */
async function withRoom(code, fn) {
  const runTx = async () => {
    return db.runTransaction(async transaction => {
      const doc = await transaction.collection('rooms').doc(code).get()
      const data = doc && (doc.data || doc)
      if (!data || !data.seats) throw engine.GameError('房间不存在')
      const result = fn(data)
      await transaction.collection('rooms').doc(code).set({ data: stripId(data) })
      return result
    })
  }
  let lastErr = null
  for (let i = 0; i < 3; i++) {
    try {
      return await runTx()
    } catch (e) {
      if (e && e.isGameError) throw e
      lastErr = e
    }
  }
  // 退化路径：无事务读改写
  const res = await db.collection('rooms').doc(code).get()
  if (!res.data) throw engine.GameError('房间不存在')
  const room = res.data
  const result = fn(room)
  await db.collection('rooms').doc(code).set({ data: stripId(room) })
  return result
}

async function createRoom(event, openid) {
  const player = cleanPlayer(event.player, openid)
  const now = Date.now()
  let lastErr = null
  for (let attempt = 0; attempt < 5; attempt++) {
    const code = engine.genRoomCode()
    const room = engine.createRoom(player, { now: now })
    room.code = code
    try {
      await db.collection('rooms').add({ data: Object.assign({ _id: code }, room) })
      return { ok: true, code: code, openid: openid, room: room }
    } catch (e) {
      lastErr = e // 房间号冲突则重试
    }
  }
  throw engine.GameError('创建房间失败，请重试（' + (lastErr && lastErr.message ? lastErr.message.slice(0, 30) : '未知错误') + '）')
}

async function joinRoom(event, openid) {
  const code = String(event.code || '').trim().toUpperCase()
  if (!/^[A-Z2-9]{4}$/.test(code)) throw engine.GameError('房间号格式不正确')
  const player = cleanPlayer(event.player, openid)
  await withRoom(code, room => {
    // via: 'card'=点分享卡片（被踢者被挡）；'manual'=主动输房间号（被踢者放行，误踢救济）
    engine.joinRoom(room, player, event.via === 'manual' ? 'manual' : 'card')
    return { seat: engine.seatOfOpenid(room, openid) }
  })
  const res = await db.collection('rooms').doc(code).get()
  return { ok: true, code: code, openid: openid, room: res.data }
}

async function roomOp(event, openid, fn) {
  const code = String(event.code || '').trim().toUpperCase()
  const r = await withRoom(code, room => {
    const seat = engine.seatOfOpenid(room, openid)
    if (seat < 0) throw engine.GameError('你不在房间里')
    return fn(room, seat)
  })
  const res = await db.collection('rooms').doc(code).get()
  return Object.assign({ ok: true, code: code, openid: openid, room: res.data }, r || {})
}

async function gameAction(event, openid) {
  const code = String(event.code || '').trim().toUpperCase()
  const type = String(event.type || '')
  const now = Date.now()
  await withRoom(code, room => {
    const seat = engine.seatOfOpenid(room, openid)
    if (seat < 0) throw engine.GameError('你不在房间里')
    try {
      engine.applyAction(room, seat, { type: type, tile: event.tile, option: event.option }, { now: now, rand: Math.random })
    } catch (e) {
      if (type === 'tick') return // 过期的 tick 直接忽略
      throw e
    }
  })
  const res = await db.collection('rooms').doc(code).get()
  return { ok: true, code: code, openid: openid, room: res.data }
}

exports.main = async (event) => {
  try {
    await ensureCollection()
    const { OPENID } = cloud.getWXContext()
    switch (event.action) {
      case 'createRoom':
        return await createRoom(event, OPENID)
      case 'joinRoom':
        return await joinRoom(event, OPENID)
      case 'addBot':
        return await roomOp(event, OPENID, (room) => engine.addBotSeat(room))
      case 'removeBot':
        return await roomOp(event, OPENID, (room) => engine.removeBotSeat(room, event.seat))
      case 'kick':
        return await roomOp(event, OPENID, (room) => {
          if (typeof event.seat !== 'number' || event.seat < 0 || event.seat > 3 || event.seat % 1 !== 0) {
            throw engine.GameError('座位号不正确')
          }
          engine.kickSeat(room, event.seat, OPENID)
        })
      case 'start':
        return await roomOp(event, OPENID, (room) => engine.startGame(room, { now: Date.now(), rand: Math.random }))
      case 'next':
        return await roomOp(event, OPENID, (room) => engine.startGame(room, { now: Date.now(), rand: Math.random }))
      case 'resume':
        return await roomOp(event, OPENID, (room, seat) => {
          if (room.ownerSeat !== seat) throw engine.GameError('只有房主可以继续游戏')
          engine.resumeRoom(room, { now: Date.now() })
        })
      case 'dissolve':
        // 终局倒计时到点后各客户端都会调用：首次打标记，之后物理删除；文档已不存在视为成功
        try {
          const d = await withRoom(code0(event), room => engine.dissolveRoom(room))
          if (d && d.remove) await db.collection('rooms').doc(code0(event)).remove()
        } catch (e) {
          if (!/房间不存在/.test(e && e.message || '')) throw e
        }
        return { ok: true, code: code0(event), openid: OPENID }
      case 'leave':
        return await roomOp(event, OPENID, (room, seat) => engine.leaveRoom(room, seat))
      case 'gameAction':
        return await gameAction(event, OPENID)
      default:
        return fail('未知操作: ' + event.action)
    }
  } catch (e) {
    return fail(e)
  }
}
