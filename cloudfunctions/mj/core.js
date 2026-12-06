/**
 * 麻将核心：牌的定义、牌堆、胡牌判断
 * 纯 JS 模块，不依赖 wx API，可同时用于客户端与云函数（CommonJS）
 *
 * 牌的编码：
 *   id = suit * 36 + (rank - 1) * 4 + copy  (copy = 0..3)
 *   suit: 0=万 1=筒 2=条 3=字
 *   rank: 万/筒/条为 1..9；字牌为 1..7（东南西北中发白）
 *   共 3*36 + 28 = 136 张
 *
 * counts 数组（长度 34）用于胡牌判断：
 *   index = suit * 9 + (rank - 1)，字牌 suit=3 时 index = 27 + (rank - 1)
 *
 * 特殊规则「纯风赖将一九」（仅手牌内生效，碰/杠仍限三张相同的牌），计分按类封顶：
 *   纯风：东/南/西/北 任意三张完全不同的风可组成一副面子（如 东南西）；
 *         两张相同 + 一张不同的风（东东南）不算，三张相同走刻子
 *   赖将：中/发/白 三张箭牌，非 AAA 即算一套（中中白、中白白、中发白都算；
 *         仅限箭牌内部，中中五万、中中东风不算），三张相同走普通刻子
 *   一九混搭：一九牌（万/筒/条的 1 和 9）任意两张 1 + 一张 9（一一九）或
 *         一张 1 + 两张 9（一九九）可组成一副面子，花色不限（如 一万九万九筒）；
 *         全是 1（一一一）或全是 9（九九九）不算，三张相同仍走刻子
 *   七小对：门前清（无碰/杠副露）的 7 对即胡（4 张同牌算两对），不与三类特殊套叠加
 * 计分按「类」封顶：纯风/赖将/一九 每类最多 +1（两套同类也只 +1），最高每家 2+3=5。
 * 同一手牌可能有多种合法分解，winShapes 全部枚举出来，由玩家自选一种结算。
 */

var SUIT_NAMES = ['万', '筒', '条']
var NUM_CHARS = ['一', '二', '三', '四', '五', '六', '七', '八', '九']
var HONOR_CHARS = ['东', '南', '西', '北', '中', '发', '白']

// 一九混搭用的 counts 下标：三个花色的 1 与 9
var TERMINAL_ONES = [0, 9, 18]
var TERMINAL_NINES = [8, 17, 26]

function suitOf(id) {
  return Math.floor(id / 36)
}

function rankOf(id) {
  return Math.floor((id % 36) / 4) + 1
}

/** 牌的显示名，如 三万、七筒、发、白 */
function tileName(id) {
  var s = suitOf(id)
  var r = rankOf(id)
  if (s <= 2) return NUM_CHARS[r - 1] + SUIT_NAMES[s]
  return HONOR_CHARS[r - 1]
}

/** 全部 136 张牌的 id */
function createDeck() {
  var deck = []
  for (var i = 0; i < 136; i++) deck.push(i)
  return deck
}

/** Fisher-Yates 洗牌 */
function shuffle(arr, rand) {
  var random = rand || Math.random
  for (var i = arr.length - 1; i > 0; i--) {
    var j = Math.floor(random() * (i + 1))
    var t = arr[i]
    arr[i] = arr[j]
    arr[j] = t
  }
  return arr
}

function sortTiles(arr) {
  return arr.slice().sort(function (a, b) { return a - b })
}

/** id → counts 下标 */
function countIndex(id) {
  var s = suitOf(id)
  var r = rankOf(id)
  if (s <= 2) return s * 9 + (r - 1)
  return 27 + (r - 1)
}

/** counts 下标 → 对应任一牌 id（用于展示听牌） */
function anyTileOfIndex(idx) {
  if (idx < 27) return Math.floor(idx / 9) * 36 + (idx % 9) * 4
  return 108 + (idx - 27) * 4
}

/** 手牌数组 → 34 长度计数表 */
function toCounts(tiles) {
  var c = new Array(34).fill(0)
  for (var i = 0; i < tiles.length; i++) c[countIndex(tiles[i])]++
  return c
}

function isHonorIdx(idx) {
  return idx >= 27
}

/**
 * 胡牌判断：counts 能否分解为 need 个刻子/顺子 + 1 个对子
 * @param {number[]} counts 34 长度计数表（内部拷贝，不改原数组）
 * @param {number} need 还需要的面子数（总面子 4 - 已碰/杠数）
 */
function canDecompose(counts, need) {
  var c = counts.slice()
  return tryPair(c, need)
}

/** 贪心拆面子（展示排序的兜底，无完整分解时用）：刻子→顺子→纯风→赖将→一九混搭→对子 */
function greedyGroups(c, out) {
  var progress = true
  while (progress) {
    progress = false
    for (var i = 0; i < 34; i++) {
      if (c[i] === 0) continue
      if (c[i] >= 3) {
        c[i] -= 3
        out.push([i, i, i])
        progress = true
        continue
      }
      var suit = Math.floor(i / 9)
      var rank = i % 9
      if (suit <= 2 && rank <= 6 && c[i + 1] > 0 && c[i + 2] > 0) {
        c[i]--; c[i + 1]--; c[i + 2]--
        out.push([i, i + 1, i + 2])
        progress = true
        continue
      }
      if (i >= 27 && i <= 30) {
        var winds = []
        for (var w = 27; w <= 30; w++) if (w !== i && c[w] > 0) winds.push(w)
        if (winds.length >= 2) {
          c[i]--; c[winds[0]]--; c[winds[1]]--
          out.push([i, winds[0], winds[1]])
          progress = true
          continue
        }
      }
      if (i >= 31) {
        var did = false
        if (c[i] >= 2) {
          for (var d = 31; d <= 33; d++) {
            if (d !== i && c[d] > 0) {
              c[i] -= 2; c[d]--
              out.push([i, i, d])
              did = true
              break
            }
          }
        }
        if (!did) {
          for (var e = 31; e <= 33; e++) {
            if (e !== i && c[e] >= 2) {
              c[i]--; c[e] -= 2
              out.push([e, e, i])
              did = true
              break
            }
          }
        }
        if (!did) {
          // 中发白：三张全不同也算赖将
          var oth = []
          for (var o3 = 31; o3 <= 33; o3++) if (o3 !== i && c[o3] > 0) oth.push(o3)
          if (oth.length >= 2) {
            c[i]--; c[oth[0]]--; c[oth[1]]--
            out.push([i, oth[0], oth[1]])
            did = true
          }
        }
        if (did) { progress = true; continue }
      }
      if (suit <= 2 && (rank === 0 || rank === 8)) {
        var same = rank === 0 ? TERMINAL_ONES : TERMINAL_NINES
        var other = rank === 0 ? TERMINAL_NINES : TERMINAL_ONES
        var got = null
        for (var a = 0; a < 3 && !got; a++) {
          var pa = same[a]
          if (pa === i ? c[i] < 2 : c[pa] === 0) continue
          for (var b = 0; b < 3; b++) {
            if (c[other[b]] > 0) { got = [i, pa, other[b]]; break }
          }
        }
        for (var b2 = 0; b2 < 3 && !got; b2++) {
          var q1 = other[b2]
          if (c[q1] === 0) continue
          for (var b3 = b2; b3 < 3; b3++) {
            var q2 = other[b3]
            if (q1 === q2 ? c[q1] >= 2 : c[q2] > 0) { got = [i, q1, q2]; break }
          }
        }
        if (got) {
          for (var t = 0; t < 3; t++) c[got[t]]--
          out.push(got)
          progress = true
        }
      }
    }
  }
  for (var p = 0; p < 34; p++) {
    while (c[p] >= 2) {
      c[p] -= 2
      out.push([p, p])
    }
  }
}

/**
 * 展示排序：成套的牌（刻/顺/纯风/赖将/一九混搭/对子）排在一起，散张殿后。
 * 优先用完整的「面子+将」分解（听牌/胡牌形正好成组），否则贪心拆。
 * 不改原数组，返回新数组。
 */
function arrangeHand(tiles, meldCount) {
  var counts = toCounts(tiles)
  var need = Math.max(0, 4 - (meldCount || 0))
  var groups = []
  if (!tryPair(counts.slice(), need, groups)) {
    groups = []
    greedyGroups(counts, groups)
  }
  // 对子（将）放最后；面子组按各自最小下标排序，整体保持 万→筒→条→字 从小到大
  var setsG = []
  var pairsG = []
  for (var gi = 0; gi < groups.length; gi++) {
    (groups[gi].length === 2 ? pairsG : setsG).push(groups[gi])
  }
  setsG.sort(function (a, b) { return Math.min.apply(null, a) - Math.min.apply(null, b) })
  groups = setsG.concat(pairsG)
  // 下标 → 手里实际的牌 id（同下标多张按序取用）
  var pool = {}
  var sorted = sortTiles(tiles)
  for (var i = 0; i < sorted.length; i++) {
    var k = countIndex(sorted[i])
    if (!pool[k]) pool[k] = []
    pool[k].push(sorted[i])
  }
  var res = []
  for (var g = 0; g < groups.length; g++) {
    for (var t = 0; t < groups[g].length; t++) {
      res.push(pool[groups[g][t]].shift())
    }
  }
  for (var k2 = 0; k2 < 34; k2++) {
    while (pool[k2] && pool[k2].length) res.push(pool[k2].shift())
  }
  return res
}

function tryPair(c, need, out) {
  for (var i = 0; i < 34; i++) {
    if (c[i] >= 2) {
      c[i] -= 2
      if (out) out.push([i, i])
      if (trySets(c, need, out)) return true
      if (out) out.pop()
      c[i] += 2
    }
  }
  return false
}

function trySets(c, need, out) {
  if (need === 0) return c.every(function (v) { return v === 0 })
  var i = 0
  while (i < 34 && c[i] === 0) i++
  if (i === 34) return need === 0
  // 刻子
  if (c[i] >= 3) {
    c[i] -= 3
    if (out) out.push([i, i, i])
    if (trySets(c, need - 1, out)) return true
    if (out) out.pop()
    c[i] += 3
  }
  // 顺子（仅数牌，不越过同花色的 9）
  var suit = Math.floor(i / 9)
  var rank = i % 9
  if (suit <= 2 && rank <= 6 && c[i + 1] > 0 && c[i + 2] > 0) {
    c[i]--; c[i + 1]--; c[i + 2]--
    if (out) out.push([i, i + 1, i + 2])
    if (trySets(c, need - 1, out)) return true
    if (out) out.pop()
    c[i]++; c[i + 1]++; c[i + 2]++
  }
  // 纯风：三张完全不同的风组成一套（i 必是套中最小的风）
  if (i >= 27 && i <= 30) {
    for (var j = 27; j <= 30; j++) {
      if (j === i || c[j] === 0) continue
      for (var k = j + 1; k <= 30; k++) {
        if (k === i || c[k] === 0) continue
        c[i]--; c[j]--; c[k]--
        if (out) out.push([i, j, k])
        if (trySets(c, need - 1, out)) return true
        if (out) out.pop()
        c[i]++; c[j]++; c[k]++
      }
    }
  }
  // 赖将：三张箭牌非 AAA 即算（两张相同箭牌 + 一张不同箭牌、三张全不同都算）
  if (i >= 31) {
    // 形态一：两张 i + 一张其他箭牌
    if (c[i] >= 2) {
      for (var d = 31; d <= 33; d++) {
        if (d === i || c[d] === 0) continue
        c[i] -= 2; c[d]--
        if (out) out.push([i, i, d])
        if (trySets(c, need - 1, out)) return true
        if (out) out.pop()
        c[i] += 2; c[d]++
      }
    }
    // 形态二：一张 i + 两张其他箭牌
    for (var e = 31; e <= 33; e++) {
      if (e === i || c[e] < 2) continue
      c[i]--; c[e] -= 2
      if (out) out.push([e, e, i])
      if (trySets(c, need - 1, out)) return true
      if (out) out.pop()
      c[i]++; c[e] += 2
    }
    // 形态三：三张全不同（中发白）
    for (var f = 31; f <= 33; f++) {
      if (f === i || c[f] === 0) continue
      for (var g = f + 1; g <= 33; g++) {
        if (g === i || c[g] === 0) continue
        c[i]--; c[f]--; c[g]--
        if (out) out.push([i, f, g])
        if (trySets(c, need - 1, out)) return true
        if (out) out.pop()
        c[i]++; c[f]++; c[g]++
      }
    }
  }
  // 一九混搭：两张 1 + 一张 9（一一九）或一张 1 + 两张 9（一九九），花色不限；
  // 全是 1 / 全是 9 不算，三张相同仍走上面的刻子
  if (suit <= 2 && (rank === 0 || rank === 8)) {
    var same = rank === 0 ? TERMINAL_ONES : TERMINAL_NINES
    var other = rank === 0 ? TERMINAL_NINES : TERMINAL_ONES
    // 形态一：i + 一张同为一/九 + 一张异类（i 为 1 即一一九，i 为 9 即一九九）
    for (var a = 0; a < 3; a++) {
      var pa = same[a]
      if (pa === i ? c[i] < 2 : c[pa] === 0) continue
      for (var b = 0; b < 3; b++) {
        var pb = other[b]
        if (c[pb] === 0) continue
        c[i]--; c[pa]--; c[pb]--
        if (out) out.push([i, pa, pb])
        if (trySets(c, need - 1, out)) return true
        if (out) out.pop()
        c[i]++; c[pa]++; c[pb]++
      }
    }
    // 形态二：i + 两张异类（i 为 1 即一九九，i 为 9 即一一九）
    for (var b2 = 0; b2 < 3; b2++) {
      var q1 = other[b2]
      if (c[q1] === 0) continue
      for (var b3 = b2; b3 < 3; b3++) {
        var q2 = other[b3]
        if (q1 === q2 ? c[q1] < 2 : c[q2] === 0) continue
        c[i]--; c[q1]--; c[q2]--
        if (out) out.push([i, q1, q2])
        if (trySets(c, need - 1, out)) return true
        if (out) out.pop()
        c[i]++; c[q1]++; c[q2]++
      }
    }
  }
  return false
}

/** 七小对：14 张全为对子（4 张同牌算两对），仅门前清（无副露）可用 */
function isSevenPairsCounts(counts) {
  var total = 0
  for (var i = 0; i < 34; i++) {
    if (counts[i] % 2 !== 0) return false
    total += counts[i]
  }
  return total === 14
}

/** 某玩家能否胡（handTiles + winTile 组成完整牌型：标准形或七小对） */
function canWin(handTiles, winTile, meldCount) {
  var counts = toCounts(handTiles)
  counts[countIndex(winTile)]++
  if ((meldCount || 0) === 0 && isSevenPairsCounts(counts)) return true
  return canDecompose(counts, 4 - meldCount)
}

/** 整手牌（3n+2 张，含刚摸的）能否胡：标准形或七小对 */
function canWinHand(handTiles, meldCount) {
  var counts = toCounts(handTiles)
  if ((meldCount || 0) === 0 && isSevenPairsCounts(counts)) return true
  return canDecompose(counts, 4 - meldCount)
}

function isOneIdx(i) { return i < 27 && i % 9 === 0 }
function isNineIdx(i) { return i < 27 && i % 9 === 8 }

/** 一组面子的特殊类型；普通刻子/顺子返回 null */
function setSpecialType(s) {
  var a = s[0]
  var b = s[1]
  var d = s[2]
  if (a >= 27 && a <= 30) return a !== b ? '纯风' : null   // 三张不同的风（三张相同是刻子）
  if (a >= 31) return (a === b && b === d) ? null : '赖将' // 箭牌非 AAA 即赖将
  var one = isOneIdx(a) || isOneIdx(b) || isOneIdx(d)
  var nine = isNineIdx(a) || isNineIdx(b) || isNineIdx(d)
  if (!one || !nine) return null                            // 一九套须同时含 1 与 9
  return '一九'
}

/** 面子组合 → 去重后的特殊类型列表（每类封顶计 1：两套同类也只 +1） */
function cappedSpecialTypes(sets) {
  var names = ['纯风', '赖将', '一九']
  var types = []
  for (var t = 0; t < names.length; t++) {
    for (var s = 0; s < sets.length; s++) {
      if (setSpecialType(sets[s]) === names[t]) { types.push(names[t]); break }
    }
  }
  return types
}

/** 枚举 counts 的全部 n 面子组合（递归，恒取最小下标展开，天然不重不漏） */
function enumSets(c, need, cur, out) {
  if (need === 0) {
    for (var z = 0; z < 34; z++) if (c[z] !== 0) return
    out.push({ sets: cur.slice(), types: cappedSpecialTypes(cur) })
    return
  }
  var i = 0
  while (i < 34 && c[i] === 0) i++
  if (i === 34) return
  var suit = Math.floor(i / 9)
  var rank = i % 9
  // 刻子
  if (c[i] >= 3) {
    c[i] -= 3
    cur.push([i, i, i])
    enumSets(c, need - 1, cur, out)
    cur.pop()
    c[i] += 3
  }
  // 顺子
  if (suit <= 2 && rank <= 6 && c[i + 1] > 0 && c[i + 2] > 0) {
    c[i]--; c[i + 1]--; c[i + 2]--
    cur.push([i, i + 1, i + 2])
    enumSets(c, need - 1, cur, out)
    cur.pop()
    c[i]++; c[i + 1]++; c[i + 2]++
  }
  // 纯风
  if (i >= 27 && i <= 30) {
    for (var j = 27; j <= 30; j++) {
      if (j === i || c[j] === 0) continue
      for (var k = j + 1; k <= 30; k++) {
        if (k === i || c[k] === 0) continue
        c[i]--; c[j]--; c[k]--
        cur.push([i, j, k])
        enumSets(c, need - 1, cur, out)
        cur.pop()
        c[i]++; c[j]++; c[k]++
      }
    }
  }
  // 赖将：AAB / ABB / ABC（AAA 走刻子）
  if (i >= 31) {
    if (c[i] >= 2) {
      for (var d = 31; d <= 33; d++) {
        if (d === i || c[d] === 0) continue
        c[i] -= 2; c[d]--
        cur.push([i, i, d])
        enumSets(c, need - 1, cur, out)
        cur.pop()
        c[i] += 2; c[d]++
      }
    }
    for (var e = 31; e <= 33; e++) {
      if (e === i || c[e] < 2) continue
      c[i]--; c[e] -= 2
      cur.push([e, e, i])
      enumSets(c, need - 1, cur, out)
      cur.pop()
      c[i]++; c[e] += 2
    }
    for (var f = 31; f <= 33; f++) {
      if (f === i || c[f] === 0) continue
      for (var g = f + 1; g <= 33; g++) {
        if (g === i || c[g] === 0) continue
        c[i]--; c[f]--; c[g]--
        cur.push([i, f, g])
        enumSets(c, need - 1, cur, out)
        cur.pop()
        c[i]++; c[f]++; c[g]++
      }
    }
  }
  // 一九混搭：两张 1 + 一张 9 或一张 1 + 两张 9，花色不限
  if (suit <= 2 && (rank === 0 || rank === 8)) {
    var same = rank === 0 ? TERMINAL_ONES : TERMINAL_NINES
    var other = rank === 0 ? TERMINAL_NINES : TERMINAL_ONES
    for (var a = 0; a < 3; a++) {
      var pa = same[a]
      if (pa === i ? c[i] < 2 : c[pa] === 0) continue
      for (var b = 0; b < 3; b++) {
        var pb = other[b]
        if (c[pb] === 0) continue
        c[i]--; c[pa]--; c[pb]--
        cur.push([i, pa, pb])
        enumSets(c, need - 1, cur, out)
        cur.pop()
        c[i]++; c[pa]++; c[pb]++
      }
    }
    for (var b2 = 0; b2 < 3; b2++) {
      var q1 = other[b2]
      if (c[q1] === 0) continue
      for (var b3 = b2; b3 < 3; b3++) {
        var q2 = other[b3]
        if (q1 === q2 ? c[q1] < 2 : c[q2] === 0) continue
        c[i]--; c[q1]--; c[q2]--
        cur.push([i, q1, q2])
        enumSets(c, need - 1, cur, out)
        cur.pop()
        c[i]++; c[q1]++; c[q2]++
      }
    }
  }
}

/**
 * 枚举整手牌（3n+2 张，含刚摸的）的全部合法胡牌分解：
 *  - 标准形：(4 - meldCount) 个面子 + 1 对将（面子含顺子/刻子/纯风/赖将/一九混搭）
 *  - 七小对：仅门前清（meldCount === 0），4 张同牌算两对
 * specialTypes 为去重后的特殊类型（按类封顶）。同一手牌多种分解得分可能不同，
 * 全部返回给调用方（玩家自选一种结算，超时/机器人按得分最高的一种）。
 */
function winShapes(tiles, meldCount) {
  var c = toCounts(tiles)
  var need = Math.max(0, 4 - (meldCount || 0))
  var shapes = []
  for (var p = 0; p < 34; p++) {
    if (c[p] < 2) continue
    c[p] -= 2
    var acc = []
    enumSets(c, need, [], acc)
    for (var k = 0; k < acc.length; k++) {
      shapes.push({ type: 'standard', sets: acc[k].sets, pair: p, specialTypes: acc[k].types })
    }
    c[p] += 2
  }
  if ((meldCount || 0) === 0 && isSevenPairsCounts(c)) {
    shapes.push({ type: 'sevenpairs', sets: [], pair: -1, specialTypes: [] })
  }
  return shapes
}

/** 手牌听牌表：34 种牌里摸哪张能胡（标准形或七小对），返回 counts 下标数组（手牌应为 3n+1 张） */
function tingTiles(handTiles, meldCount) {
  if (handTiles.length % 3 !== 1) return []
  var counts = toCounts(handTiles)
  var need = 4 - meldCount
  var res = []
  var sevenOk = (meldCount || 0) === 0
  for (var i = 0; i < 34; i++) {
    if (counts[i] >= 4) continue
    counts[i]++
    if (canDecompose(counts, need) || (sevenOk && isSevenPairsCounts(counts))) res.push(i)
    counts[i]--
  }
  return res
}

/**
 * 亮牌（报听）时机：刚摸到 drawnTile，保留这张（不能打出、翻明全场），
 * 打出其他某张后仍能听牌，即可亮牌。
 */
function canLiang(handTiles, drawnTile, meldCount) {
  if (drawnTile == null || handTiles.length % 3 !== 2) return false
  var tried = {}
  for (var i = 0; i < handTiles.length; i++) {
    var id = handTiles[i]
    if (id === drawnTile) continue
    var idx = countIndex(id)
    if (tried[idx]) continue
    tried[idx] = true
    var rest = handTiles.slice()
    rest.splice(rest.indexOf(id), 1)
    if (tingTiles(rest, meldCount).length > 0) return true
  }
  return false
}

function canPeng(handTiles, tile) {
  return toCounts(handTiles)[countIndex(tile)] >= 2
}

function canMingGang(handTiles, tile) {
  return toCounts(handTiles)[countIndex(tile)] >= 3
}

/** 能暗杠：手里有四张，返回可杠的 id 列表 */
function anGangTiles(handTiles) {
  var counts = toCounts(handTiles)
  var res = []
  for (var i = 0; i < handTiles.length; i++) {
    var id = handTiles[i]
    var idx = countIndex(id)
    if (counts[idx] === 4 && res.every(function (t) { return countIndex(t) !== idx })) {
      res.push(id)
    }
  }
  return res
}

/** 能补杠：已有明碰的牌手里又有一张，返回 id 列表 */
function buGangTiles(handTiles, melds) {
  var res = []
  for (var i = 0; i < melds.length; i++) {
    var m = melds[i]
    if (m.type === 'peng') {
      var id = handTiles.find(function (t) { return countIndex(t) === countIndex(m.tile) })
      if (id !== undefined) res.push(id)
    }
  }
  return res
}

module.exports = {
  SUIT_NAMES: SUIT_NAMES,
  NUM_CHARS: NUM_CHARS,
  HONOR_CHARS: HONOR_CHARS,
  suitOf: suitOf,
  rankOf: rankOf,
  tileName: tileName,
  createDeck: createDeck,
  shuffle: shuffle,
  sortTiles: sortTiles,
  countIndex: countIndex,
  anyTileOfIndex: anyTileOfIndex,
  toCounts: toCounts,
  isHonorIdx: isHonorIdx,
  canDecompose: canDecompose,
  winShapes: winShapes,
  arrangeHand: arrangeHand,
  canWin: canWin,
  canWinHand: canWinHand,
  tingTiles: tingTiles,
  canLiang: canLiang,
  canPeng: canPeng,
  canMingGang: canMingGang,
  anGangTiles: anGangTiles,
  buGangTiles: buGangTiles,
}
