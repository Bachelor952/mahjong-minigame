/**
 * 机器人 AI：出牌选择与碰/杠决策（启发式）
 * 纯 JS，与引擎一起被云函数复用（CommonJS）
 */

var core = require('./core.js')

/**
 * 选一张牌打出：保留对子/刻子与相邻张，先打孤张字牌、边张
 * @param {number[]} hand 手牌（3n+2 张，含刚摸的）
 * @returns {number} 牌 id
 */
function botChooseDiscard(hand, melds, rand) {
  var counts = core.toCounts(hand)
  var value = new Array(34).fill(0)
  // 字牌搭子统计：几种风、几种箭牌、几种 1、几种 9（用于纯风/赖将/一九混搭估值）
  var windKinds = 0
  var dragonKinds = 0
  var onesKinds = 0
  var ninesKinds = 0
  for (var w = 27; w <= 30; w++) if (counts[w] > 0) windKinds++
  for (var d = 31; d <= 33; d++) if (counts[d] > 0) dragonKinds++
  for (var s = 0; s < 3; s++) {
    if (counts[s * 9] > 0) onesKinds++
    if (counts[s * 9 + 8] > 0) ninesKinds++
  }
  for (var i = 0; i < 34; i++) {
    if (counts[i] === 0) continue
    var v = 0
    if (counts[i] >= 2) v += 1 + counts[i]
    var suit = Math.floor(i / 9)
    var rank = i % 9
    if (suit <= 2) {
      if (rank > 0 && counts[i - 1] > 0) v += 2
      if (rank < 8 && counts[i + 1] > 0) v += 2
      if (rank > 1 && counts[i - 2] > 0) v += 1
      if (rank < 7 && counts[i + 2] > 0) v += 1
      if (rank === 0 || rank === 8) {
        // 一九牌：一九混搭（两个1+一个9 / 一个1+两个9）价值
        var oppKinds = rank === 0 ? ninesKinds : onesKinds
        var sameKinds = rank === 0 ? onesKinds : ninesKinds
        if (oppKinds >= 1) v += 2                          // 一九各一，任一同/异类都能进张
        else if (counts[i] >= 2 || sameKinds >= 2) v += 0.5 // 一九对或两个同类，等异类成套
        else v -= 1                                        // 孤张边牌照旧
      } else if (rank === 1 || rank === 7) v -= 0.5
    } else if (counts[i] >= 2) {
      // 字牌对：除碰/将外，纯风、赖将还能拆出成套搭子
      if (i <= 30 && windKinds >= 3) v += 1
      else if (i >= 31 && dragonKinds >= 2) v += 1
    } else {
      // 单张字牌：能凑纯风/赖将则留，孤张先打
      var partners = (i <= 30 ? windKinds : dragonKinds) - 1
      if (i <= 30 && partners >= 2) v += 2      // 已有另外两种风，纯风套可成
      else if (partners >= 1) v += 0.5          // 风两面 / 箭牌搭子，等一张成套
      else v -= 2                               // 孤张字牌，先打
    }
    value[i] = v
  }
  var random = rand || Math.random
  var best = []
  var bestV = Infinity
  var seen = {}
  for (var k = 0; k < hand.length; k++) {
    var idx = core.countIndex(hand[k])
    if (seen[idx]) continue
    seen[idx] = true
    var vv = value[idx] + random() * 0.05
    if (vv < bestV - 1e-9) {
      bestV = vv
      best = [hand[k]]
    } else if (vv <= bestV + 1e-9) {
      best.push(hand[k])
      bestV = Math.min(bestV, vv)
    }
  }
  return best[Math.floor(random() * best.length)]
}

/**
 * 亮牌后选弃牌：打出去必须仍听牌，并让进张（听的种类）尽量多
 * @returns {number} 牌 id，找不到保持听牌的打法时返回 null
 */
function botDeclareDiscard(hand, melds, lockedTile, rand) {
  var best = null
  var tried = {}
  for (var i = 0; i < hand.length; i++) {
    var id = hand[i]
    if (id === lockedTile) continue
    var idx = core.countIndex(id)
    if (tried[idx]) continue
    tried[idx] = true
    var rest = hand.slice()
    rest.splice(rest.indexOf(id), 1)
    var waits = core.tingTiles(rest, melds.length)
    if (waits.length === 0) continue
    if (!best || waits.length > best.waits) best = { tile: id, waits: waits.length }
  }
  return best ? best.tile : null
}

/**
 * 抢牌决策：能明杠就杠（有分拿且有补牌）；碰则要求手里还有别的对子或已成型的面子
 * @returns 'peng' | 'gang' | null
 */
function botClaimAction(hand, melds, tile, rand) {
  if (core.canMingGang(hand, tile)) return 'gang'
  if (!core.canPeng(hand, tile)) return null
  var counts = core.toCounts(hand)
  var tileIdx = core.countIndex(tile)
  var otherPairs = 0
  for (var i = 0; i < 34; i++) {
    if (i !== tileIdx && counts[i] >= 2) otherPairs += Math.floor(counts[i] / 2)
  }
  if (otherPairs >= 1 || countCompleteSets(hand) >= 2) return 'peng'
  return null
}

/** 贪心数一数手里已成型的刻子/顺子/纯风套/赖将套/一九混搭套 */
function countCompleteSets(hand) {
  var c = core.toCounts(hand)
  var sets = 0
  for (var i = 0; i < 27; i++) {
    while (c[i] >= 3) {
      c[i] -= 3
      sets++
    }
  }
  for (var s = 0; s < 3; s++) {
    for (var r = 0; r + 2 < 9; r++) {
      var idx = s * 9 + r
      while (c[idx] > 0 && c[idx + 1] > 0 && c[idx + 2] > 0) {
        c[idx]--
        c[idx + 1]--
        c[idx + 2]--
        sets++
      }
    }
  }
  // 纯风：剩余的风里每三种不同组成一套
  var winds = []
  for (var w = 27; w <= 30; w++) if (c[w] > 0) winds.push(w)
  while (winds.length >= 3) {
    for (var t = 0; t < 3; t++) c[winds[t]]--
    sets++
    winds = []
    for (var w2 = 27; w2 <= 30; w2++) if (c[w2] > 0) winds.push(w2)
  }
  // 赖将：某箭牌两张 + 另一箭牌一张
  for (var d1 = 31; d1 <= 33; d1++) {
    while (c[d1] >= 2) {
      var partner = -1
      for (var d2 = 31; d2 <= 33; d2++) {
        if (d2 !== d1 && c[d2] > 0) { partner = d2; break }
      }
      if (partner < 0) break
      c[d1] -= 2
      c[partner]--
      sets++
    }
  }
  // 一九混搭：剩余的 1 和 9 按「两个1+一个9 / 一个1+两个9」贪心配套（1、9 各自可跨花色）
  var oneCnt = c[0] + c[9] + c[18]
  var nineCnt = c[8] + c[17] + c[26]
  while (oneCnt >= 2 && nineCnt >= 1 && (oneCnt >= nineCnt || nineCnt < 2)) {
    oneCnt -= 2; nineCnt--; sets++
  }
  while (oneCnt >= 1 && nineCnt >= 2) {
    oneCnt--; nineCnt -= 2; sets++
  }
  return sets
}

module.exports = {
  botChooseDiscard: botChooseDiscard,
  botDeclareDiscard: botDeclareDiscard,
  botClaimAction: botClaimAction,
}
