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
 *
 * 定时触发器：见 config.json（每 5 分钟）。对局推进原本只靠活客户端发 tick，四人全退到后台时会卡住，
 * 由触发器每分钟兜底推进 + 清理僵尸房间文档。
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

const CODE_RE = /^[A-Z2-9]{6}$/

function code0(event) {
  const code = code0(event)
  if (!CODE_RE.test(code)) throw engine.GameError('房间号格式不正确')
  return code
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
  // 退化路径：无事务读改写（前因记在报错里，方便对云函数日志）
  const res = await db.collection('rooms').doc(code).get().catch(e => {
    throw engine.GameError('房间不存在' + (lastErr ? '（事务重试 3 次未成功：' + String((lastErr && (lastErr.errMsg || lastErr.message)) || lastErr).slice(0, 60) + '）' : ''))
  })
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
  const code = code0(event)
  const player = cleanPlayer(event.player, openid)
  await withRoom(code, room => {
    // via: 'card'=点分享卡片（被踢者被挡）；'manual'=主动输房间号（被踢者放行，误踢救济）
    engine.joinRoom(room, player, event.via === 'manual' ? 'manual' : 'card')
    return { seat: engine.seatOfOpenid(room, openid) }
  })
  const res = await db.collection('rooms').doc(code).get()
  return { ok: true, code: code, openid: openid, room: res.data }
}

async function roomOp(event, openid, fn, requireOwner) {
  const code = code0(event)
  const r = await withRoom(code, room => {
    const seat = engine.seatOfOpenid(room, openid)
    if (seat < 0) throw engine.GameError('你不在房间里')
    // 界面已经把这些按钮对非房主置灰，这里补齐服务端校验（客户端可以被改）
    if (requireOwner) checkOwner(room, openid)
    return fn(room, seat)
  })
  const res = await db.collection('rooms').doc(code).get()
  return Object.assign({ ok: true, code: code, openid: openid, room: res.data }, r || {})
}

async function gameAction(event, openid) {
  const code = code0(event)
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

/**
 * 定时触发器兜底扫描。
 * 机器人行动与超时托管原本由「任意在线客户端每 0.5s 发一次 tick」驱动（见 README 联机架构），
 * 四个人都切到后台/关了游戏时没人发 tick，这一局就冻在库里。这里每 5 分钟补一次——
 * 只要还有任何人回到游戏，客户端 tick 立刻就会恢复推进，所以触发器只是兜底，顺带清库。
 * 顺手删掉已解散和长期无更新的房间文档——rooms 集合只放活跃房间，否则历史文档会一直吃读次数。
 */
async function sweep(now) {
  const STALE_MS = 24 * 3600 * 1000 // 一天没动静的房间视为已死
  const res = await db.collection('rooms')
    .field({
      code: true, updatedAt: true, dissolveAt: true, dissolved: true, suspended: true,
      seats: true, 'state.phase': true, 'state.turn': true, 'state.turnDeadline': true, 'state.claim': true,
    })
    .limit(100)
    .get()
  const rooms = res.data || []
  let purged = 0
  let advanced = 0
  for (const room of rooms) {
    const code = room && room.code
    if (!code || !room.seats) continue
    try {
      if (room.dissolved || (room.updatedAt && now - room.updatedAt > STALE_MS)) {
        await db.collection('rooms').doc(code).remove()
        purged++
        continue
      }
      if (room.suspended || !room.state) continue
      if (room.state.phase === 'over') {
        // 终局榜展示到点：正常由在线客户端调 dissolve，这里给再没人上线的房间兜底
        if (room.dissolveAt && now >= room.dissolveAt) {
          const d = await withRoom(code, r => engine.dissolveRoom(r))
          if (d && d.remove) await db.collection('rooms').doc(code).remove()
          advanced++
        }
        continue
      }
      if (engine.needsTick(room, now)) {
        await withRoom(code, r => engine.applyAction(r, -1, { type: 'tick' }, { now: now, rand: Math.random }))
        advanced++
      }
    } catch (e) {
      // 单个房间出错不影响其他房间
    }
  }
  return { ok: true, scanned: rooms.length, advanced: advanced, purged: purged }
}

exports.main = async (event) => {
  try {
    await ensureCollection()
    // 定时触发器调用：无 action，按 OPENID 也没意义
    if (event && (event.Type === 'Timer' || event.TriggerName)) return await sweep(Date.now())
    const { OPENID } = cloud.getWXContext()
    switch (event.action) {
      case 'createRoom':
        return await createRoom(event, OPENID)
      case 'joinRoom':
        return await joinRoom(event, OPENID)
      case 'addBot':
        return await roomOp(event, OPENID, (room) => engine.addBotSeat(room), true)
      case 'removeBot':
        return await roomOp(event, OPENID, (room) => engine.removeBotSeat(room, event.seat), true)
      case 'kick':
        return await roomOp(event, OPENID, (room) => {
          if (typeof event.seat !== 'number' || event.seat < 0 || event.seat > 3 || event.seat % 1 !== 0) {
            throw engine.GameError('座位号不正确')
          }
          engine.kickSeat(room, event.seat, OPENID)
        })
      case 'start':
        return await roomOp(event, OPENID, (room) => engine.startGame(room, { now: Date.now(), rand: Math.random }), true)
      case 'next':
        return await roomOp(event, OPENID, (room) => engine.startGame(room, { now: Date.now(), rand: Math.random }), true)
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
