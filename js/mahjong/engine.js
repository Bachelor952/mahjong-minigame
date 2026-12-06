/**
 * 麻将对局引擎：房间管理与对局状态机
 * 纯 JS，无 wx 依赖。客户端单机模式与云函数共用
 *（cloudfunctions/mj/engine.js 有一份同步副本，改动后需两处同步）
 *
 * 牌 id 直接存在 hands 中：摸牌即入手，drawnTile 只是"刚摸到"的标记
 *
 * 房间结构（存储/快照格式）：
 * {
 *   code: 'K7M2QD',          // 房间号（本地模式为 null）
 *   ownerSeat: 0,            // 房主座位
 *   seats: [player|null x4], // player: {openid, nickname, avatar, isBot}
 *   gamesPlayed: 0,
 *   scores: [x4],            // 跨局累计总分（跟座位走，补位者继承该座位分数）
 *   suspended: false,        // 对局暂停：有人离开，等待补位（满员后由房主手动恢复）
 *   finished: false,         // 已打满 MAX_HANDS 局，展示总分榜后自动解散
 *   dissolveAt: 时间戳,      // finished 后的解散时刻（客户端各自倒计时后调 dissolve）
 *   dissolved: false,        // 房间已解散（墓碑；再次 dissolve 时物理删除文档）
 *   rejoinMap: {openid: seat}, // 离开者 → 原座位（回来优先坐回，接续累计分）
 *   state: null | GameState,
 *   updatedAt: 时间戳,
 * }
 *
 * GameState:
 * {
 *   phase: 'discard'|'claim'|'over',
 *   turn, dealer,
 *   drawnTile,            // 刚摸到的牌（已在手里）
 *   hands: [[id]x4], melds, discards,
 *   wall: [id],
 *   lastDiscard: {seat, tile}|null,
 *   claim: {tile, from, eligible:[{seat,acts}], passed:[], botPeng:[], deadline}|null,
 *   declared: [null|{tile,idx} x4],  // 亮牌报听：亮出的那张牌（全场可见）与锁定要胡的牌
 *   liang: id|null,       // 本回合已点亮牌、等待选一张保持听牌的牌打出
 *   dealerStreak,         // 庄家连庄次数（从 1 起，只展示不加分）
 *   firstDiscards: [x4],  // 各家首张弃牌的 counts 下标（第一圈同牌判定）
 *   firstCircleHit,       // 第一圈同牌罚分是否已触发
 *   turnDeadline, now,    // 时间戳（云端为服务器时间）
 *   scores:[x4], handDelta:[x4],
 *   result: {draw, refunded}|{winner,winType:'zimo'|'qidui',winTile,per,specials,deltas}|null,
 *   log: [{t, seat, tile?, from?}],
 * }
 *
 * 胜负规则：只能自摸胡（无点炮/抢杠）。胡牌必经「亮牌」：摸牌后若保留摸到的
 * 这张（全场只看到这一张、固定不能打出）、打出另一张仍保持听牌，即可「亮牌」
 * 完成报听，锁定要胡的牌；此后不能碰，只能打刚摸的牌；杠牌仅当不改变要胡的
 * 牌时允许（杠后补牌是要胡的牌即胡）。
 * 碰后冻结：碰完必须打出一张（不能不打出），等下次自己摸牌且符合亮牌条件
 * 才能亮牌——即普通碰牌流程，无额外冻结轮。
 * 胡牌分解：同一手牌可能有多种合法分解（标准形/七小对），得分可能不同，
 * 引擎全部枚举（core.winShapes），玩家自选一种结算；不传选择时仅在得分唯一
 * 时自动结算，超时/机器人按得分最高的一种。特殊套按类封顶（纯风/赖将/一九
 * 每类最多 +1），七小对每家 10 分、不与特殊套叠加。
 * 计分账目：杠分与第一圈罚分即时结算；流局（平局）时全部作废退还归零。
 * 连续对局：一个房间最多 MAX_HANDS 局，累计分跨局持续（room.scores，按座位）；
 * 第 MAX_HANDS 局结束即 finished，客户端展示总分榜后倒计时解散房间。
 * 中途离座：对局中有人离开/被踢 → 座位置空并暂停（suspended），超时托管与
 * 机器人全部冻结，直到补齐人数（添加 AI / 新人加入 / 离开者回归）且房主点
 * 「继续游戏」才恢复；恢复时重开行动计时。
 */

var core = require('./core.js')
var bot = require('./bot.js')

var RULE = {
  CLAIM_TIME: 8000,    // 抢牌窗口
  TURN_TIME: 60000,    // 出牌时间 1 分钟，超时托管自动出牌
  BASE_SCORE: 2,       // 自摸底分：每家付 2（特殊套按类封顶，每类 +1，最高 5）
  GANG_MING: 1,        // 明杠：打出者付 1
  GANG_AN: 1,          // 暗杠：三家各付 1（杠家共 +3；杠后墙尾再凑四张同此）
  GANG_BU: 1,          // 开杠（碰后补杠）：被碰的人付 1
  SEVEN_PAIRS: 10,     // 七小对：每家付 10，不与特殊套叠加
  FIRST_CIRCLE_DEALER: 3, // 第一圈同牌：庄家罚 3，其余三家各 +1
  FIRST_CIRCLE_OTHER: 1,
  WALL_RESERVE: 12,    // 流局线：牌墙剩 12 张无人胡即流局，每杠一次 +2
  MAX_HANDS: 10,       // 一个房间最多连续打的局数，打完自动解散
  DISSOLVE_DELAY: 12000, // 终局总分榜展示时长，之后解散房间
}

var CODE_CHARS = '23456789ABCDEFGHJKMNPQRSTUVWXYZ'
var CODE_LEN = 6 // 6 位（去掉易混的 0/1/I/L/O），集合权限为「所有用户可读」时，位数直接决定别人能不能猜中房间号
var BOT_NAMES = ['阿福', '翠花', '老王', '秀兰', '大壮', '铁蛋']

function botName(i) {
  return 'AI·' + BOT_NAMES[i % BOT_NAMES.length]
}

function genRoomCode(rand) {
  var code = ''
  for (var i = 0; i < CODE_LEN; i++) {
    code += CODE_CHARS[Math.floor((rand || Math.random)() * CODE_CHARS.length)]
  }
  return code
}

function GameError(message) {
  var e = new Error(message)
  e.isGameError = true
  return e
}

function nextSeat(s) {
  return (s + 1) % 4
}

function makeBot(seat) {
  return { openid: 'bot_' + seat, nickname: botName(seat), avatar: '', isBot: true }
}

// ---------------- 房间管理 ----------------

function createRoom(ownerPlayer, ctx) {
  return {
    code: null,
    ownerSeat: 0,
    dealerSeat: 0,     // 庄家座位：东先开，首局庄固定为座位 0
    dealerStreak: 1,   // 连庄次数（本局是该庄家的第几局；只展示不加分）
    seats: [ownerPlayer, null, null, null],
    gamesPlayed: 0,
    scores: [0, 0, 0, 0], // 跨局累计总分（跟座位走）
    suspended: false,     // 对局暂停：等待补位
    finished: false,      // 打满 MAX_HANDS 局
    dissolveAt: 0,
    dissolved: false,
    rejoinMap: {},        // 离开者 openid → 原座位
    state: null,
    updatedAt: ctx.now,
  }
}

/** 房主座位无人/是 AI 时，把房主转给第一个真人座位 */
function transferOwner(room) {
  var owner = room.seats[room.ownerSeat]
  if (owner && !owner.isBot) return
  for (var i = 0; i < 4; i++) {
    if (room.seats[i] && !room.seats[i].isBot) {
      room.ownerSeat = i
      return
    }
  }
}

function seatsFull(room) {
  for (var i = 0; i < 4; i++) {
    if (!room.seats[i]) return false
  }
  return true
}

/**
 * 加入房间，返回座位号；优先坐空位，其次顶替机器人。
 * via: 'card'=点分享卡片自动进（被踢者会被挡，防误触旧卡片抢座）；
 *      'manual'=主菜单主动输房间号（被踢者也放行，误踢救济；同时移出黑名单）
 * 暂停中（对局有人离开）允许加入补位；离开者优先坐回原座位（接续累计分）；
 * 对局进行中仅允许回归者顶替自己原座位的 AI 托管。
 */
function joinRoom(room, player, via) {
  var i
  if (room.dissolved) throw GameError('房间已解散')
  if (room.finished) throw GameError('对局已打满 ' + RULE.MAX_HANDS + ' 局，房间即将解散')
  if (room.kicked && room.kicked.indexOf(player.openid) >= 0) {
    if (via !== 'manual') throw GameError('你已被房主请出房间，如需返回请在主菜单输入房间号加入')
    room.kicked.splice(room.kicked.indexOf(player.openid), 1) // 主动回归即清除黑名单
  }
  for (i = 0; i < 4; i++) {
    if (room.seats[i] && room.seats[i].openid === player.openid) {
      // 断线重连：座位不变，但同步最新的昵称/头像（改名后重进老房间也生效）
      if (room.seats[i].nickname !== player.nickname || room.seats[i].avatar !== player.avatar) {
        room.seats[i].nickname = player.nickname
        room.seats[i].avatar = player.avatar
      }
      return i
    }
  }
  // 暂停中（对局有人离开）允许加入补位；离开者优先坐回原座位（接续累计分）。
  // 对局进行中：仅允许「回归者顶替自己原座位的 AI 托管」坐回去（AI 本就是替他打的），
  // 其他情况一律拒绝（不能中途挤进别人的座位）。
  var midGame = !!(room.state && room.state.phase !== 'over')
  var oldSeat = room.rejoinMap ? room.rejoinMap[player.openid] : undefined
  if (midGame && !room.suspended) {
    if (typeof oldSeat === 'number' && oldSeat >= 0 && oldSeat < 4 &&
        room.seats[oldSeat] && room.seats[oldSeat].isBot) {
      room.seats[oldSeat] = player
      transferOwner(room)
      return oldSeat
    }
    throw GameError('对局进行中无法加入，请等有人离开暂停后补位')
  }
  if (typeof oldSeat === 'number' && oldSeat >= 0 && oldSeat < 4 && !room.seats[oldSeat]) {
    room.seats[oldSeat] = player
    transferOwner(room)
    return oldSeat
  }
  for (i = 0; i < 4; i++) {
    if (!room.seats[i]) {
      room.seats[i] = player
      transferOwner(room)
      return i
    }
  }
  for (i = 0; i < 4; i++) {
    if (room.seats[i].isBot) {
      room.seats[i] = player
      transferOwner(room)
      return i
    }
  }
  throw GameError('房间已满')
}

function seatOfOpenid(room, openid) {
  for (var i = 0; i < 4; i++) {
    if (room.seats[i] && !room.seats[i].isBot && room.seats[i].openid === openid) return i
  }
  return -1
}

function addBotSeat(room) {
  // 对局中仅允许在暂停（有人离开等待补位）时添加 AI
  if (room.state && room.state.phase !== 'over' && !room.suspended) {
    throw GameError('对局进行中无法添加，请等有人离开暂停后补位')
  }
  for (var i = 0; i < 4; i++) {
    if (!room.seats[i]) {
      room.seats[i] = makeBot(i)
      transferOwner(room)
      return i
    }
  }
  throw GameError('房间已满')
}

function removeBotSeat(room, seat) {
  var p = room.seats[seat]
  if (!p || !p.isBot) throw GameError('该座位不是机器人')
  // 对局中仅允许在暂停时移除（恢复前调整补位）
  if (room.state && room.state.phase !== 'over' && !room.suspended) {
    throw GameError('对局进行中无法移除')
  }
  room.seats[seat] = null
  transferOwner(room)
}

/** 离开：座位置空并记原座位（回来优先坐回）；对局中同时暂停等待补位 */
function leaveRoom(room, seat) {
  var p = room.seats[seat]
  room.seats[seat] = null
  if (p && p.openid) {
    room.rejoinMap = room.rejoinMap || {}
    room.rejoinMap[p.openid] = seat
  }
  if (room.state && room.state.phase !== 'over') room.suspended = true
  transferOwner(room)
}

/**
 * 房主移出玩家（踢人）：
 *  - 真人：记入 kicked 黑名单（manual 输码可放行）；对局中座位置空并暂停，等待补位
 *  - 机器人：未开局清空座位；对局中暂停时也可移除
 */
function kickSeat(room, seat, kickerOpenid) {
  var kicker = room.seats[room.ownerSeat]
  if (!kicker || kicker.isBot || kicker.openid !== kickerOpenid) throw GameError('只有房主可以移出玩家')
  if (seat === room.ownerSeat) throw GameError('不能移出房主自己')
  var target = room.seats[seat]
  if (!target) throw GameError('该座位没有人')
  var inGame = !!(room.state && room.state.phase !== 'over')
  if (target.isBot) {
    if (inGame && !room.suspended) throw GameError('对局进行中无法移除')
    room.seats[seat] = null
    transferOwner(room)
    return
  }
  if (!room.kicked) room.kicked = []
  if (room.kicked.indexOf(target.openid) < 0) room.kicked.push(target.openid)
  room.rejoinMap = room.rejoinMap || {}
  room.rejoinMap[target.openid] = seat
  if (inGame) {
    room.seats[seat] = null
    room.suspended = true
  } else {
    room.seats[seat] = null
  }
  transferOwner(room)
}

function startGame(room, ctx) {
  if (room.dissolved) throw GameError('房间已解散')
  if (room.finished || room.gamesPlayed >= RULE.MAX_HANDS) {
    throw GameError('本房间最多打 ' + RULE.MAX_HANDS + ' 局，即将解散')
  }
  if (room.seats.some(function (s) { return !s })) throw GameError('人数未满 4 人')
  room.scores = room.scores || [0, 0, 0, 0] // 旧文档兼容
  room.rejoinMap = room.rejoinMap || {}
  room.suspended = false
  var wall = core.shuffle(core.createDeck(), ctx.rand)
  var hands = [[], [], [], []]
  for (var k = 0; k < 13; k++) {
    for (var s = 0; s < 4; s++) hands[s].push(wall.shift())
  }
  // 庄家：首局东（座位 0）= 房间创建者先开；此后胡家坐庄、流局连庄（见 doWin/endDraw）
  var dealer = typeof room.dealerSeat === 'number' && room.dealerSeat >= 0 ? room.dealerSeat : 0
  var streak = room.dealerStreak || 1
  room.dealerSeat = dealer
  room.dealerStreak = streak
  room.gamesPlayed++
  room.state = {
    phase: 'discard',
    turn: dealer,
    dealer: dealer,
    dealerStreak: streak,
    drawnTile: null,
    hands: hands,
    melds: [[], [], [], []],
    discards: [[], [], [], []],
    wall: wall,
    lastDiscard: null,
    claim: null,
    declared: [null, null, null, null],
    liang: null,
    firstDiscards: [null, null, null, null],
    firstCircleHit: false,
    turnDeadline: ctx.now + RULE.TURN_TIME,
    now: ctx.now,
    scores: [0, 0, 0, 0],
    handDelta: [0, 0, 0, 0],
    result: null,
    log: [{ t: 'start', dealer: dealer }],
  }
  drawTile(room, dealer, ctx)
  step(room, ctx)
  room.updatedAt = ctx.now
}

function sortTilesInPlace(arr) {
  arr.sort(function (a, b) { return a - b })
}

/** 流局线：所有杠类副露总数 ×2 + 12；普通摸牌摸到线上就流局 */
function wallReserve(st) {
  var n = 0
  for (var s = 0; s < 4; s++) {
    for (var m = 0; m < st.melds[s].length; m++) {
      if (st.melds[s][m].type !== 'peng') n++
    }
  }
  return RULE.WALL_RESERVE + n * 2
}

/** 普通摸牌：从墙头摸；墙剩到流局线则流局 */
function drawTile(room, seat, ctx) {
  var st = room.state
  if (st.wall.length <= wallReserve(st)) {
    endDraw(room, ctx)
    return false
  }
  var tile = st.wall.shift()
  st.hands[seat].push(tile)
  sortTilesInPlace(st.hands[seat])
  st.drawnTile = tile
  st.phase = 'discard'
  st.turn = seat
  st.turnDeadline = ctx.now + RULE.TURN_TIME
  return true
}

/** 杠后补牌：从墙尾（最后一张）摸，不受流局线限制 */
function drawGangTile(room, seat, ctx) {
  var st = room.state
  if (st.wall.length === 0) {
    endDraw(room, ctx)
    return false
  }
  var tile = st.wall.pop()
  st.hands[seat].push(tile)
  sortTilesInPlace(st.hands[seat])
  st.drawnTile = tile
  st.phase = 'discard'
  st.turn = seat
  st.turnDeadline = ctx.now + RULE.TURN_TIME
  return true
}

// ---------------- 行动入口 ----------------

/**
 * 玩家行动：先推进到稳定点（处理超时/机器人），校验并执行，再推进一次。
 * 出错抛 GameError。
 */
function applyAction(room, seat, action, ctx) {
  var st = room.state
  if (!st) throw GameError('对局未开始')
  if (st.phase === 'over') throw GameError('本局已结束')
  if (room.suspended && action.type !== 'tick') throw GameError('对局已暂停，等待补位后由房主继续')
  if (action.type !== 'tick') step(room, ctx) // 先推进（处理超时/机器人），再校验本次行动

  var type = action.type
  switch (type) {
    case 'tick':
      break

    case 'discard': {
      assertTurn(st, seat)
      if (st.hands[seat].indexOf(action.tile) < 0) throw GameError('手里没有这张牌')
      if (st.liang != null) {
        // 亮牌待弃牌：不能打亮着的那张（同种的其他副本可以打），且打出去必须仍处于听牌
        if (action.tile === st.liang) throw GameError('亮出的牌（发光那张）不能打出')
        var rest = st.hands[seat].slice()
        rest.splice(rest.indexOf(action.tile), 1)
        if (core.tingTiles(rest, st.melds[seat].length).length === 0) throw GameError('打这张后就不听牌了，换一张试试')
        st.declared[seat] = { tile: st.liang, idx: core.countIndex(st.liang) }
        st.liang = null
      } else if (st.declared[seat]) {
        // 听牌状态：只能打出刚摸的那张，保证要胡的牌不变
        if (st.drawnTile == null || action.tile !== st.drawnTile) throw GameError('听牌后只能打出刚摸的牌')
      }
      discardTile(room, seat, action.tile, ctx)
      break
    }

    case 'liang': {
      assertTurn(st, seat)
      if (st.declared[seat]) throw GameError('你已经亮过牌了')
      if (st.drawnTile == null || action.tile !== st.drawnTile) throw GameError('只能亮刚摸到的这张牌')
      // 亮牌 = 保留摸到的这张，打出其他某张后仍能听牌；不满足则没有可完成的报听
      if (!core.canLiang(st.hands[seat], st.drawnTile, st.melds[seat].length)) throw GameError('留这张打不出保持听牌的牌，不能亮')
      st.liang = action.tile
      st.log.push({ t: 'liang', seat: seat, tile: action.tile })
      break
    }

    case 'zimo': {
      assertTurn(st, seat)
      if (st.drawnTile == null) throw GameError('请先摸牌')
      if (!st.declared[seat]) throw GameError('亮牌之后才能胡')
      var shapes = core.winShapes(st.hands[seat], st.melds[seat].length)
      if (!shapes.length) throw GameError('还没摸到要胡的牌')
      var opt = action.option
      if (opt == null) {
        // 未指定分解：得分唯一时直接结算，否则要求玩家选择（UI 会带 option）
        var only = true
        for (var oi = 1; oi < shapes.length; oi++) {
          if (shapePer(shapes[oi]) !== shapePer(shapes[0])) { only = false; break }
        }
        if (!only) throw GameError('这手牌有多种胡法，请选择一种分解')
        opt = bestShapeIdx(shapes)
      }
      if (opt < 0 || opt >= shapes.length) throw GameError('无效的牌型分解')
      doWin(room, seat, ctx, shapes, opt)
      break
    }

    case 'angang': {
      assertTurn(st, seat)
      if (st.drawnTile == null) throw GameError('摸牌后才能暗杠')
      if (core.toCounts(st.hands[seat])[core.countIndex(action.tile)] < 4) throw GameError('不能暗杠这张牌')
      if (st.declared[seat] && !kongKeepsWaits(st, seat, action.tile, 4)) throw GameError('听牌后杠牌不能改变要胡的牌')
      removeTiles(st.hands[seat], action.tile, 4)
      st.melds[seat].push({ type: 'angang', tile: action.tile, from: seat })
      applyGangScore(room, seat, 'angang')
      st.log.push({ t: 'angang', seat: seat, tile: action.tile })
      drawGangTile(room, seat, ctx)
      break
    }

    case 'bugang': {
      assertTurn(st, seat)
      if (st.drawnTile == null) throw GameError('摸牌后才能补杠')
      if (st.declared[seat] && !kongKeepsWaits(st, seat, action.tile, 1)) throw GameError('听牌后杠牌不能改变要胡的牌')
      tryBugang(room, seat, action.tile, ctx)
      break
    }

    case 'peng':
    case 'gang': {
      var claim = requireClaim(st)
      if (type === 'peng' && st.declared[seat]) throw GameError('听牌后不能碰')
      var el = findEligible(claim, seat)
      if (!el) throw GameError('你不能' + (type === 'peng' ? '碰' : '杠') + '这张牌')
      if (claim.passed.indexOf(seat) >= 0) throw GameError('你已经选择过牌')
      if (type === 'gang' && !el.acts.gang) throw GameError('不能杠这张牌')
      applyClaim(room, seat, type, ctx)
      break
    }

    case 'hu': {
      throw GameError('本玩法只能自摸胡')
    }

    case 'pass': {
      var claim3 = requireClaim(st)
      if (!findEligible(claim3, seat)) throw GameError('你无需选择')
      if (claim3.passed.indexOf(seat) < 0) claim3.passed.push(seat)
      break
    }

    default:
      throw GameError('未知操作: ' + type)
  }

  if (room.state.phase !== 'over') step(room, ctx)
  room.updatedAt = ctx.now
  room.state.now = ctx.now
}

function findEligible(claim, seat) {
  for (var i = 0; i < claim.eligible.length; i++) {
    if (claim.eligible[i].seat === seat) return claim.eligible[i]
  }
  return null
}

function assertTurn(st, seat) {
  if (st.phase !== 'discard') throw GameError('当前不是出牌阶段')
  if (st.turn !== seat) throw GameError('还没轮到你')
}

function requireClaim(st) {
  if (st.phase !== 'claim' || !st.claim) throw GameError('当前没有可抢的牌')
  return st.claim
}

// ---------------- 出牌与抢牌 ----------------

function discardTile(room, seat, tile, ctx) {
  var st = room.state
  st.hands[seat].splice(st.hands[seat].indexOf(tile), 1)
  sortTilesInPlace(st.hands[seat])
  st.discards[seat].push(tile)
  st.lastDiscard = { seat: seat, tile: tile }
  st.drawnTile = null

  // 第一圈同牌：记录各家首张弃牌（碰/杠/亮听流程中打出的第一张也计入）
  if (st.firstDiscards[seat] == null) {
    st.firstDiscards[seat] = core.countIndex(tile)
    checkFirstCircle(room)
  }

  // 计算各家能否碰/杠（没有点炮胡；听牌后不能碰，杠需不改变要胡的牌）
  var eligible = []
  for (var s = 0; s < 4; s++) {
    if (s === seat) continue
    var acts = {}
    if (st.declared[s]) {
      if (core.canMingGang(st.hands[s], tile) && kongKeepsWaits(st, s, tile, 3)) acts.gang = true
    } else {
      if (core.canMingGang(st.hands[s], tile)) acts.gang = true
      else if (core.canPeng(st.hands[s], tile)) acts.peng = true
    }
    if (acts.gang || acts.peng) eligible.push({ seat: s, acts: acts })
  }

  if (eligible.length === 0) {
    drawTile(room, nextSeat(seat), ctx)
    return
  }
  st.phase = 'claim'
  st.claim = {
    tile: tile, from: seat, eligible: eligible, passed: [], botPeng: [],
    deadline: ctx.now + RULE.CLAIM_TIME, rob: false,
  }
  // 机器人立即决定是否胡；碰/杠意向留到结算时（给人留胡的机会）
  processClaimBots(room, ctx)
  if (room.state.claim && !hasPendingHumans(room, room.state.claim)) {
    // 没有人类待表态（全是机器人或已被处理）：立即结算，不留到下一拍
    resolveClaim(room, ctx)
  }
}

/** 是否有人类候选尚未表态 */
function hasPendingHumans(room, claim) {
  for (var i = 0; i < claim.eligible.length; i++) {
    var e = claim.eligible[i]
    var p = room.seats[e.seat]
    if (p && !p.isBot && claim.passed.indexOf(e.seat) < 0) return true
  }
  return false
}

/** 处理抢牌候选中的机器人：记下碰/杠意向并不再阻塞窗口 */
function processClaimBots(room, ctx) {
  var claim = room.state.claim
  for (var i = 0; i < claim.eligible.length; i++) {
    var e = claim.eligible[i]
    if (claim.passed.indexOf(e.seat) >= 0) continue
    var p = room.seats[e.seat]
    if (!p || !p.isBot) continue
    var act = bot.botClaimAction(room.state.hands[e.seat], room.state.melds[e.seat], claim.tile, ctx.rand)
    if (act && e.acts[act]) claim.botPeng.push({ seat: e.seat, type: act })
    claim.passed.push(e.seat)
  }
  return false
}

/** 执行碰/杠（从弃牌堆取牌） */
function applyClaim(room, seat, type, ctx) {
  var st = room.state
  var claim = st.claim
  st.discards[claim.from].pop()
  st.lastDiscard = null
  if (type === 'peng') {
    removeTiles(st.hands[seat], claim.tile, 2)
    st.melds[seat].push({ type: 'peng', tile: claim.tile, from: claim.from })
    st.log.push({ t: 'peng', seat: seat, tile: claim.tile, from: claim.from })
  } else {
    removeTiles(st.hands[seat], claim.tile, 3)
    st.melds[seat].push({ type: 'gang', tile: claim.tile, from: claim.from })
    applyGangScore(room, seat, 'ming', claim.from)
    st.log.push({ t: 'gang', seat: seat, tile: claim.tile, from: claim.from })
  }
  st.claim = null
  if (type === 'gang') {
    drawGangTile(room, seat, ctx) // 杠后从墙尾补一张；无牌则流局
  } else {
    st.phase = 'discard'
    st.turn = seat
    st.drawnTile = null
    st.turnDeadline = ctx.now + RULE.TURN_TIME
  }
}

/** 抢牌候选全部过牌（或超时）后结算 */
function resolveClaim(room, ctx) {
  var st = room.state
  var claim = st.claim
  if (claim.botPeng.length > 0) {
    var first = claim.botPeng[0]
    applyClaim(room, first.seat, first.type, ctx)
    return
  }
  st.claim = null
  if (claim.rob) {
    completeBugang(room, claim.from, claim.tile, ctx)
    return
  }
  drawTile(room, nextSeat(claim.from), ctx)
}

/** 补杠（本玩法没有抢杠胡，直接完成） */
function tryBugang(room, seat, tile, ctx) {
  var st = room.state
  var meld = null
  for (var i = 0; i < st.melds[seat].length; i++) {
    var m = st.melds[seat][i]
    if (m.type === 'peng' && core.countIndex(m.tile) === core.countIndex(tile)) { meld = m; break }
  }
  if (!meld) throw GameError('没有可补杠的碰')
  if (st.hands[seat].indexOf(tile) < 0) throw GameError('手里没有这张牌')
  st.hands[seat].splice(st.hands[seat].indexOf(tile), 1)
  sortTilesInPlace(st.hands[seat])
  st.drawnTile = null // 补杠的牌已离开手牌，不再是"手里刚摸的牌"
  completeBugang(room, seat, tile, ctx)
}

function completeBugang(room, seat, tile, ctx) {
  var st = room.state
  var meld = null
  for (var i = 0; i < st.melds[seat].length; i++) {
    var m = st.melds[seat][i]
    if (m.type === 'peng' && core.countIndex(m.tile) === core.countIndex(tile)) { meld = m; break }
  }
  meld.type = 'bugang'
  applyGangScore(room, seat, 'bu', meld.from) // 开杠：被碰的人付
  st.log.push({ t: 'bugang', seat: seat, tile: tile })
  drawGangTile(room, seat, ctx) // 杠后无牌则流局
}

function applyGangScore(room, seat, kind, from) {
  var st = room.state
  var delta = [0, 0, 0, 0]
  if (kind === 'ming') {
    delta[seat] = RULE.GANG_MING
    delta[from] = -RULE.GANG_MING
  } else if (kind === 'angang') {
    for (var s = 0; s < 4; s++) if (s !== seat) delta[s] = -RULE.GANG_AN
    delta[seat] = RULE.GANG_AN * 3
  } else {
    // 开杠（碰后摸到第四张）：杠分算被碰的人头上
    delta[seat] = RULE.GANG_BU
    delta[from] = -RULE.GANG_BU
  }
  for (var k = 0; k < 4; k++) {
    st.scores[k] += delta[k]
    st.handDelta[k] += delta[k]
  }
}

function removeTiles(hand, tile, n) {
  var idx0 = core.countIndex(tile)
  for (var k = 0; k < n; k++) {
    var i = -1
    for (var j = 0; j < hand.length; j++) {
      if (core.countIndex(hand[j]) === idx0) { i = j; break }
    }
    if (i >= 0) hand.splice(i, 1)
  }
  sortTilesInPlace(hand)
}

/**
 * 听牌状态下能否杠：杠掉 n 张 tile 后进张集合必须与亮牌时完全一致。
 * 明杠发生在抢牌阶段（drawnTile 已空，冻结手牌即当前手牌）；
 * 暗杠/补杠发生在自己回合（先去掉刚摸的牌得到冻结手牌）。
 */
function kongKeepsWaits(st, seat, tile, n) {
  var before = st.hands[seat].slice()
  if (st.drawnTile != null) removeTiles(before, st.drawnTile, 1)
  var waitsBefore = core.tingTiles(before, st.melds[seat].length)
  var after = st.hands[seat].slice()
  removeTiles(after, tile, n)
  var waitsAfter = core.tingTiles(after, st.melds[seat].length + 1)
  if (waitsBefore.length !== waitsAfter.length) return false
  for (var i = 0; i < waitsBefore.length; i++) {
    if (waitsBefore[i] !== waitsAfter[i]) return false
  }
  return true
}

/** 分解的每家应付分：七小对固定 10，普通 = 底分 2 + 特殊类型数（每类封顶 1） */
function shapePer(shape) {
  return shape.type === 'sevenpairs' ? RULE.SEVEN_PAIRS : RULE.BASE_SCORE + shape.specialTypes.length
}

/** 分解列表里得分最高的下标（超时/机器人兜底用） */
function bestShapeIdx(shapes) {
  var best = 0
  for (var i = 1; i < shapes.length; i++) {
    if (shapePer(shapes[i]) > shapePer(shapes[best])) best = i
  }
  return best
}

/**
 * 自摸胡结算（本玩法唯一的胡牌方式），按玩家所选分解计分。
 * per = 每家应付；七小对不叠加特殊套。庄家胡连庄，闲家胡轮庄。
 */
function doWin(room, seat, ctx, shapes, optIdx) {
  var st = room.state
  var shape = shapes[optIdx]
  var winTile = st.drawnTile
  var per = shapePer(shape)
  var delta = [0, 0, 0, 0]
  delta[seat] = per * 3
  for (var s = 0; s < 4; s++) if (s !== seat) delta[s] = -per
  for (var k = 0; k < 4; k++) {
    st.scores[k] += delta[k]
    st.handDelta[k] += delta[k]
  }
  st.phase = 'over'
  st.claim = null
  st.result = {
    winner: seat,
    winType: shape.type === 'sevenpairs' ? 'qidui' : 'zimo',
    winTile: winTile,
    per: per,
    specials: shape.specialTypes || [],
    deltas: delta,
  }
  st.log.push({ t: shape.type === 'sevenpairs' ? 'qidui' : 'zimo', seat: seat, tile: winTile })
  // 胡家坐庄：谁胡了下一局谁当庄（庄家连胡则连庄）；先摸牌即庄家起手
  if (seat === st.dealer) {
    room.dealerStreak = st.dealerStreak + 1
  } else {
    room.dealerSeat = seat
    room.dealerStreak = 1
  }
  // 本局净变动（含杠分）入账到房间累计分（跟座位走）
  room.scores = room.scores || [0, 0, 0, 0] // 旧文档兼容
  for (var c = 0; c < 4; c++) {
    room.scores[c] = (room.scores[c] || 0) + st.scores[c]
  }
  finishOrNext(room, ctx)
}

/** 第一圈同牌：其余三家首张弃牌全部与庄家首张相同 → 庄家 -3、其余各家 +1 */
function checkFirstCircle(room) {
  var st = room.state
  var d = st.firstDiscards[st.dealer]
  if (d == null || st.firstCircleHit) return
  for (var s = 0; s < 4; s++) {
    if (s !== st.dealer && st.firstDiscards[s] == null) return
  }
  for (var t = 0; t < 4; t++) {
    if (t !== st.dealer && st.firstDiscards[t] !== d) return
  }
  st.firstCircleHit = true
  var delta = [0, 0, 0, 0]
  delta[st.dealer] = -RULE.FIRST_CIRCLE_DEALER
  for (var u = 0; u < 4; u++) if (u !== st.dealer) delta[u] = RULE.FIRST_CIRCLE_OTHER
  for (var k = 0; k < 4; k++) {
    st.scores[k] += delta[k]
    st.handDelta[k] += delta[k]
  }
  st.log.push({ t: 'firstcircle', seat: st.dealer, tile: core.anyTileOfIndex(d) })
}

/** 流局（平局）：杠分/第一圈罚分作废退还归零；庄家连庄；累计分不动 */
function endDraw(room, ctx) {
  var st = room.state
  var refunded = st.scores.slice()
  st.phase = 'over'
  st.claim = null
  st.drawnTile = null
  st.scores = [0, 0, 0, 0]
  st.handDelta = [0, 0, 0, 0]
  st.result = { draw: true, refunded: refunded }
  st.log.push({ t: 'liuju' })
  room.dealerStreak = st.dealerStreak + 1
  finishOrNext(room, ctx)
}

/** 一局结束：打满 MAX_HANDS 局则标记终局，客户端展示总分榜后倒计时解散 */
function finishOrNext(room, ctx) {
  if (room.gamesPlayed >= RULE.MAX_HANDS) {
    room.finished = true
    room.dissolveAt = (ctx.now || Date.now()) + RULE.DISSOLVE_DELAY
  }
  room.updatedAt = ctx.now
}

// ---------------- 流程推进（超时、机器人） ----------------

/**
 * 推进状态：处理到期超时与机器人动作。
 * ctx.paced 为 true 时每次只推进一步（本地模式用定时器驱动出节奏），
 * 否则推进到「等待人类玩家/对局结束」为止（联机模式，减少网络往返）。
 */
function step(room, ctx) {
  var st = room.state
  if (!st || st.phase === 'over') return
  if (room.suspended) return // 暂停：有人离开等待补位，超时托管与机器人全部冻结
  var maxSteps = ctx.paced ? 1 : 500
  for (var guard = 0; guard < maxSteps; guard++) {
    if (st.phase === 'over') return
    if (st.phase === 'claim') {
      var claim = st.claim
      var humansPending = claim.eligible.some(function (e) {
        var p = room.seats[e.seat]
        return p && !p.isBot && claim.passed.indexOf(e.seat) < 0
      })
      if (humansPending && ctx.now < claim.deadline) return
      if (humansPending) {
        for (var i = 0; i < claim.eligible.length; i++) {
          var seat = claim.eligible[i].seat
          if (claim.passed.indexOf(seat) < 0) claim.passed.push(seat)
        }
      }
      resolveClaim(room, ctx)
      continue
    }
    // 出牌阶段
    var p = room.seats[st.turn]
    var expired = ctx.now >= st.turnDeadline
    if (p && !p.isBot && !expired) return
    actForSeat(room, st.turn, ctx)
  }
}

/**
 * 当前是否需要驱动（有可结算的抢牌、机器人待行动，或期限已到）。
 * 客户端/本地定时器只在需要时发 tick，避免无效刷新。
 */
function needsTick(room, now) {
  var st = room.state
  if (!st || st.phase === 'over') return false
  if (room.suspended) return false
  if (st.phase === 'claim' && st.claim) {
    // 有人类候选待表态：等他们操作或等到期限
    return hasPendingHumans(room, st.claim) ? now >= st.claim.deadline : true
  }
  if (st.phase === 'discard') {
    var p2 = room.seats[st.turn]
    return (p2 && p2.isBot) || now >= st.turnDeadline
  }
  return false
}

/** 某座位自动行动（机器人或人类超时托管） */
function actForSeat(room, seat, ctx) {
  var st = room.state
  var hand = st.hands[seat]
  // 亮牌待弃牌：选一张保持听牌的牌打出，完成报听
  if (st.liang != null && st.turn === seat) {
    var y = bot.botDeclareDiscard(hand, st.melds[seat], st.liang, ctx.rand)
    st.declared[seat] = { tile: st.liang, idx: core.countIndex(st.liang) }
    st.liang = null
    if (y == null) throw GameError('亮牌后无牌可打仍保持听牌')
    discardTile(room, seat, y, ctx)
    return
  }
  // 听牌后摸到要胡的牌：自摸（多种分解时按得分最高的一种兜底）
  if (st.declared[seat] && st.drawnTile != null) {
    var shapes = core.winShapes(hand, st.melds[seat].length)
    if (shapes.length) {
      doWin(room, seat, ctx, shapes, bestShapeIdx(shapes))
      return
    }
  }
  var an = st.drawnTile != null ? core.anGangTiles(hand) : []
  if (an.length > 0 && (!st.declared[seat] || kongKeepsWaits(st, seat, an[0], 4))) {
    removeTiles(hand, an[0], 4)
    st.melds[seat].push({ type: 'angang', tile: an[0], from: seat })
    applyGangScore(room, seat, 'angang')
    st.log.push({ t: 'angang', seat: seat, tile: an[0] })
    drawGangTile(room, seat, ctx)
    return
  }
  var bu = st.drawnTile != null ? core.buGangTiles(hand, st.melds[seat]) : []
  if (bu.length > 0 && (!st.declared[seat] || kongKeepsWaits(st, seat, bu[0], 1))) {
    tryBugang(room, seat, bu[0], ctx)
    return
  }
  // 未亮牌且保留刚摸的这张、打出别的牌能听牌：亮牌报听，弃牌下一步补上
  if (!st.declared[seat] && core.canLiang(hand, st.drawnTile, st.melds[seat].length)) {
    st.liang = st.drawnTile
    st.log.push({ t: 'liang', seat: seat, tile: st.drawnTile })
    return
  }
  // 听牌后只能打刚摸的那张；未亮牌自由选择
  if (st.declared[seat]) {
    if (st.drawnTile == null) throw GameError('听牌状态缺少摸牌')
    discardTile(room, seat, st.drawnTile, ctx)
  } else {
    discardTile(room, seat, bot.botChooseDiscard(hand, st.melds[seat], ctx.rand), ctx)
  }
}

// ---------------- 客户端辅助 ----------------

/** 我在当前抢牌窗口能做的操作（用于渲染按钮） */
function myClaimOptions(room, seat) {
  var st = room.state
  if (!st || st.phase !== 'claim' || !st.claim) return null
  var claim = st.claim
  var el = findEligible(claim, seat)
  if (!el || claim.passed.indexOf(seat) >= 0) return null
  var opts = { tile: claim.tile, from: claim.from, rob: claim.rob }
  if (el.acts.hu) opts.hu = true
  if (el.acts.gang) opts.gang = true
  if (el.acts.peng) opts.peng = true
  return opts
}

/** 我出牌阶段的可选操作：亮牌 / 自摸胡 / 暗杠 / 补杠 */
function myTurnOptions(room, seat) {
  var st = room.state
  if (!st || st.phase !== 'discard' || st.turn !== seat) return null
  var hand = st.hands[seat]
  var opts = {}
  if (st.liang != null) {
    // 已点亮牌，等待打出一张保持听牌的牌
    opts.liangPending = true
    opts.liang = st.liang
    return opts
  }
  if (st.declared[seat]) {
    // 听牌状态：摸到要胡的牌可自摸（附全部合法分解供选择）；杠需不改变要胡的牌
    if (st.drawnTile != null) {
      var shapes = core.winShapes(hand, st.melds[seat].length)
      if (shapes.length) {
        opts.zimo = true
        opts.shapes = []
        for (var w = 0; w < shapes.length; w++) {
          var sh = shapes[w]
          opts.shapes.push({
            idx: w,
            type: sh.type,
            per: shapePer(sh),
            specialTypes: sh.specialTypes,
            sets: sh.sets,
            pair: sh.pair,
          })
        }
      }
    }
    var an = st.drawnTile != null ? core.anGangTiles(hand) : []
    for (var i = 0; i < an.length; i++) {
      if (kongKeepsWaits(st, seat, an[i], 4)) { opts.angang = an[i]; break }
    }
    var bu = st.drawnTile != null ? core.buGangTiles(hand, st.melds[seat]) : []
    for (var j = 0; j < bu.length; j++) {
      if (kongKeepsWaits(st, seat, bu[j], 1)) { opts.bugang = bu[j]; break }
    }
  } else {
    // 保留摸到的这张、打出其他某张后能听牌 → 可亮牌（canLiang 内部校验摸牌存在）
    if (core.canLiang(hand, st.drawnTile, st.melds[seat].length)) opts.liang = st.drawnTile
    var an2 = st.drawnTile != null ? core.anGangTiles(hand) : []
    if (an2.length > 0) opts.angang = an2[0]
    var bu2 = st.drawnTile != null ? core.buGangTiles(hand, st.melds[seat]) : []
    if (bu2.length > 0) opts.bugang = bu2[0]
  }
  return opts
}

/** 房主恢复暂停的对局：需人已满；行动计时重开，避免恢复瞬间被托管 */
function resumeRoom(room, ctx) {
  if (!room.suspended) throw GameError('对局未在暂停中')
  if (room.seats.some(function (s) { return !s })) throw GameError('人数未满 4 人，先添加 AI 或等待玩家加入')
  room.suspended = false
  var st = room.state
  if (st && st.phase === 'claim' && st.claim) {
    st.claim.deadline = ctx.now + RULE.CLAIM_TIME
  } else if (st && st.phase !== 'over') {
    st.turnDeadline = ctx.now + RULE.TURN_TIME
  }
  room.updatedAt = ctx.now
}

/**
 * 解散房间（终局倒计时到点后由各客户端调用，幂等）：
 * 首次调用打上 dissolved 标记并清空座位/对局（其他客户端感知后退出）；
 * 再次调用时物理删除文档（index.js 处理）。
 */
function dissolveRoom(room) {
  if (room.dissolved) return { remove: true }
  room.dissolved = true
  room.suspended = false
  room.seats = [null, null, null, null]
  room.state = null
  return { remove: false }
}

module.exports = {
  RULE: RULE,
  botName: botName,
  genRoomCode: genRoomCode,
  GameError: GameError,
  createRoom: createRoom,
  joinRoom: joinRoom,
  seatOfOpenid: seatOfOpenid,
  addBotSeat: addBotSeat,
  removeBotSeat: removeBotSeat,
  kickSeat: kickSeat,
  leaveRoom: leaveRoom,
  startGame: startGame,
  resumeRoom: resumeRoom,
  dissolveRoom: dissolveRoom,
  applyAction: applyAction,
  needsTick: needsTick,
  myClaimOptions: myClaimOptions,
  myTurnOptions: myTurnOptions,
  shapePer: shapePer,
  bestShapeIdx: bestShapeIdx,
}
