/**
 * 全链路模拟：连续 10 局 + 胡家坐庄 + 中途退出暂停/重进/补位/恢复。
 * node tools/flow-check.js
 */
const engine = require('../js/mahjong/engine.js')
const core = require('../js/mahjong/core.js')

let failures = 0
function assert(cond, msg) {
  if (!cond) { failures++; console.error('  ✗ ' + msg) }
}

const ctx = now => ({ now: now, rand: Math.random })

function mkPlayer(openid) {
  return { openid: openid, nickname: openid, avatar: '', isBot: false }
}

// 模拟云函数动作（与 index.js 行为一致）
function act(room, action, openid) {
  switch (action.op) {
    case 'join': return engine.joinRoom(room, mkPlayer(openid), action.via)
    case 'leave': return engine.leaveRoom(room, engine.seatOfOpenid(room, openid))
    case 'kick': return engine.kickSeat(room, action.seat, openid)
    case 'addBot': return engine.addBotSeat(room)
    case 'start':
    case 'next': return engine.startGame(room, ctx(action.now))
    case 'resume': return engine.resumeRoom(room, ctx(action.now))
    case 'tick': return engine.applyAction(room, 0, { type: 'tick' }, ctx(action.now))
  }
}

console.log('== 全链路：胡家坐庄 ==')
{
  const room = engine.createRoom(mkPlayer('A'), ctx(0))
  engine.joinRoom(room, mkPlayer('B'), 'card')
  engine.joinRoom(room, mkPlayer('C'), 'card')
  engine.joinRoom(room, mkPlayer('D'), 'card')
  engine.startGame(room, ctx(1000))
  assert(room.state.turn === 0 && room.state.dealer === 0, '创建者（座位0）首局庄且先摸牌')
  // 让座位 3 胡牌 → 下一局座位 3 坐庄
  const st = room.state
  for (const s of [0, 1, 2]) st.hands[s] = T(13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25)
  st.hands[3] = T(9, 9, 9, 10, 11, 12, 13, 14, 15, 6, 6, 6, 1).concat(T(1))
  st.drawnTile = core.anyTileOfIndex(1)
  st.declared[3] = { tile: core.anyTileOfIndex(1), idx: 1 }
  st.turn = 3
  st.phase = 'discard'
  engine.applyAction(room, 3, { type: 'zimo' }, ctx(2000))
  assert(room.dealerSeat === 3, '胡家坐庄：座位3胡了应成为下一局庄')
  engine.startGame(room, ctx(3000))
  assert(room.state.turn === 3 && room.state.dealer === 3, '胡家下一局先摸牌')
  // 再让庄家（座位3）胡 → 连庄
  const st2 = room.state
  for (const s of [0, 1, 2]) st2.hands[s] = T(13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25)
  st2.hands[3] = T(9, 9, 9, 10, 11, 12, 13, 14, 15, 6, 6, 6, 1).concat(T(1))
  st2.drawnTile = core.anyTileOfIndex(1)
  st2.declared[3] = { tile: core.anyTileOfIndex(1), idx: 1 }
  st2.turn = 3
  st2.phase = 'discard'
  engine.applyAction(room, 3, { type: 'zimo' }, ctx(4000))
  assert(room.dealerSeat === 3 && room.dealerStreak === 2, '庄家连胡应连庄（streak=2）')

  console.log('== 全链路：中途退出 → 暂停 → 重进坐回 → 补AI → 恢复 ==')
  // 开第 3 局（座位 3 庄），对局进行中 C 退出
  engine.startGame(room, ctx(4500))
  assert(room.state.phase !== 'over', '第 3 局应进行中')
  engine.leaveRoom(room, engine.seatOfOpenid(room, 'C'))
  assert(room.suspended === true, '对局中退出应暂停')
  assert(room.seats[2] === null, '座位应置空')
  assert(engine.needsTick(room, 999999) === false, '暂停时超时托管冻结')
  // C 重进（点分享卡片）→ 坐回原座
  const seat = engine.joinRoom(room, mkPlayer('C'), 'card')
  assert(seat === 2, 'C 应坐回原座位 2，实际 ' + seat)
  assert(room.suspended === true, '人齐后仍暂停，等房主手动恢复')
  // 未恢复时不能打牌
  let threw = false
  try { engine.applyAction(room, 0, { type: 'discard', tile: room.state.hands[0][0] }, ctx(5000)) } catch (e) { threw = e.isGameError }
  assert(threw, '暂停中操作应被拒')
  // 房主恢复
  engine.resumeRoom(room, ctx(5000))
  assert(room.suspended === false, '房主恢复后解除暂停')
}

console.log('== 全链路：10 局打满 → finished ==')
{
  const room = engine.createRoom(mkPlayer('A'), ctx(0))
  for (const p of ['B', 'C', 'D']) engine.joinRoom(room, mkPlayer(p), 'card')
  engine.startGame(room, ctx(1000))
  for (let h = 1; h <= engine.RULE.MAX_HANDS; h++) {
    if (h > 1) engine.startGame(room, ctx(h * 1000))
    // 轮流让不同座位胡（覆盖胡家坐庄的庄位流转）
    const winner = h % 4
    const st = room.state
    for (const s of [0, 1, 2, 3]) {
      if (s !== winner) st.hands[s] = T(13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25)
    }
    st.hands[winner] = T(9, 9, 9, 10, 11, 12, 13, 14, 15, 6, 6, 6, 1).concat(T(1))
    st.drawnTile = core.anyTileOfIndex(1)
    st.declared[winner] = { tile: core.anyTileOfIndex(1), idx: 1 }
    st.turn = winner
    st.phase = 'discard'
    engine.applyAction(room, winner, { type: 'zimo' }, ctx(h * 1000 + 1))
  }
  assert(room.gamesPlayed === 10, '应正好打满 10 局，实际 ' + room.gamesPlayed)
  assert(room.finished === true, '第 10 局后应 finished')
  assert(engine.needsTick(room, 0) === false, '终局不再需要驱动')
  let threw = false
  try { engine.startGame(room, ctx(99999)) } catch (e) { threw = e.isGameError }
  assert(threw, '第 11 局应被拒绝（不会循环开新局）')
  // 累计分零和
  const sum = room.scores.reduce((a, b) => a + b, 0)
  assert(sum === 0, '累计分零和，实际 ' + JSON.stringify(room.scores))
  // 中途暂停不影响累计
  console.log('  累计分: ' + JSON.stringify(room.scores))
}

console.log('== 全链路：房主自己退出 → 房主转移 → 新房主恢复 ==')
{
  const room = engine.createRoom(mkPlayer('A'), ctx(0))
  for (const p of ['B', 'C', 'D']) engine.joinRoom(room, mkPlayer(p), 'card')
  engine.startGame(room, ctx(1000))
  assert(room.ownerSeat === 0, '创建者是房主')
  engine.leaveRoom(room, 0) // 房主对局中退出
  assert(room.suspended === true, '房主退出应暂停')
  assert(room.ownerSeat === 1, '房主应转移给真人，实际 ' + room.ownerSeat)
  assert(room.seats[0] === null, '房主座位应置空')
  engine.addBotSeat(room) // 补 AI 到座位 0
  assert(room.seats[0] && room.seats[0].isBot, '补 AI 成功')
  engine.resumeRoom(room, ctx(2000)) // 新房主（座位1，B）恢复
  assert(room.suspended === false, '新房主可恢复')
  // 原房主回来：坐回座位 0（AI 占着 → 顶替）
  const seat = engine.joinRoom(room, mkPlayer('A'), 'card')
  assert(seat === 0, '原房主回来应顶替 AI 坐回座位 0，实际 ' + seat)
}

console.log('== 全链路：流局连庄 + 胡家坐庄混合 ==')
{
  const room = engine.createRoom(mkPlayer('A'), ctx(0))
  for (const p of ['B', 'C', 'D']) engine.joinRoom(room, mkPlayer(p), 'card')
  engine.startGame(room, ctx(1000))
  // 流局：庄家继续
  const st = room.state
  st.wall = T(13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25)
  for (const s of [0, 1, 2, 3]) st.hands[s] = T(...[13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25])
  st.turn = 0
  st.phase = 'discard'
  st.drawnTile = null
  engine.applyAction(room, 0, { type: 'discard', tile: st.hands[0][0] }, ctx(2000))
  // 牌墙耗到流局线 → 流局（或等 tick 驱动）
  let guard = 0
  while (room.state.phase !== 'over' && guard++ < 500) {
    engine.applyAction(room, 0, { type: 'tick' }, ctx(2000 + guard * 70000))
  }
  assert(room.state.phase === 'over' && room.state.result.draw, '应流局')
  assert(room.dealerSeat === 0, '流局应连庄')
}

function T(...idx) { return idx.map(i => core.anyTileOfIndex(i)) }

if (failures) {
  console.error('共 ' + failures + ' 处失败')
  process.exit(1)
}
console.log('全链路模拟全部通过 ✓')
