/**
 * 差分测试 v2：下标空间构造手牌 → anyTileOfIndex 转牌 id → core.canWinHand
 * vs 独立暴力枚举（全组合枚举合法套，不依赖最小下标贪心）
 */
var core = require('../js/mahjong/core.js')

// ---- 独立参考实现（纯下标空间） ----
var SETS = (function () {
  var s = [], i, j, k
  for (i = 0; i < 34; i++) s.push([i, i, i])
  for (i = 0; i < 27; i++) if (i % 9 <= 6) s.push([i, i + 1, i + 2])
  var winds = [27, 28, 29, 30]
  for (i = 0; i < 4; i++) for (j = i + 1; j < 4; j++) for (k = j + 1; k < 4; k++) s.push([winds[i], winds[j], winds[k]])
  var dr = [31, 32, 33]
  for (i = 0; i < 3; i++) for (j = 0; j < 3; j++) if (i !== j) s.push([dr[i], dr[i], dr[j]])
  s.push([31, 32, 33]) // 赖将 ABC：中发白三张全不同也算（非 AAA 即算）
  var ones = [0, 9, 18], nines = [8, 17, 26]
  for (i = 0; i < 3; i++) for (j = i; j < 3; j++) for (k = 0; k < 3; k++) s.push([ones[i], ones[j], nines[k]])
  for (i = 0; i < 3; i++) for (j = 0; j < 3; j++) for (k = j; k < 3; k++) s.push([ones[i], nines[j], nines[k]])
  var seen = {}, out = []
  for (i = 0; i < s.length; i++) {
    var t = s[i].slice().sort(function (a, b) { return a - b })
    var key = t.join(',')
    if (!seen[key]) { seen[key] = true; out.push(t) }
  }
  return out
})()

function bruteSets(c, need) {
  if (need === 0) return c.every(function (v) { return v === 0 })
  for (var s = 0; s < SETS.length; s++) {
    var t = SETS[s]
    if (c[t[0]] > 0 && c[t[1]] > 0 && c[t[2]] > 0) {
      c[t[0]]--; c[t[1]]--; c[t[2]]--
      var ok = bruteSets(c, need - 1)
      c[t[0]]++; c[t[1]]++; c[t[2]]++
      if (ok) return true
    }
  }
  return false
}

function allEven14(c) {
  var total = 0
  for (var i = 0; i < 34; i++) {
    if (c[i] % 2 !== 0) return false
    total += c[i]
  }
  return total === 14
}

function bruteCan(idxCounts, need) {
  // 七小对：门前清（meldCount === 0）、14 张全为对子（4 张同牌算两对）
  if (need === 4 && allEven14(idxCounts)) return true
  var c = idxCounts.slice()
  for (var p = 0; p < 34; p++) {
    if (c[p] < 2) continue
    c[p] -= 2
    if (bruteSets(c, need)) { c[p] += 2; return true }
    c[p] += 2
  }
  return false
}

// 引擎侧：下标 → 牌 id（同一张可重复，countIndex 相同即可）
function toTiles(idxList) {
  return idxList.map(core.anyTileOfIndex)
}

// ---- 用例 ----
var fails = []
function check(name, idxs, meldCount, expect) {
  var c = new Array(34).fill(0)
  idxs.forEach(function (i) { c[i]++ })
  var ref = bruteCan(c, 4 - meldCount)
  var got = core.canWinHand(toTiles(idxs), meldCount)
  if (got !== expect || ref !== expect) {
    fails.push(name + ': engine=' + got + ' brute=' + ref + ' expect=' + expect + ' 下标[' + idxs + ']')
  }
}

// 纯风（东南西 = 27,28,29；北 = 30）
check('纯风基本', [27, 28, 29, 0, 1, 2, 9, 10, 11, 18, 19, 20, 30, 30], 0, true)
check('纯风×3+刻+将', [27, 28, 29, 27, 28, 29, 27, 28, 29, 30, 30, 30, 0, 0], 0, true)
check('东东南不算(但可为将+刻)', [27, 27, 28, 28, 29, 29, 9, 10, 11, 18, 19, 20, 0, 0], 0, true)
check('纯风+1碰', [27, 28, 29, 0, 1, 2, 18, 19, 20, 30, 30], 1, true)
// 赖将（中31 发32 白33）
check('赖将中中白', [31, 31, 33, 0, 1, 2, 9, 10, 11, 18, 19, 20, 32, 32], 0, true)
check('赖将中发发', [31, 32, 32, 0, 1, 2, 9, 10, 11, 18, 19, 20, 33, 33], 0, true)
check('赖将白白发', [33, 33, 32, 0, 1, 2, 9, 10, 11, 18, 19, 20, 31, 31], 0, true)
check('中发白三不同算赖将', [31, 32, 33, 0, 1, 2, 9, 10, 11, 18, 19, 20, 30, 30], 0, true)
// 七小对（门前清，4 张同牌算两对；有副露不成立）
check('七小对', [0, 0, 9, 9, 18, 18, 27, 27, 31, 31, 33, 33, 5, 5], 0, true)
check('龙七对(4张同算两对)', [0, 0, 0, 0, 9, 9, 18, 18, 27, 27, 31, 31, 33, 33], 0, true)
check('有副露不算七小对', [0, 0, 9, 9, 18, 18, 27, 27, 31, 31, 33], 1, false)
// 一九混搭
check('一九九跨花色(万9筒9万1)', [8, 17, 0, 9, 10, 11, 18, 19, 20, 27, 28, 29, 26, 26], 0, true)
check('一一九跨花色', [0, 9, 8, 0, 1, 2, 27, 28, 29, 18, 19, 20, 17, 17], 0, true)
check('九九一一混搭残局不算', [8, 8, 9, 10, 11, 0, 0, 0, 27, 28, 29, 26, 26, 1], 0, false) // 二三筒悬孤
check('东东南不算:唯一出路是被当成套', [0, 0, 9, 4, 5, 6, 13, 14, 15, 22, 23, 24, 16, 16], 0, false)
check('全9不算:唯一出路是被当成套', [8, 17, 26, 0, 1, 2, 9, 10, 11, 18, 19, 20, 5, 5], 0, false) // 九万九筒九条无配
check('一九+2杠(8张=2套+将)', [0, 8, 17, 9, 10, 11, 26, 26], 2, true)
check('赖将+2杠(8张)', [31, 31, 33, 0, 1, 2, 9, 10], 2, false) // 9,10 二筒三筒残牌 → false
check('赖将+2杠对(8张)', [31, 31, 33, 0, 1, 2, 9, 9], 2, true)
// 组合：三种特殊套同时出现
check('三特殊+顺+将', [27, 28, 29, 31, 31, 33, 0, 8, 17, 9, 10, 11, 30, 30], 0, true)

// ---- 随机差分 ----
var rand = (function () {
  var s = 20261104
  return function () { s = (s * 1103515245 + 12345) & 0x7fffffff; return s / 0x7fffffff }
})()

function biasedIdxs(rand) {
  // 随机拼 1-3 个特殊套 + 0-2 个普通套 + 对子 + 散牌，凑 3n+2，每下标≤4
  var kinds = [
    function () { var w = [27, 28, 29, 30]; var r = []; for (var x = 0; x < 3; x++) r.push(w.splice(Math.floor(rand() * w.length), 1)[0]); return r },
    function () { var d = 31 + Math.floor(rand() * 3); var e = 31 + Math.floor(rand() * 3); if (e === d) e = 31 + ((d - 31 + 1 + Math.floor(rand() * 2)) % 3); return rand() < 0.5 ? [d, d, e] : [d, e, e] },
    function () { var ones = [0, 9, 18], nines = [8, 17, 26]; if (rand() < 0.5) return [ones[Math.floor(rand() * 3)], ones[Math.floor(rand() * 3)], nines[Math.floor(rand() * 3)]]; return [ones[Math.floor(rand() * 3)], nines[Math.floor(rand() * 3)], nines[Math.floor(rand() * 3)]] },
    function () { var t = Math.floor(rand() * 34); return [t, t, t] },
    function () { var s = Math.floor(rand() * 3), r = Math.floor(rand() * 7); return [s * 9 + r, s * 9 + r + 1, s * 9 + r + 2] },
  ]
  for (var attempt = 0; attempt < 50; attempt++) {
    var idxs = []
    var nSp = 1 + Math.floor(rand() * 3)
    for (var i = 0; i < nSp; i++) idxs = idxs.concat(kinds[Math.floor(rand() * 3)]())
    var nPlain = Math.floor(rand() * 3)
    for (var i2 = 0; i2 < nPlain; i2++) idxs = idxs.concat(kinds[3 + Math.floor(rand() * 2)]())
    idxs.push(Math.floor(rand() * 34), Math.floor(rand() * 34))
    if ((idxs.length - 2) % 3 !== 0) continue
    var c = new Array(34).fill(0), ok = true
    for (var q = 0; q < idxs.length; q++) { c[idxs[q]]++; if (c[idxs[q]] > 4) { ok = false; break } }
    if (!ok) continue
    return idxs
  }
  return [0, 1, 2, 9, 10, 11, 18, 19, 20, 27, 27, 27, 28, 28]
}

function randomIdxs(rand, size) {
  for (var attempt = 0; attempt < 100; attempt++) {
    var c = new Array(34).fill(0), idxs = [], ok = true
    for (var n = 0; n < size; n++) {
      var i = Math.floor(rand() * 34)
      if (c[i] >= 4) { ok = false; break }
      c[i]++; idxs.push(i)
    }
    if (ok) return idxs
  }
  return null
}

var tested = 0, matched = 0, spMatched = 0
for (var iter = 0; iter < 60000; iter++) {
  var meldCount, idxs
  if (iter % 3 === 0) {
    idxs = biasedIdxs(rand)
  } else {
    meldCount = Math.floor(rand() * 3)
    idxs = randomIdxs(rand, 14 - 3 * meldCount)
    if (!idxs) continue
  }
  meldCount = (14 - idxs.length) / 3 // 14→0副 11→1副 8→2副 5→3副
  if (!Number.isInteger(meldCount) || meldCount < 0 || meldCount > 3) continue
  var c2 = new Array(34).fill(0)
  idxs.forEach(function (i) { c2[i]++ })
  tested++
  var got = core.canWinHand(toTiles(idxs), meldCount)
  var ref = bruteCan(c2, 4 - meldCount)
  if (got !== ref) {
    fails.push('随机#' + iter + ': engine=' + got + ' brute=' + ref + ' melds=' + meldCount + ' 下标[' + idxs + ']')
    if (fails.length > 20) break
  }
  if (got) {
    matched++
    // 统计含特殊套的胡牌
    if (idxs.some(function (i) { return i >= 27 || i === 0 || i === 8 || i === 9 || i === 17 || i === 18 || i === 26 })) spMatched++
  }
}

// ---- tingTiles 差分：听表 = 逐张补牌后暴力判定 ----
var tingTested = 0
for (var it3 = 0; it3 < 3000; it3++) {
  var meld3 = Math.floor(rand() * 3)
  var hand = randomIdxs(rand, 14 - 3 * meld3 - 1)
  if (!hand) continue
  var eng = core.tingTiles(toTiles(hand), meld3)
  var cc = new Array(34).fill(0)
  hand.forEach(function (i) { cc[i]++ })
  var want = [] // 听表基准（与上面两处的 var ref 同作用域，换个名字避免重复声明）
  for (var t = 0; t < 34; t++) {
    if (cc[t] >= 4) continue
    cc[t]++
    if (bruteCan(cc, 4 - meld3)) want.push(t)
    cc[t]--
  }
  tingTested++
  if (eng.length !== want.length || eng.some(function (v, i) { return v !== want[i] })) {
    fails.push('ting差分: engine=[' + eng + '] ref=[' + want + '] 下标[' + hand + '] melds=' + meld3)
    if (fails.length > 30) break
  }
}
console.log('听表差分: ' + tingTested + ' 局')

console.log('随机差分: ' + tested + ' 局, 胡牌 ' + matched + ' 局(含特殊下标 ' + spMatched + ')')
if (fails.length) {
  console.log('FAIL ' + fails.length + ':')
  fails.forEach(function (f) { console.log('  ' + f) })
  process.exit(1)
}
console.log('PASS: canWinHand 与暴力枚举完全一致')
