/**
 * 引擎无头模拟测试：node tools/sim.js [局数]
 * 1) 胡牌判断单元用例
 * 2) 机器人对打若干局，校验不变量（牌数守恒 / 分数守恒 / 牌 id 全局唯一）并统计
 */

const engine = require('../js/mahjong/engine.js')
const core = require('../js/mahjong/core.js')

let failures = 0
function assert(cond, msg) {
  if (!cond) {
    failures++
    console.error('  ✗ ' + msg)
  }
}

// 由 counts 下标构造一手牌（每 index 取一张）
function T(...idx) {
  return idx.map(i => core.anyTileOfIndex(i))
}

// 分解列表里特殊类型最多的一种（用于断言计分口径）
function bestShapes(shapes) {
  let best = shapes[0]
  for (const s of shapes) {
    if (s.specialTypes.length > best.specialTypes.length) best = s
  }
  return best
}

// 听牌结果（counts 下标数组）→ 牌名列表，用于失败提示
function idxNames(arr) {
  return JSON.stringify(arr.map(i => core.tileName(core.anyTileOfIndex(i))))
}

console.log('== 胡牌判断 ==')
{
  // 三条顺子 + 刻子 + 对子
  const hand = T(0, 1, 2, 9, 10, 11, 18, 19, 20, 27, 27, 27).concat(T(28, 28))
  assert(core.canWinHand(hand, 0), '标准胡：三顺一刻一对')
  // 刻子 x4 + 对
  const hand2 = T(0, 0, 0, 9, 9, 9, 18, 18, 18, 30, 30, 30).concat(T(33, 33))
  assert(core.canWinHand(hand2, 0), '标准胡：四刻一对')
  // 孤张型：有一对但无任何搭子
  const hand3 = T(0, 2, 4, 6, 8, 9, 11, 13, 15, 17, 18, 20, 27, 27)
  assert(!core.canWinHand(hand3, 0), '孤张型不能胡')
  // 顺子不能跨花色（八万九万+一筒是唯一可能的成套方式）
  const hand4 = T(18, 19, 20, 21, 22, 23, 24, 25, 26, 7, 8, 9).concat(T(27, 27))
  assert(!core.canWinHand(hand4, 0), '八万九万+一筒不能组成顺子')
  // 纯风：三张完全不同的风成一套
  const windHand = T(0, 1, 2, 9, 10, 11, 18, 19, 20, 27, 28, 29).concat(T(33, 33))
  assert(core.canWinHand(windHand, 0), '纯风胡：东南西成套')
  // 纯风必须三张完全不同：东东南不是一套
  const windBad = T(0, 1, 2, 9, 10, 11, 18, 19, 20, 27, 27, 28).concat(T(33, 33))
  assert(!core.canWinHand(windBad, 0), '东东南不能成套')
  // 赖将：两张相同箭牌 + 一张不同箭牌成一套
  const ljHand = T(0, 1, 2, 9, 10, 11, 18, 19, 20, 31, 31, 33).concat(T(27, 27))
  assert(core.canWinHand(ljHand, 0), '赖将胡：中中白成套')
  // 赖将仅限中发白内部：中中+九万不算
  const ljBad = T(0, 1, 2, 9, 10, 11, 18, 19, 20, 31, 31, 8).concat(T(27, 27))
  assert(!core.canWinHand(ljBad, 0), '中中九万不能成套')
  // 赖将三张全不同也算：中发白成套（对齐对方文档「非 AAA 即算」口径）
  const dragonABC = T(0, 1, 2, 9, 10, 11, 18, 19, 20, 31, 32, 33).concat(T(27, 27))
  assert(core.canWinHand(dragonABC, 0), '中发白应成赖将套')
  assert(core.winShapes(dragonABC, 0).some(s => s.specialTypes.includes('赖将')),
    '中发白应计赖将')
  // 赖将 AAA 仍是普通刻子：中中中不计赖将
  const dragonAAA = T(0, 1, 2, 9, 10, 11, 18, 19, 20, 31, 31, 31).concat(T(27, 27))
  assert(core.canWinHand(dragonAAA, 0), '中中中刻子照旧能胡')
  assert(!core.winShapes(dragonAAA, 0).some(s => s.specialTypes.includes('赖将')),
    '中中中不计赖将')
  // 双赖将：中中白 + 发发白
  const lj2 = T(0, 1, 2, 9, 10, 11, 31, 31, 33, 32, 32, 33).concat(T(27, 27))
  assert(core.canWinHand(lj2, 0), '双赖将：中中白+发发白')
  // 一九混搭：两个1+一个9 成套
  const yj119 = T(9, 10, 11, 12, 13, 14, 15, 16, 17, 0, 0, 8).concat(T(33, 33))
  assert(core.canWinHand(yj119, 0), '一九混搭：一万一万九万成套')
  // 一九混搭：一个1+两个9 成套
  const yj199 = T(9, 10, 11, 12, 13, 14, 15, 16, 17, 8, 8, 0).concat(T(33, 33))
  assert(core.canWinHand(yj199, 0), '一九混搭：九万九万一万成套')
  // 一九混搭跨花色：一万+一筒+九条
  const yjMix = T(9, 10, 11, 12, 13, 14, 15, 16, 17, 0, 9, 26).concat(T(33, 33))
  assert(core.canWinHand(yjMix, 0), '一九混搭：一万一筒九条成套')
  // 全是 1 不成套：一万+一筒+一条
  const onesBad = T(9, 10, 11, 12, 13, 14, 15, 16, 17, 0, 9, 18).concat(T(33, 33))
  assert(!core.canWinHand(onesBad, 0), '一万一筒一条不能成套')
  // 全是 9 不成套：九万+九筒+九条
  const ninesBad = T(9, 10, 11, 12, 13, 14, 15, 16, 17, 8, 17, 26).concat(T(33, 33))
  assert(!core.canWinHand(ninesBad, 0), '九万九筒九条不能成套')
  // 三张相同一九牌照旧算刻子
  const yjTriplet = T(9, 10, 11, 12, 13, 14, 15, 16, 17, 0, 0, 0).concat(T(33, 33))
  assert(core.canWinHand(yjTriplet, 0), '一万×3 照旧是刻子')
  // 碰了一刻后 need=3
  const hand6 = T(0, 1, 2, 9, 10, 11, 18, 19, 20, 28, 28)
  assert(core.canWinHand(hand6, 1), '碰一刻后三顺一对')
  // 听牌：三顺+东刻+单南 → 听南西北（南成对 / 东南西、东西北纯风搭子）
  const ting = T(0, 1, 2, 9, 10, 11, 18, 19, 20, 27, 27, 27).concat(T(28))
  const t = core.tingTiles(ting, 0)
  assert(t.length === 3 && t.includes(28) && t.includes(29) && t.includes(30),
    '纯风规则下听南西北，实际 ' + idxNames(t))
  // 两面听：123万 456万 789万 东对 + 二万三万 → 听一万、四万
  const ting2 = T(0, 1, 2, 9, 10, 11, 18, 19, 20, 27, 27).concat(T(1, 2))
  assert(ting2.length === 13, '两面听用例手牌应为 13 张，实际 ' + ting2.length)
  const t2 = core.tingTiles(ting2, 0)
  assert(t2.length === 2 && t2.includes(0) && t2.includes(3),
    '两面听一万/四万，实际 ' + idxNames(t2))
  // 坎张听：… + 二万四万 → 只听三万
  const ting3 = T(0, 1, 2, 9, 10, 11, 18, 19, 20, 27, 27).concat(T(1, 3))
  const t3 = core.tingTiles(ting3, 0)
  assert(t3.length === 1 && t3[0] === 2, '坎张听三万，实际 ' + idxNames(t3))
  // 碰碰胡单钓：四刻 + 单白 → 听白
  const ting4 = T(0, 0, 0, 9, 9, 9, 18, 18, 18, 27, 27, 27).concat(T(33))
  const t4 = core.tingTiles(ting4, 0)
  assert(t4.length === 1 && t4[0] === 33, '单钓听白板，实际 ' + idxNames(t4))
  // 纯风听牌：三顺 + 东南西 + 单南 → 听南、北
  const ting5 = T(0, 1, 2, 9, 10, 11, 18, 19, 20, 27, 28, 29).concat(T(28))
  const t5 = core.tingTiles(ting5, 0)
  assert(t5.length === 2 && t5.includes(28) && t5.includes(30),
    '纯风听牌听南/北，实际 ' + idxNames(t5))
  // 赖将听牌：三顺 + 中中 + 白白 → 听中、发、白
  const ting6 = T(0, 1, 2, 9, 10, 11, 18, 19, 20, 31, 31, 33, 33)
  const t6 = core.tingTiles(ting6, 0)
  assert(t6.length === 3 && t6.includes(31) && t6.includes(32) && t6.includes(33),
    '赖将听牌听中发白，实际 ' + idxNames(t6))
  // 一九混搭听牌：三条顺 + 一万 九万 一筒 九筒 → 一九牌高度可融合，实际听 7 种
  //（如摸二条：二条对 + 一筒一万九万 + 一条九条九筒 + 两个条顺）
  const ting7 = T(18, 19, 20, 21, 22, 23, 24, 25, 26, 0, 8, 9, 17)
  const t7 = core.tingTiles(ting7, 0)
  assert(t7.length === 7 && t7[0] === 0 && t7[1] === 8 && t7[2] === 9 &&
    t7[3] === 17 && t7[4] === 19 && t7[5] === 22 && t7[6] === 25,
    '一九混搭听牌（一万九万一筒九筒二五八条），实际 ' + idxNames(t7))
  // 展示排序：一九混搭/纯风/赖将成组相邻，将殿后，散张在最后
  const arranged = core.arrangeHand(T(0, 8, 17, 27, 28, 29, 31, 31, 33, 5, 13, 21, 25, 25), 0)
  const arrangedIdx = arranged.map(t2 => core.countIndex(t2))
  assert(JSON.stringify(arrangedIdx) === JSON.stringify([0, 8, 17, 27, 28, 29, 31, 31, 33, 25, 25, 5, 13, 21]),
    '特殊套牌展示分组，实际 ' + JSON.stringify(arrangedIdx))
  // 展示排序：完整胡牌形 → 面子在前、将在最后
  const arranged2 = core.arrangeHand(T(0, 1, 2, 9, 10, 11, 18, 19, 20, 27, 28, 29).concat(T(33, 33)), 0)
  const arranged2Idx = arranged2.map(t3 => core.countIndex(t3))
  assert(JSON.stringify(arranged2Idx) === JSON.stringify([0, 1, 2, 9, 10, 11, 18, 19, 20, 27, 28, 29, 33, 33]),
    '胡牌形展示分组，实际 ' + JSON.stringify(arranged2Idx))
  // 展示排序：组间按 万→条→字 升序，顺子组内从小到大
  const arranged3 = core.arrangeHand(T(0, 1, 2, 3, 4, 5, 24, 25, 26, 27, 28, 29).concat(T(33, 33)), 0)
  const a3 = arranged3.map(t4 => core.countIndex(t4))
  assert(JSON.stringify(a3) === JSON.stringify([0, 1, 2, 3, 4, 5, 24, 25, 26, 27, 28, 29, 33, 33]),
    '组间按花色升序，实际 ' + JSON.stringify(a3))
  // 分解枚举 + 按类封顶：东南西 + 中中白 + 一万九万九筒 + 一筒刻 + 二筒对
  // → 一筒可拆两组一九（老口径计 4 套），按类封顶后 纯风/赖将/一九 各计 1 → 共 3 类
  const sp3 = T(27, 28, 29, 31, 31, 33, 0, 8, 17, 9, 9, 9).concat(T(10, 10))
  const sp3Best = bestShapes(core.winShapes(sp3, 0))
  assert(sp3Best.specialTypes.length === 3 &&
    sp3Best.specialTypes.includes('纯风') && sp3Best.specialTypes.includes('赖将') &&
    sp3Best.specialTypes.includes('一九'),
    '特殊套按类封顶应为 3 类，实际 ' + JSON.stringify(sp3Best.specialTypes))
  // 纯刻子不算特殊：东东东 + 三顺 + 对 → 0
  const sp0 = T(27, 27, 27, 0, 1, 2, 9, 10, 11, 18, 19, 20).concat(T(28, 28))
  assert(bestShapes(core.winShapes(sp0, 0)).specialTypes.length === 0,
    '纯刻子手牌应为 0 类特殊')
  // 按类封顶：中中白 + 白白中 两组赖将也只计 1 类
  const sp2 = T(31, 31, 31, 33, 33, 33, 0, 1, 2, 3, 4, 5).concat(T(9, 9))
  const sp2Best = bestShapes(core.winShapes(sp2, 0))
  assert(sp2Best.specialTypes.length === 1 && sp2Best.specialTypes[0] === '赖将',
    '中×3白×3+两顺+对 按类封顶应计赖将×1，实际 ' + JSON.stringify(sp2Best.specialTypes))
  // 七小对：门前清 7 对即胡（4 张同牌算两对）
  const qidui = T(0, 0, 9, 9, 18, 18, 27, 27, 31, 31, 33, 33).concat(T(5, 5))
  assert(core.canWinHand(qidui, 0), '七小对能胡')
  assert(core.winShapes(qidui, 0).some(s => s.type === 'sevenpairs'), '七小对应有专属分解')
  const longqidui = T(0, 0, 0, 0, 9, 9, 18, 18, 27, 27, 31, 31).concat(T(33, 33))
  assert(core.canWinHand(longqidui, 0), '4 张同牌算两对（龙七对）')
  const qiduiMeld = T(0, 0, 9, 9, 18, 18, 27, 27, 31, 31, 33)
  assert(!core.canWinHand(qiduiMeld, 1), '有副露不能按七小对胡')
  // 七小对听牌：6 对 + 单张 → 只听那张的对家
  const qiduiTing = T(0, 0, 9, 9, 18, 18, 27, 27, 31, 31, 33, 33).concat(T(5))
  const qt = core.tingTiles(qiduiTing, 0)
  assert(qt.length === 1 && qt[0] === 5, '七小对听六万，实际 ' + idxNames(qt))
}

// ---------- 房主踢人 ----------
console.log('== 踢人 ==')
{
  const room = engine.createRoom(
    { openid: 'owner', nickname: '房主', avatar: '', isBot: false }, { now: 0 })
  engine.joinRoom(room, { openid: 'a', nickname: 'A', avatar: '', isBot: false })
  engine.joinRoom(room, { openid: 'b', nickname: 'B', avatar: '', isBot: false })
  engine.addBotSeat(room)
  assert(engine.seatOfOpenid(room, 'owner') === 0, '房主在座位 0')

  // 未开局踢真人：清空座位 + 拉黑，被踢者点卡片（无 via）不能再加入
  engine.kickSeat(room, 1, 'owner')
  assert(room.seats[1] === null && room.kicked.indexOf('a') >= 0, '未开局踢真人：清座 + 拉黑')
  let threw = false
  try { engine.joinRoom(room, { openid: 'a', nickname: 'A', avatar: '', isBot: false }) } catch (e) { threw = e.isGameError === true }
  assert(threw, '被踢者点分享卡片不能重新加入')
  // 误踢救济：主动输房间号（via='manual'）回归，黑名单同步清除
  const seatBack = engine.joinRoom(room, { openid: 'a', nickname: 'A', avatar: '', isBot: false }, 'manual')
  assert(seatBack === 1 && room.kicked.length === 0, '输房间号可重新加入并清除黑名单')
  // 再踢一次后点卡片仍被拒（黑名单重新生效）
  engine.kickSeat(room, seatBack, 'owner')
  threw = false
  try { engine.joinRoom(room, { openid: 'a', nickname: 'A', avatar: '', isBot: false }) } catch (e) { threw = e.isGameError === true }
  assert(threw, '再次被踢后点分享卡片仍被拒')
  threw = false
  try { engine.kickSeat(room, 2, 'a') } catch (e) { threw = e.isGameError === true }
  assert(threw, '非房主不能踢人')
  threw = false
  try { engine.kickSeat(room, 0, 'owner') } catch (e) { threw = e.isGameError === true }
  assert(threw, '不能踢房主自己')
  // 踢 AI：清空座位、不拉黑
  engine.kickSeat(room, 3, 'owner')
  assert(room.seats[3] === null, '未开局踢 AI：清空座位')
  assert(room.kicked.length === 1, '踢 AI 不进黑名单')

  // 对局中踢真人：座位置空 + 暂停（不 AI 接管），输码回归后房主恢复，对局继续到结算
  engine.addBotSeat(room)
  engine.addBotSeat(room)
  engine.startGame(room, { now: 0, rand: Math.random })
  const victim = engine.seatOfOpenid(room, 'b')
  engine.kickSeat(room, victim, 'owner')
  assert(room.seats[victim] === null, '对局中踢真人：座位置空')
  assert(room.suspended === true, '对局中踢真人：对局暂停')
  assert(engine.needsTick(room, 9999) === false, '暂停中不驱动')
  const seatBack2 = engine.joinRoom(room, { openid: 'b', nickname: 'B', avatar: '', isBot: false }, 'manual')
  assert(seatBack2 === victim && room.kicked.indexOf('b') < 0, '被踢者输码回归坐回原座')
  engine.resumeRoom(room, { now: 0 })
  assert(room.suspended === false, '房主恢复对局')
  let now = 0
  let ticks = 0
  while (room.state.phase !== 'over') {
    now += 1000 // 1 秒步长：真人超时托管每回合要等满 60 秒，预算需够一整局
    engine.applyAction(room, 0, { type: 'tick' }, { now: now, rand: Math.random })
    if (++ticks > 6000) throw new Error('踢人后对局未正常结束')
  }
  checkInvariant(room)
}

// ---------- 亮牌规则场景测试（自摸-only + 亮牌报听） ----------
console.log('== 亮牌规则 ==')
{
  // 搭可控对局：4 个真人座位（无机器人），直接覆写手牌驱动状态机
  function mkRoom() {
    const room = engine.createRoom(
      { openid: 'a', nickname: 'A', avatar: '', isBot: false }, { now: 0 })
    for (let i = 1; i < 4; i++) {
      engine.joinRoom(room, { openid: 'p' + i, nickname: 'P' + i, avatar: '', isBot: false })
    }
    engine.startGame(room, { now: 0, rand: Math.random })
    return room
  }

  function expectGameError(fn, msg) {
    let threw = false
    try { fn() } catch (e) { threw = e.isGameError === true }
    assert(threw, msg)
  }

  function otherSeatsNoClaim(room, avoidIdx) {
    // 把另外三家手牌换成中张筒/条，保证他们碰/杠不了特定字张
    const fill = [13, 13, 14, 14, 15, 15, 16, 16, 17, 17, 18, 18, 19]
    for (const s of [0, 1, 2, 3]) {
      if (s !== avoidIdx) room.state.hands[s] = T(...fill)
    }
  }

  const ctx0 = { now: 1000, rand: Math.random }

  // 1) 未亮牌不能自摸（摸到能胡的牌也只能亮牌或打出）
  {
    const room = mkRoom()
    room.state.hands[0] = T(9, 9, 9, 10, 11, 12, 13, 14, 15, 6, 6, 6).concat([4, 5]) // 111筒234筒567筒777万+2万×2
    room.state.drawnTile = 5
    expectGameError(() => engine.applyAction(room, 0, { type: 'zimo' }, ctx0), '未亮牌不应能自摸')
  }

  // 2) 亮牌流程：亮出 → 亮牌那张不能打 → 合法弃牌完成锁定
  //（注：胡牌形打掉任一张后重摸该张仍可成牌，故亮牌回合的弃牌必然保持听牌）
  {
    const room = mkRoom()
    room.state.hands[0] = T(9, 9, 9, 10, 11, 12, 13, 14, 15, 6, 6, 6).concat([4, 5])
    room.state.drawnTile = 5
    engine.applyAction(room, 0, { type: 'liang', tile: 5 }, ctx0)
    assert(room.state.liang === 5, '亮牌后应处于待弃牌状态')
    expectGameError(() => engine.applyAction(room, 0, { type: 'discard', tile: 5 }, ctx0), '亮出的牌不应能打出')
    assert(room.state.liang === 5, '被拒的弃牌不应影响待弃牌状态')
    engine.applyAction(room, 0, { type: 'discard', tile: 4 }, ctx0) // 打另一张 2万 副本，单钓锁定
    assert(room.state.declared[0] && room.state.declared[0].idx === 1, '应完成亮牌锁定 2万')
    assert(room.state.liang == null, '待弃牌状态应清除')
    assert(!room.state.declared[1] && !room.state.declared[2] && !room.state.declared[3], '其他家不应被误锁定')
  }

  // 3) 听牌后别人打出要胡的牌：没有点炮也没有碰，直接轮到下家
  {
    const room = mkRoom()
    room.state.hands[0] = T(9, 9, 9, 10, 11, 12, 13, 14, 15, 6, 6, 6).concat(T(1))
    room.state.declared[0] = { tile: core.anyTileOfIndex(1), idx: 1 }
    otherSeatsNoClaim(room, 0)
    room.state.turn = 1
    room.state.phase = 'discard'
    room.state.hands[1][0] = core.anyTileOfIndex(1) // 2万
    room.state.drawnTile = null
    engine.applyAction(room, 1, { type: 'discard', tile: core.anyTileOfIndex(1) }, ctx0)
    assert(room.state.phase === 'discard' && room.state.turn === 2 && room.state.drawnTile != null,
      '打出 2万 后不应形成任何抢牌（无点炮/碰），应轮到下家摸牌')
  }

  // 4) 听牌后明杠不改变要胡的牌 → 允许；杠后补到要胡的牌 → 直接自摸胡
  {
    const room = mkRoom()
    room.state.hands[0] = T(9, 9, 9, 10, 11, 12, 13, 14, 15, 6, 6, 6).concat(T(1)) // 钓 2万
    room.state.declared[0] = { tile: core.anyTileOfIndex(1), idx: 1 }
    otherSeatsNoClaim(room, 0)
    room.state.turn = 1
    room.state.phase = 'discard'
    room.state.hands[1][0] = core.anyTileOfIndex(6) // 7万
    room.state.drawnTile = null
    room.state.wall.push(core.anyTileOfIndex(1)) // 墙尾放 2万：杠后补牌就是它
    engine.applyAction(room, 1, { type: 'discard', tile: core.anyTileOfIndex(6) }, ctx0)
    assert(room.state.phase === 'claim' && room.state.claim, '应进入抢牌阶段')
    const o = engine.myClaimOptions(room, 0)
    assert(o && o.gang && !o.peng, '听牌后应只能杠不能碰')
    engine.applyAction(room, 0, { type: 'gang' }, ctx0)
    assert(room.state.melds[0].length === 1 && room.state.melds[0][0].type === 'gang', '应完成明杠')
    const o2 = engine.myTurnOptions(room, 0)
    assert(o2 && o2.zimo, '杠后补到要胡的牌应可自摸')
    engine.applyAction(room, 0, { type: 'zimo' }, ctx0)
    assert(room.state.phase === 'over' && room.state.result && room.state.result.winType === 'zimo',
      '杠上自摸应胡牌')
  }

  // 5) 听牌后明杠补牌不是要胡的牌 → 打出补牌，锁定不变
  {
    const room = mkRoom()
    room.state.hands[0] = T(9, 9, 9, 10, 11, 12, 13, 14, 15, 6, 6, 6).concat(T(1))
    room.state.declared[0] = { tile: core.anyTileOfIndex(1), idx: 1 }
    otherSeatsNoClaim(room, 0)
    room.state.turn = 1
    room.state.phase = 'discard'
    room.state.hands[1][0] = core.anyTileOfIndex(6)
    room.state.drawnTile = null
    room.state.wall.push(core.anyTileOfIndex(13)) // 墙尾放 5筒：补牌不是要胡的 2万
    engine.applyAction(room, 1, { type: 'discard', tile: core.anyTileOfIndex(6) }, ctx0)
    engine.applyAction(room, 0, { type: 'gang' }, ctx0)
    const drawn = room.state.drawnTile
    expectGameError(() => engine.applyAction(room, 0, { type: 'discard', tile: core.anyTileOfIndex(1) }, ctx0),
      '听牌后打非刚摸的牌应被拒')
    engine.applyAction(room, 0, { type: 'discard', tile: drawn }, ctx0)
    assert(room.state.declared[0] && room.state.declared[0].idx === 1, '杠后仍应锁定 2万')
  }

  // 6) 听牌后暗杠会改变要胡的牌 → 拒绝
  {
    const room = mkRoom()
    // 111筒 234筒 567筒 + 4万×4 + 刚摸的 5筒；锁定 4万（单钓）
    room.state.hands[0] = T(9, 9, 9, 10, 11, 12, 13, 14, 15, 3, 3, 3, 3).concat(T(13))
    room.state.declared[0] = { tile: core.anyTileOfIndex(3), idx: 3 }
    room.state.drawnTile = core.anyTileOfIndex(13)
    room.state.turn = 0
    room.state.phase = 'discard'
    expectGameError(() => engine.applyAction(room, 0, { type: 'angang', tile: core.anyTileOfIndex(3) }, ctx0),
      '暗杠 4万 会改变要胡的牌，应被拒')
  }

  // 7) 亮牌后摸到要胡的牌 → 自摸胡，分数守恒
  {
    const room = mkRoom()
    room.state.hands[0] = T(9, 9, 9, 10, 11, 12, 13, 14, 15, 6, 6, 6, 1).concat([5])
    room.state.drawnTile = 5
    room.state.declared[0] = { tile: 4, idx: 1 }
    room.state.turn = 0
    room.state.phase = 'discard'
    engine.applyAction(room, 0, { type: 'zimo' }, ctx0)
    assert(room.state.phase === 'over' && room.state.result &&
      room.state.result.winner === 0 && room.state.result.winType === 'zimo', '自摸应胡牌')
    const sum = room.state.result.deltas.reduce((a, b) => a + b, 0)
    assert(sum === 0, '分数守恒，实际 ' + sum)
  }
}

// ---------- 杠补牌与流局线 ----------
console.log('== 杠与流局 ==')
{
  function mkRoom2() {
    const room = engine.createRoom(
      { openid: 'a', nickname: 'A', avatar: '', isBot: false }, { now: 0 })
    for (let i = 1; i < 4; i++) {
      engine.joinRoom(room, { openid: 'p' + i, nickname: 'P' + i, avatar: '', isBot: false })
    }
    engine.startGame(room, { now: 0, rand: Math.random })
    return room
  }
  function expectGameError2(fn, msg) {
    let threw = false
    try { fn() } catch (e) { threw = e.isGameError === true }
    assert(threw, msg)
  }
  // 无对子的中张填充手牌，保证特定弃牌不引发碰/杠
  const FILLER = [13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25]
  const ctx2 = { now: 1000, rand: Math.random }

  // 1) 杠后补牌从墙尾拿（最后一张）
  {
    const room = mkRoom2()
    room.state.hands[0] = T(9, 9, 9, 10, 11, 12, 13, 14, 15, 6, 6, 6).concat(T(1))
    for (const s of [1, 2, 3]) room.state.hands[s] = T(...FILLER)
    room.state.hands[1][0] = core.anyTileOfIndex(6) // 座位1持 7万 待打出
    room.state.turn = 1
    room.state.phase = 'discard'
    room.state.drawnTile = null
    const tailTile = core.anyTileOfIndex(21)
    room.state.wall = [core.anyTileOfIndex(13), tailTile]
    engine.applyAction(room, 1, { type: 'discard', tile: core.anyTileOfIndex(6) }, ctx2)
    engine.applyAction(room, 0, { type: 'gang' }, ctx2)
    assert(room.state.melds[0].length === 1 && room.state.melds[0][0].type === 'gang', '应完成明杠')
    assert(room.state.drawnTile === tailTile, '杠后补牌应是墙尾那张')
    assert(room.state.wall.length === 1, '墙应剩 1 张')
  }

  // 2) 默认流局线：墙剩 12 张时再摸牌即流局
  {
    const room = mkRoom2()
    for (const s of [0, 1, 2, 3]) room.state.hands[s] = T(...FILLER) // 无对子，保证弃牌不被碰/杠
    room.state.wall = T(...FILLER.slice(0, 12))
    room.state.turn = 0
    room.state.phase = 'discard'
    room.state.drawnTile = null
    engine.applyAction(room, 0, { type: 'discard', tile: room.state.hands[0][0] }, ctx2)
    assert(room.state.phase === 'over' && room.state.result && room.state.result.draw,
      '墙剩 12 张无人胡应流局')
  }

  // 3) 流局线随杠数 +2：一次杠后流局线 = 14，墙 15 张还能摸，14 张时流局
  {
    const room = mkRoom2()
    room.state.melds[0] = [{ type: 'gang', tile: core.anyTileOfIndex(6), from: 1 }]
    for (const s of [0, 1, 2, 3]) room.state.hands[s] = T(...FILLER)
    const WALL15 = [13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 9, 10]
    room.state.wall = T(...WALL15)
    room.state.turn = 0
    room.state.phase = 'discard'
    room.state.drawnTile = null
    engine.applyAction(room, 0, { type: 'discard', tile: room.state.hands[0][0] }, ctx2)
    assert(room.state.phase !== 'over' && room.state.drawnTile != null,
      '一次杠后墙 15 张应能摸牌')
    engine.applyAction(room, 1, { type: 'discard', tile: room.state.drawnTile }, ctx2)
    assert(room.state.phase === 'over' && room.state.result && room.state.result.draw,
      '一次杠后墙剩 14 张再摸应流局')
  }

  // 4) 开杠（碰后补杠）计分：被碰的人付
  {
    const room = mkRoom2()
    const z1 = core.anyTileOfIndex(9) // 一筒
    room.state.hands[0] = T(13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24).concat([z1, z1 + 2])
    room.state.drawnTile = z1 + 2
    room.state.melds[0] = [{ type: 'peng', tile: z1, from: 2 }]
    room.state.turn = 0
    room.state.phase = 'discard'
    room.state.wall = [core.anyTileOfIndex(20)]
    engine.applyAction(room, 0, { type: 'bugang', tile: z1 + 2 }, ctx2)
    assert(room.state.melds[0][0].type === 'bugang', '碰后补杠应转为开杠')
    assert(room.state.scores[0] === 1 && room.state.scores[2] === -1,
      '开杠应由被碰者付 1 分，实际 ' + JSON.stringify(room.state.scores))
  }
}

// ---------- 新规则：杠分 / 七小对 / 分解选择 / 第一圈 / 庄家 / 流局退分 ----------
console.log('== 新规则 ==')
{
  function mkRoom3() {
    const room = engine.createRoom(
      { openid: 'a', nickname: 'A', avatar: '', isBot: false }, { now: 0 })
    for (let i = 1; i < 4; i++) {
      engine.joinRoom(room, { openid: 'p' + i, nickname: 'P' + i, avatar: '', isBot: false })
    }
    engine.startGame(room, { now: 0, rand: Math.random })
    return room
  }
  function expectGameError3(fn, msg) {
    let threw = false
    try { fn() } catch (e) { threw = e.isGameError === true }
    assert(threw, msg)
  }
  const FILLER3 = [13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25]
  const ctx3 = { now: 1000, rand: Math.random }

  // 1) 明杠：打出者付 1
  {
    const room = mkRoom3()
    for (const s of [1, 2, 3]) room.state.hands[s] = T(...FILLER3)
    room.state.hands[0] = T(6, 6, 6, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22)
    room.state.hands[1][0] = core.anyTileOfIndex(6) // 座位1持 七万 待打出
    room.state.turn = 1
    room.state.phase = 'discard'
    room.state.drawnTile = null
    engine.applyAction(room, 1, { type: 'discard', tile: core.anyTileOfIndex(6) }, ctx3)
    engine.applyAction(room, 0, { type: 'gang' }, ctx3)
    assert(room.state.scores[0] === 1 && room.state.scores[1] === -1,
      '明杠应打出者付 1，实际 ' + JSON.stringify(room.state.scores))
  }

  // 2) 暗杠：三家各付 1（杠家 +3）
  {
    const room = mkRoom3()
    room.state.hands[0] = T(6, 6, 6, 6, 13, 14, 15, 16, 17, 18, 19, 20, 21).concat(T(22))
    room.state.drawnTile = core.anyTileOfIndex(22)
    room.state.turn = 0
    room.state.phase = 'discard'
    engine.applyAction(room, 0, { type: 'angang', tile: core.anyTileOfIndex(6) }, ctx3)
    assert(room.state.scores[0] === 3 && room.state.scores[1] === -1 &&
      room.state.scores[2] === -1 && room.state.scores[3] === -1,
      '暗杠应三家各付 1，实际 ' + JSON.stringify(room.state.scores))
  }

  // 3) 七小对自摸：每家 10 分（赢家 +30），不叠加特殊套
  {
    const room = mkRoom3()
    room.state.hands[0] = T(0, 0, 9, 9, 18, 18, 27, 27, 31, 31, 33, 33, 5).concat(T(5))
    room.state.drawnTile = core.anyTileOfIndex(5)
    room.state.declared[0] = { tile: core.anyTileOfIndex(5), idx: 5 }
    room.state.turn = 0
    room.state.phase = 'discard'
    engine.applyAction(room, 0, { type: 'zimo' }, ctx3)
    assert(room.state.result && room.state.result.winType === 'qidui', '应按七小对结算')
    assert(room.state.scores[0] === 30 && room.state.scores[1] === -10,
      '七小对应每家 10 分，实际 ' + JSON.stringify(room.state.scores))
  }

  // 4) 分解选择：不传 option 报错；传 option 按所选分解结算
  //（東南西+中中白+两顺+白白对：分解0=刻白白白+将中中 每家3；分解1=赖将中中白+将白白 每家4）
  {
    const room = mkRoom3()
    room.state.hands[0] = T(27, 28, 29, 31, 31, 33, 0, 1, 2, 9, 10, 11, 33, 33)
    room.state.drawnTile = core.anyTileOfIndex(33)
    room.state.declared[0] = { tile: core.anyTileOfIndex(33), idx: 33 }
    room.state.turn = 0
    room.state.phase = 'discard'
    expectGameError3(() => engine.applyAction(room, 0, { type: 'zimo' }, ctx3),
      '多种分解不选应报错')
    engine.applyAction(room, 0, { type: 'zimo', option: 1 }, ctx3)
    assert(room.state.result && room.state.result.per === 4 &&
      room.state.result.specials.includes('赖将') && room.state.result.specials.includes('纯风'),
      '选分解1应每家 4 分（纯风+赖将），实际 ' + JSON.stringify(room.state.result))
    assert(room.state.scores[0] === 12 && room.state.scores[1] === -4,
      '每家 4 分应赢家 +12，实际 ' + JSON.stringify(room.state.scores))
  }
  {
    const room = mkRoom3()
    room.state.hands[0] = T(27, 28, 29, 31, 31, 33, 0, 1, 2, 9, 10, 11, 33, 33)
    room.state.drawnTile = core.anyTileOfIndex(33)
    room.state.declared[0] = { tile: core.anyTileOfIndex(33), idx: 33 }
    room.state.turn = 0
    room.state.phase = 'discard'
    engine.applyAction(room, 0, { type: 'zimo', option: 0 }, ctx3)
    assert(room.state.result && room.state.result.per === 3,
      '选分解0应每家 3 分，实际 ' + JSON.stringify(room.state.result))
  }

  // 5) 第一圈同牌：三家首张弃牌全跟庄家 → 庄 -3、各家 +1
  {
    const room = mkRoom3()
    const X = core.anyTileOfIndex(26) // 九条（FILLER3 中没有，避免凑对被碰）
    for (const s of [0, 1, 2, 3]) room.state.hands[s] = T(...FILLER3)
    for (const s of [0, 1, 2, 3]) room.state.hands[s][0] = X
    room.state.turn = 0
    room.state.phase = 'discard'
    room.state.drawnTile = null
    for (const s of [0, 1, 2, 3]) {
      engine.applyAction(room, s, { type: 'discard', tile: X }, ctx3)
    }
    assert(room.state.firstCircleHit, '三家全跟首张应触发第一圈同牌')
    assert(room.state.scores[0] === -3 && room.state.scores[1] === 1 &&
      room.state.scores[2] === 1 && room.state.scores[3] === 1,
      '第一圈同牌应庄 -3、各家 +1，实际 ' + JSON.stringify(room.state.scores))
  }
  {
    const room = mkRoom3()
    const X = core.anyTileOfIndex(26)
    for (const s of [0, 1, 2, 3]) room.state.hands[s] = T(...FILLER3)
    for (const s of [0, 1, 2]) room.state.hands[s][0] = X
    room.state.turn = 0
    room.state.phase = 'discard'
    room.state.drawnTile = null
    for (const s of [0, 1, 2, 3]) {
      engine.applyAction(room, s, { type: 'discard', tile: room.state.hands[s][0] }, ctx3)
    }
    assert(!room.state.firstCircleHit, '两家跟不应触发')
    assert(room.state.scores.every(v => v === 0), '未触发不应有分数变动')
  }

  // 6) 庄家：庄家胡连庄 / 闲家胡轮庄（下一家）
  {
    const room = mkRoom3()
    room.state.hands[0] = T(9, 9, 9, 10, 11, 12, 13, 14, 15, 6, 6, 6, 1).concat(T(1))
    room.state.drawnTile = core.anyTileOfIndex(1)
    room.state.declared[0] = { tile: core.anyTileOfIndex(1), idx: 1 }
    room.state.turn = 0
    room.state.phase = 'discard'
    engine.applyAction(room, 0, { type: 'zimo' }, ctx3)
    assert(room.dealerSeat === 0 && room.dealerStreak === 2,
      '庄家胡应连庄，实际 ' + room.dealerSeat + '/' + room.dealerStreak)
    engine.startGame(room, ctx3)
    assert(room.state.dealer === 0 && room.state.dealerStreak === 2, '下一局庄家不变且连庄数 +1')
  }
  {
    const room = mkRoom3()
    room.state.hands[1] = T(9, 9, 9, 10, 11, 12, 13, 14, 15, 6, 6, 6, 1).concat(T(1))
    room.state.drawnTile = core.anyTileOfIndex(1)
    room.state.declared[1] = { tile: core.anyTileOfIndex(1), idx: 1 }
    room.state.turn = 1
    room.state.phase = 'discard'
    engine.applyAction(room, 1, { type: 'zimo' }, ctx3)
    assert(room.dealerSeat === 1 && room.dealerStreak === 1,
      '闲家胡应坐庄（胡家坐庄），实际 ' + room.dealerSeat + '/' + room.dealerStreak)
    // 胡家下一局先摸牌
    engine.startGame(room, ctx3)
    assert(room.state.dealer === 1 && room.state.turn === 1, '胡家坐庄后应先摸牌')
  }

  // 7) 流局：杠分/罚分退还归零 + 平局连庄
  {
    const room = mkRoom3()
    for (const s of [0, 1, 2, 3]) room.state.hands[s] = T(...FILLER3)
    room.state.scores = [3, -1, -1, -1] // 模拟本局已发生的杠分
    room.state.wall = T(...FILLER3.slice(0, 12))
    room.state.turn = 0
    room.state.phase = 'discard'
    room.state.drawnTile = null
    engine.applyAction(room, 0, { type: 'discard', tile: room.state.hands[0][0] }, ctx3)
    assert(room.state.result && room.state.result.draw, '应流局')
    assert(room.state.scores.every(v => v === 0), '流局应退还归零，实际 ' + JSON.stringify(room.state.scores))
    assert(room.dealerSeat === 0 && room.dealerStreak === 2, '平局应连庄')
    assert(room.state.result.refunded && room.state.result.refunded[0] === 3,
      '流局结果应记录退还明细')
  }

  // 8) 连续对局：最多 MAX_HANDS 局，累计分跨局持续，终局后拒绝开局
  {
    const room = engine.createRoom(
      { openid: 'a', nickname: 'A', avatar: '', isBot: false }, { now: 0 })
    for (let i = 1; i < 4; i++) {
      engine.joinRoom(room, { openid: 'p' + i, nickname: 'P' + i, avatar: '', isBot: false })
    }
    engine.startGame(room, { now: 1000, rand: Math.random })
    let lastDelta = [0, 0, 0, 0]
    for (let h = 1; h <= engine.RULE.MAX_HANDS; h++) {
      if (h > 1) engine.startGame(room, { now: h * 1000, rand: Math.random })
      const st = room.state
      for (const s of [0, 2, 3]) st.hands[s] = T(...FILLER3)
      st.hands[1] = T(9, 9, 9, 10, 11, 12, 13, 14, 15, 6, 6, 6, 1).concat(T(1))
      st.drawnTile = core.anyTileOfIndex(1)
      st.declared[1] = { tile: core.anyTileOfIndex(1), idx: 1 }
      st.turn = 1
      st.phase = 'discard'
      engine.applyAction(room, 1, { type: 'zimo' }, { now: h * 1000 + 1, rand: Math.random })
      assert(room.state.phase === 'over', '第 ' + h + ' 局应结束')
      lastDelta = room.state.scores.slice()
    }
    assert(room.gamesPlayed === engine.RULE.MAX_HANDS,
      '应打满 ' + engine.RULE.MAX_HANDS + ' 局，实际 ' + room.gamesPlayed)
    assert(room.finished === true, '打满后应标记 finished')
    assert(room.dissolveAt > 0, '终局应设定解散时刻')
    assert(room.scores[1] === lastDelta[1] * engine.RULE.MAX_HANDS,
      '胡牌方累计分应逐局叠加，实际 ' + JSON.stringify(room.scores))
    for (const s of [0, 2, 3]) {
      assert(room.scores[s] === lastDelta[s] * engine.RULE.MAX_HANDS, '付分方累计分应逐局叠加')
    }
    expectGameError3(() => engine.startGame(room, { now: 99999, rand: Math.random }),
      '打满后应拒绝再开局')
  }

  // 9) 对局暂停：有人离开 → 座位置空 + 全部冻结；补 AI 满员仍暂停；房主恢复
  {
    const room = mkRoom3()
    engine.leaveRoom(room, 2)
    assert(room.suspended === true, '对局中离开应暂停')
    assert(room.seats[2] === null, '离开者座位应置空')
    assert(engine.needsTick(room, 99999) === false, '暂停时不应驱动（超时托管冻结）')
    expectGameError3(() => engine.applyAction(room, 0, { type: 'discard', tile: room.state.hands[0][0] }, ctx3),
      '暂停中应拒绝出牌操作')
    engine.addBotSeat(room)
    assert(room.seats[2] && room.seats[2].isBot, '暂停时应可添加 AI 补位')
    assert(room.suspended === true, '补齐人数后仍应保持暂停，等房主手动恢复')
    engine.resumeRoom(room, { now: 2000 })
    assert(room.suspended === false, '恢复后应解除暂停')
    assert(room.state.turnDeadline > 2000, '恢复后行动计时应重开')
  }

  // 10) 被踢暂停 + 输码回归坐原座；房主离开转移；未开局离开不暂停
  {
    const room = mkRoom3()
    engine.kickSeat(room, 3, 'a')
    assert(room.suspended === true, '对局中被踢应暂停')
    assert(room.seats[3] === null, '被踢者座位应置空')
    const back = engine.joinRoom(room, { openid: 'p3', nickname: 'P3', avatar: '', isBot: false }, 'manual')
    assert(back === 3, '被踢者输码回归应坐回原座，实际 ' + back)
  }
  {
    const room = engine.createRoom(
      { openid: 'a', nickname: 'A', avatar: '', isBot: false }, { now: 0 })
    for (let i = 1; i < 4; i++) {
      engine.joinRoom(room, { openid: 'p' + i, nickname: 'P' + i, avatar: '', isBot: false })
    }
    engine.leaveRoom(room, 0)
    assert(room.ownerSeat === 1, '房主离开应转移给真人，实际 ' + room.ownerSeat)
    assert(!room.suspended, '未开局离开不应暂停')
    const back = engine.joinRoom(room, { openid: 'a', nickname: 'A', avatar: '', isBot: false })
    assert(back === 0, '离开者回归应坐回原座，实际 ' + back)
  }
}

// ---------- 全机器人对局模拟 ----------
console.log('== 模拟对局 ==')
const GAMES = Number(process.argv[2] || 200)
let huCount = 0, drawCount = 0, zimo = 0, dianpao = 0, qianggang = 0, qidui = 0
let maxTicks = 0
let gangs = 0

function checkInvariant(room) {
  const st = room.state
  const zones = { wall: st.wall }
  for (let s = 0; s < 4; s++) {
    zones['hand' + s] = st.hands[s]
    zones['discard' + s] = st.discards[s]
    zones['meld' + s] = st.melds[s].map(m => m.tile)
  }
  let total = 0
  const seen = new Map()
  for (const name of Object.keys(zones)) {
    for (const t of zones[name]) {
      total++
      if (seen.has(t)) {
        throw new Error('牌 id 重复: id=' + t + '(' + core.tileName(t) + ') 出现在 ' +
          seen.get(t) + ' 和 ' + name + ' | melds=' + JSON.stringify(st.melds))
      }
      seen.set(t, name)
    }
  }
  // 副露里每张 meld.tile 只代表 1 张，其余 peng 补 2 张、杠补 3 张
  for (let s = 0; s < 4; s++) {
    for (const m of st.melds[s]) total += m.type === 'peng' ? 2 : 3
  }
  // 这两张牌不在任何 zone 里，但确实存在：
  // 抢杠等待期：待抢的牌已离开补杠者手牌、尚未归赢家
  if (st.phase === 'claim' && st.claim && st.claim.rob) total++
  // 点炮/抢杠胡结算后：胡的那张牌在赢家手里（引擎未实际移入）
  if (st.phase === 'over' && st.result && !st.result.draw &&
      st.result.winType !== 'zimo' && st.result.winType !== 'qidui') total++
  // 注：被副露吸收的手牌副本 id 不再出现在任何区，故不能断言 seen.size === 136；
  // 总数守恒 + 无重复（上方查重抛错）即为完整校验
  if (total !== 136) throw new Error('牌数不守恒: ' + total)
  const sum = st.scores.reduce((a, b) => a + b, 0)
  if (sum !== 0) throw new Error('分数不守恒: ' + sum)
  if (st.phase !== 'over' && st.drawnTile != null && st.hands[st.turn].indexOf(st.drawnTile) < 0) {
    throw new Error('drawnTile 不在当前玩家手里')
  }
}

for (let g = 0; g < GAMES; g++) {
  const room = engine.createRoom(
    { openid: 'bot_0', nickname: 'AI·阿福', avatar: '', isBot: true }, { now: 0 })
  for (let i = 1; i < 4; i++) engine.addBotSeat(room)
  engine.startGame(room, { now: 0, rand: Math.random })
  let now = 0
  let ticks = 0
  while (room.state.phase !== 'over') {
    now += 250
    engine.applyAction(room, 0, { type: 'tick' }, { now: now, rand: Math.random })
    checkInvariant(room)
    if (++ticks > 6000) throw new Error('第 ' + g + ' 局超时未结束，疑似死循环')
  }
  checkInvariant(room)
  maxTicks = Math.max(maxTicks, ticks)
  const r = room.state.result
  if (r.draw) drawCount++
  else {
    huCount++
    if (r.winType === 'zimo') zimo++
    else if (r.winType === 'qidui') qidui++
    else if (r.winType === 'qianggang') qianggang++
    else dianpao++
  }
  for (const s of [0, 1, 2, 3]) for (const m of room.state.melds[s]) if (m.type !== 'peng') gangs++
}

console.log('局数: ' + GAMES +
  ' | 胡牌: ' + huCount + '（自摸 ' + zimo + ' / 七小对 ' + qidui + ' / 点炮 ' + dianpao + ' / 抢杠 ' + qianggang + '）' +
  ' | 流局: ' + drawCount +
  ' | 杠次数: ' + gangs +
  ' | 单局最长 tick: ' + maxTicks)

if (huCount === 0) {
  failures++
  console.error('  ✗ 一局胡牌都没有，胡牌判断或流程可能有问题')
}

// ---------- 双"真人"客户端模拟（走客户端同款公开接口） ----------
console.log('== 双真人接口模拟 ==')
const botAi = require('../js/mahjong/bot.js')

function humanAct(room, seat, ctx) {
  const st = room.state
  if (st.phase === 'claim') {
    const o = engine.myClaimOptions(room, seat)
    if (o) {
      if (o.gang && Math.random() < 0.6) return { type: 'gang' }
      if (o.peng && Math.random() < 0.5) return { type: 'peng' }
      return { type: 'pass' }
    }
    return { type: 'tick' }
  }
  if (st.phase === 'discard' && st.turn === seat) {
    const o = engine.myTurnOptions(room, seat)
    if (o && o.liangPending) {
      // 完成报听：打一张出去仍听牌的
      const t = botAi.botDeclareDiscard(st.hands[seat], st.melds[seat], st.liang, Math.random)
      return t != null ? { type: 'discard', tile: t } : { type: 'tick' }
    }
    if (o && o.zimo) {
      // 多种分解：模拟真人点自摸胡 → 选得分最高的一种（超时兜底同款）
      const bs = o.shapes || []
      let bi = 0
      for (let zi = 1; zi < bs.length; zi++) {
        if (bs[zi].per > bs[bi].per) bi = zi
      }
      return bs.length ? { type: 'zimo', option: bi } : { type: 'zimo' }
    }
    if (o && o.liang != null) return { type: 'liang', tile: o.liang }
    if (o && o.angang != null && Math.random() < 0.8) return { type: 'angang', tile: o.angang }
    if (o && o.bugang != null && Math.random() < 0.5) return { type: 'bugang', tile: o.bugang }
    if (st.declared[seat]) return { type: 'discard', tile: st.drawnTile } // 听牌后只能打刚摸的
    return { type: 'discard', tile: botAi.botChooseDiscard(st.hands[seat], st.melds[seat], Math.random) }
  }
  return { type: 'tick' }
}

const HUMAN_GAMES = Number(process.argv[3] || 100)
let hHu = 0
for (let g = 0; g < HUMAN_GAMES; g++) {
  const room = engine.createRoom(
    { openid: 'me', nickname: '真人甲', avatar: '', isBot: false }, { now: 0 })
  engine.joinRoom(room, { openid: 'p1', nickname: '真人乙', avatar: '', isBot: false })
  engine.addBotSeat(room)
  engine.addBotSeat(room)
  engine.startGame(room, { now: 0, rand: Math.random })
  let now = 0
  let ticks = 0
  while (room.state.phase !== 'over') {
    now += 300
    const ctx = { now: now, rand: Math.random }
    // 两个真人轮流尝试行动（引擎会校验时机）
    engine.applyAction(room, 0, humanAct(room, 0, ctx), ctx)
    if (room.state.phase === 'over') break
    engine.applyAction(room, 1, humanAct(room, 1, ctx), ctx)
    checkInvariant(room)
    if (++ticks > 6000) throw new Error('双真人第 ' + g + ' 局超时未结束')
  }
  checkInvariant(room)
  if (!room.state.result.draw) hHu++
}

console.log('双真人对局: ' + HUMAN_GAMES + ' 局，胡牌 ' + hHu + ' 局')
if (hHu === 0) {
  failures++
  console.error('  ✗ 双真人局也一局没胡，真人操作路径可能有问题')
}

// ---------- 单机节奏模式模拟（复现本地适配器：paced + needsTick 驱动） ----------
console.log('== 单机节奏模式模拟 ==')
const PACED_GAMES = Number(process.argv[4] || 100)
let pacedHu = 0
for (let g = 0; g < PACED_GAMES; g++) {
  const room = engine.createRoom(
    { openid: 'bot_0', nickname: 'AI·阿福', avatar: '', isBot: true }, { now: 0 })
  for (let i = 1; i < 4; i++) engine.addBotSeat(room)
  engine.startGame(room, { now: 0, rand: Math.random, paced: true })
  let now = 0
  let ticks = 0
  while (room.state.phase !== 'over') {
    now += 300
    // 与 LocalAdapter 相同的驱动方式：只在 needsTick 时发 tick
    if (engine.needsTick(room, now)) {
      engine.applyAction(room, 0, { type: 'tick' }, { now: now, rand: Math.random, paced: true })
    }
    checkInvariant(room)
    if (++ticks > 20000) {
      throw new Error('节奏模式第 ' + g + ' 局卡死：phase=' + room.state.phase +
        ' claim=' + JSON.stringify(room.state.claim))
    }
  }
  checkInvariant(room)
  if (!room.state.result.draw) pacedHu++
}
console.log('节奏模式对局: ' + PACED_GAMES + ' 局，胡牌 ' + pacedHu + ' 局')
if (pacedHu === 0) {
  failures++
  console.error('  ✗ 节奏模式一局没胡，驱动逻辑可能有问题')
}

if (failures > 0) {
  console.error('共 ' + failures + ' 处失败')
  process.exit(1)
}
console.log('全部通过 ✓')
